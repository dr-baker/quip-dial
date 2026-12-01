import { randomBytes } from "node:crypto";
import type { WebSocket } from "ws";
import {
  chooseBotRankedFinaleBallot,
  chooseBotRankedFinaleQuip,
  chooseBotMatchupVote,
  chooseBotQuip
} from "../core/bots.js";
import {
  advancePhase,
  buildHostSnapshot,
  buildPlayerSnapshot,
  castRankedFinaleVotes,
  castMatchupVote,
  createRoom,
  EngineError,
  extendTimer,
  joinRoom,
  kickPlayer,
  leaveRoom,
  reclaimDisconnectedSeat,
  reconcileRoomProgress,
  resetToLobby,
  saveDraft,
  setParticipantConnection,
  skipBit,
  startGame,
  submitRankedFinale,
  submitQuip,
  submitThreeLine,
  tickRoom,
  togglePause,
  transferVip,
  updatePlayerProfile,
  updateRoomSettings,
  type EngineContext
} from "../core/engine.js";
import {
  normalizeRoomCode,
  parseMatchupId,
  parsePlayerId,
  parseReconnectToken,
  parseRoomCode,
  type PlayerId,
  type RoomCode
} from "../shared/ids.js";
import {
  ClientMessageSchema,
  type AvatarId,
  type GameConfig,
  type PromptPack
} from "../shared/schemas.js";
import type {
  NetworkJoinInfo,
  PendingReclaimRequest,
  RoomState,
  ServerMessage
} from "../shared/types.js";
import { logEvent } from "./logger.js";
import { normalizePublicBaseUrl, renderQrSvg } from "./network.js";
import { PublicTunnel, type TunnelSnapshot } from "./tunnel.js";

const SESSION_REPLACED_CLOSE_CODE = 4001;
const REACTION_BACKPRESSURE_LIMIT_BYTES = 256 * 1024;
const CRITICAL_BACKPRESSURE_LIMIT_BYTES = 1024 * 1024;

interface SocketBinding {
  role: "host" | "watch" | "participant";
  roomCode: RoomCode;
  participantId?: PlayerId;
}

interface PendingReclaimEntry {
  req: PendingReclaimRequest;
  ws: WebSocket;
}

interface LiveRoom {
  state: RoomState;
  hostSockets: Set<WebSocket>;
  watchSockets: Set<WebSocket>;
  participantSockets: Map<PlayerId, WebSocket>;
  pendingReclaims: Map<string, PendingReclaimEntry>;
  preferPublicLink: boolean;
  qrCacheUrl: string | null;
  qrCacheSvg: string;
  qrVersion: number;
  botScheduledOccurrenceId: string | null;
  botTimers: Map<string, ReturnType<typeof setTimeout>>;
}

class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();

  allow(key: string, limit: number, windowMs: number, now: number): boolean {
    const cutoff = now - windowMs;
    const existing = this.buckets.get(key);
    const recent = existing ? existing.filter((t) => t > cutoff) : [];
    if (recent.length >= limit) {
      this.buckets.set(key, recent);
      return false;
    }
    recent.push(now);
    this.buckets.set(key, recent);
    return true;
  }

  prune(now: number, maxWindowMs: number): void {
    const cutoff = now - maxWindowMs;
    for (const [key, times] of this.buckets.entries()) {
      const kept = times.filter((t) => t > cutoff);
      if (kept.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, kept);
      }
    }
  }
}

export class RoomManager {
  private readonly rooms = new Map<RoomCode, LiveRoom>();
  private readonly bindings = new Map<WebSocket, SocketBinding>();
  private readonly socketIps = new WeakMap<WebSocket, string>();
  private readonly limiter = new SlidingWindowLimiter();
  private readonly config: GameConfig;
  private readonly packs: readonly PromptPack[];
  private readonly lanAddress: string;
  private readonly port: number;
  private readonly publicBaseUrl: string | null;
  private readonly allowHostTunnelControl: boolean;
  private readonly tunnel: PublicTunnel;
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(params: {
    config: GameConfig;
    packs: readonly PromptPack[];
    lanAddress: string;
    port: number;
    publicBaseUrl?: string | null;
    allowHostTunnelControl?: boolean;
  }) {
    this.config = params.config;
    this.packs = params.packs;
    this.lanAddress = params.lanAddress;
    this.port = params.port;
    this.publicBaseUrl = normalizePublicBaseUrl(params.publicBaseUrl);
    this.allowHostTunnelControl = Boolean(params.allowHostTunnelControl) && !this.publicBaseUrl;
    this.tunnel = new PublicTunnel((snap) => this.handleTunnelChange(snap));
  }

  registerSocketIp(ws: WebSocket, ip: string): void {
    this.socketIps.set(ws, ip);
  }

  start(enableTunnel = false): void {
    if (this.tickInterval) return;
    this.tickInterval = setInterval(() => this.onTick(), 250);
    if (enableTunnel && !this.publicBaseUrl) {
      this.tunnel.start(this.port);
    }
  }

  close(): void {
    this.closed = true;
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    this.tunnel.close();
    for (const live of this.rooms.values()) {
      this.clearBotTimers(live);
      for (const ws of live.hostSockets) ws.close();
      for (const ws of live.watchSockets) ws.close();
      for (const ws of live.participantSockets.values()) ws.close();
      for (const pending of live.pendingReclaims.values()) pending.ws.close();
    }
    this.rooms.clear();
    this.bindings.clear();
  }

  hasRoom(rawCode: string): boolean {
    const code = normalizeRoomCode(rawCode);
    return Boolean(code && this.rooms.has(code));
  }

  getPublicRoomSummary(rawCode: string): {
    exists: boolean;
    playerCount: number;
    maxPlayers: number;
    inLobby: boolean;
    takenAvatars: AvatarId[];
    hasDisconnectedPlayers: boolean;
  } {
    const code = normalizeRoomCode(rawCode);
    const live = code ? this.rooms.get(code) : undefined;
    if (!live) {
      return {
        exists: false,
        playerCount: 0,
        maxPlayers: this.config.players.maxPlayers,
        inLobby: false,
        takenAvatars: [],
        hasDisconnectedPlayers: false
      };
    }
    return {
      exists: true,
      playerCount: live.state.players.length,
      maxPlayers: this.config.players.maxPlayers,
      inLobby: live.state.phase.kind === "lobby",
      takenAvatars: live.state.players.map((p) => p.avatar),
      hasDisconnectedPlayers: live.state.players.some(
        (p) => !p.isBot && !p.connected && !p.kicked
      )
    };
  }

  async getRoomQrSvg(rawCode: string): Promise<string | null> {
    const code = normalizeRoomCode(rawCode);
    const live = code ? this.rooms.get(code) : undefined;
    if (!live) return null;
    const joinUrl = this.computeJoinUrl(live).joinUrl;
    if (live.qrCacheUrl !== joinUrl || !live.qrCacheSvg) {
      live.qrCacheSvg = await renderQrSvg(joinUrl);
      live.qrCacheUrl = joinUrl;
      live.qrVersion += 1;
    }
    return live.qrCacheSvg;
  }

  private engineCtx(): EngineContext {
    return {
      packs: this.packs,
      config: this.config,
      now: Date.now(),
      rng: Math.random
    };
  }

  private getClientIp(ws: WebSocket): string {
    return this.socketIps.get(ws) ?? "local";
  }

  private handleTunnelChange(_snap: TunnelSnapshot): void {
    if (this.closed) return;
    for (const live of this.rooms.values()) {
      live.qrVersion += 1;
      void this.broadcastRoom(live);
    }
  }

  private generateRoomCode(): RoomCode {
    const alphabet = this.config.server.roomCodeAlphabet;
    const blocked = new Set(this.config.server.blockedRoomCodes);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      let raw = "";
      for (let i = 0; i < this.config.server.roomCodeLength; i += 1) {
        raw += alphabet[Math.floor(Math.random() * alphabet.length)]!;
      }
      if (!blocked.has(raw) && !this.rooms.has(raw as RoomCode)) {
        return parseRoomCode(raw);
      }
    }
    throw new EngineError("ROOM_LIMIT", "Could not allocate a unique room code.");
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > CRITICAL_BACKPRESSURE_LIMIT_BYTES) {
      logEvent("warn", "ws.backpressure_drop", { bufferedAmount: ws.bufferedAmount });
      ws.close(1008, "backpressure");
      return;
    }
    if (msg.type === "host:reaction" && ws.bufferedAmount > REACTION_BACKPRESSURE_LIMIT_BYTES) {
      return;
    }
    ws.send(JSON.stringify(msg));
  }

  private computeJoinUrl(live: LiveRoom): {
    joinUrl: string;
    lanUrl: string;
    publicUrl: string | null;
    tunnelSnap: TunnelSnapshot;
  } {
    const lanBase = `http://${this.lanAddress}:${this.port}`;
    const lanUrl = `${lanBase}/join/${live.state.code}`;
    const tunnelSnap = this.tunnel.getSnapshot();
    const availablePublicBase = this.publicBaseUrl ?? tunnelSnap.publicUrl;
    const publicUrl =
      availablePublicBase && (this.publicBaseUrl || live.preferPublicLink)
        ? `${availablePublicBase}/join/${live.state.code}`
        : null;
    const joinUrl = publicUrl ?? lanUrl;
    return { joinUrl, lanUrl, publicUrl, tunnelSnap };
  }

  private getNetworkInfo(live: LiveRoom): NetworkJoinInfo {
    const { joinUrl, lanUrl, publicUrl, tunnelSnap } = this.computeJoinUrl(live);
    if (live.qrCacheUrl && live.qrCacheUrl !== joinUrl) {
      live.qrCacheUrl = null;
      live.qrCacheSvg = "";
      live.qrVersion += 1;
    }
    const hasOperatorTunnel = Boolean(tunnelSnap.publicUrl);
    const canToggleTunnel = !this.publicBaseUrl && (this.allowHostTunnelControl || hasOperatorTunnel);
    const effectiveTunnelStatus = this.publicBaseUrl
      ? "active"
      : !live.preferPublicLink
        ? "off"
        : tunnelSnap.status;
    return {
      joinUrl,
      lanUrl,
      publicUrl,
      publicBaseConfigured: Boolean(this.publicBaseUrl),
      canToggleTunnel,
      tunnelStatus: effectiveTunnelStatus,
      tunnelError: this.publicBaseUrl || !live.preferPublicLink ? null : tunnelSnap.error,
      qrUrl: `/api/rooms/${live.state.code}/qr.svg?v=${live.qrVersion}`,
      roomCode: live.state.code
    };
  }

  private unbindSocket(ws: WebSocket, now = Date.now()): LiveRoom | null {
    // Also cancel any pending reclaim associated with this socket.
    for (const live of this.rooms.values()) {
      let removedPending = false;
      for (const [reqId, entry] of live.pendingReclaims.entries()) {
        if (entry.ws === ws) {
          live.pendingReclaims.delete(reqId);
          removedPending = true;
        }
      }
      if (removedPending) {
        void this.broadcastRoom(live);
      }
    }

    const binding = this.bindings.get(ws);
    if (!binding) return null;
    this.bindings.delete(ws);

    const live = this.rooms.get(binding.roomCode);
    if (!live) return null;

    if (binding.role === "host") {
      live.hostSockets.delete(ws);
      return live;
    }
    if (binding.role === "watch") {
      live.watchSockets.delete(ws);
      return live;
    }
    if (binding.participantId) {
      const currentWs = live.participantSockets.get(binding.participantId);
      if (currentWs === ws) {
        live.participantSockets.delete(binding.participantId);
        setParticipantConnection(live.state, binding.participantId, false, now);
      }
    }
    return live;
  }

  private bindSocket(ws: WebSocket, live: LiveRoom, binding: SocketBinding): void {
    const previousLive = this.unbindSocket(ws);
    if (previousLive && previousLive !== live) {
      void this.broadcastRoom(previousLive);
    }

    this.bindings.set(ws, binding);
    if (binding.role === "host") {
      live.hostSockets.add(ws);
    } else if (binding.role === "watch") {
      live.watchSockets.add(ws);
    } else if (binding.participantId) {
      const existing = live.participantSockets.get(binding.participantId);
      if (existing && existing !== ws) {
        this.bindings.delete(existing);
        existing.close(SESSION_REPLACED_CLOSE_CODE, "session_replaced");
      }
      live.participantSockets.set(binding.participantId, ws);
    }
  }

  private async broadcastRoom(live: LiveRoom): Promise<void> {
    if (this.closed) return;
    const now = Date.now();
    const network = this.getNetworkInfo(live);
    const pendingReclaims = Array.from(live.pendingReclaims.values()).map((entry) => entry.req);

    const hostSnap = buildHostSnapshot(live.state, {
      packs: this.packs,
      network,
      now,
      pendingReclaims,
      isWatchOnly: false
    });

    for (const ws of live.hostSockets) {
      this.send(ws, { type: "host:state", state: hostSnap });
    }

    if (live.watchSockets.size > 0) {
      const watchSnap = buildHostSnapshot(live.state, {
        packs: this.packs,
        network,
        now,
        pendingReclaims: [],
        isWatchOnly: true
      });
      for (const ws of live.watchSockets) {
        this.send(ws, { type: "host:state", state: watchSnap });
      }
    }

    for (const [participantId, ws] of live.participantSockets.entries()) {
      const snap = buildPlayerSnapshot(live.state, {
        participantId,
        now,
        config: this.config
      });
      if (snap) {
        this.send(ws, { type: "player:state", state: snap });
      }
    }
  }

  private clearBotTimers(live: LiveRoom): void {
    for (const timer of live.botTimers.values()) {
      clearTimeout(timer);
    }
    live.botTimers.clear();
  }

  private scheduleBotsForPhase(live: LiveRoom): void {
    if (live.state.paused) {
      this.clearBotTimers(live);
      live.botScheduledOccurrenceId = null;
      return;
    }

    const occurrenceId = live.state.phaseOccurrenceId;
    if (live.botScheduledOccurrenceId === occurrenceId) {
      return;
    }

    this.clearBotTimers(live);
    live.botScheduledOccurrenceId = occurrenceId;

    const bots = live.state.players.filter((p) => p.isBot && !p.kicked);
    if (bots.length === 0) return;

    const phase = live.state.phase;
    const { writeDelayMinMs, writeDelayMaxMs, voteDelayMinMs, voteDelayMaxMs } = this.config.bots;

    const randomDelay = (min: number, max: number): number =>
      min + Math.floor(Math.random() * Math.max(100, max - min));

    if (phase.kind === "writing") {
      for (const [botIdx, bot] of bots.entries()) {
        const assigned = phase.matchups.filter(
          (m) => m.leftPlayerId === bot.id || m.rightPlayerId === bot.id
        );
        for (const [promptOffset, matchup] of assigned.entries()) {
          const alreadyDone =
            matchup.leftPlayerId === bot.id
              ? matchup.leftEntry !== null
              : matchup.rightEntry !== null;
          if (alreadyDone) continue;

          const key = `${occurrenceId}:${bot.id}:${matchup.id}`;
          const delay = randomDelay(writeDelayMinMs, writeDelayMaxMs) + promptOffset * 1400;
          const timer = setTimeout(() => {
            live.botTimers.delete(key);
            if (
              this.closed ||
              live.state.paused ||
              live.state.phaseOccurrenceId !== occurrenceId ||
              live.state.phase.kind !== "writing"
            ) {
              return;
            }
            const usedTexts = new Set<string>();
            if (matchup.leftEntry?.text) usedTexts.add(matchup.leftEntry.text.toLowerCase());
            if (matchup.rightEntry?.text) usedTexts.add(matchup.rightEntry.text.toLowerCase());
            try {
              const prevOcc = live.state.phaseOccurrenceId;
              const choice = chooseBotQuip(matchup, botIdx + promptOffset, Math.random, usedTexts);
              if (matchup.isThreeLine && choice.parts) {
                submitThreeLine(
                  live.state,
                  {
                    playerId: bot.id,
                    matchupId: matchup.id,
                    parts: choice.parts,
                    usedBackupAnswer: false
                  },
                  this.engineCtx()
                );
              } else {
                submitQuip(
                  live.state,
                  {
                    playerId: bot.id,
                    matchupId: matchup.id,
                    text: choice.text,
                    usedBackupAnswer: false
                  },
                  this.engineCtx()
                );
              }
              this.afterStateChange(live, prevOcc);
            } catch {
              // Ignore if phase already moved.
            }
          }, delay);
          live.botTimers.set(key, timer);
        }
      }
    } else if (phase.kind === "voting") {
      const matchup = phase.matchups[phase.activeIndex];
      if (!matchup) return;
      for (const bot of bots) {
        if (bot.id === matchup.leftPlayerId || bot.id === matchup.rightPlayerId) continue;
        if (matchup.votes[bot.id]) continue;

        const key = `${occurrenceId}:${bot.id}:vote`;
        const delay = randomDelay(voteDelayMinMs, voteDelayMaxMs);
        const timer = setTimeout(() => {
          live.botTimers.delete(key);
          if (
            this.closed ||
            live.state.paused ||
            live.state.phaseOccurrenceId !== occurrenceId ||
            live.state.phase.kind !== "voting"
          ) {
            return;
          }
          try {
            const prevOcc = live.state.phaseOccurrenceId;
            castMatchupVote(
              live.state,
              {
                voterId: bot.id,
                isAudience: false,
                matchupId: matchup.id,
                side: chooseBotMatchupVote(Math.random)
              },
              this.engineCtx()
            );
            this.afterStateChange(live, prevOcc);
          } catch {
            // Ignore if voting ended.
          }
        }, delay);
        live.botTimers.set(key, timer);
      }
    } else if (phase.kind === "ranked_finale_writing") {
      for (const [botIdx, bot] of bots.entries()) {
        if (phase.rankedFinale.entries[bot.id]) continue;

        const key = `${occurrenceId}:${bot.id}:ll_write`;
        const delay = randomDelay(writeDelayMinMs, writeDelayMaxMs);
        const timer = setTimeout(() => {
          live.botTimers.delete(key);
          if (
            this.closed ||
            live.state.paused ||
            live.state.phaseOccurrenceId !== occurrenceId ||
            live.state.phase.kind !== "ranked_finale_writing"
          ) {
            return;
          }
          const usedTexts = new Set(
            Object.values(live.state.phase.rankedFinale.entries)
              .map((entry) => entry.text.toLowerCase())
              .filter(Boolean)
          );
          try {
            const prevOcc = live.state.phaseOccurrenceId;
            const text = chooseBotRankedFinaleQuip(
              live.state.phase.rankedFinale,
              botIdx,
              Math.random,
              usedTexts
            );
            submitRankedFinale(
              live.state,
              { playerId: bot.id, text, usedBackupAnswer: false },
              this.engineCtx()
            );
            this.afterStateChange(live, prevOcc);
          } catch {
            // Ignore if phase moved.
          }
        }, delay);
        live.botTimers.set(key, timer);
      }
    } else if (phase.kind === "ranked_finale_voting") {
      const targets = phase.rankedFinale.displayOrder;
      for (const bot of bots) {
        if (phase.rankedFinale.ballots[bot.id]) continue;

        const key = `${occurrenceId}:${bot.id}:ll_vote`;
        const delay = randomDelay(voteDelayMinMs, voteDelayMaxMs);
        const timer = setTimeout(() => {
          live.botTimers.delete(key);
          if (
            this.closed ||
            live.state.paused ||
            live.state.phaseOccurrenceId !== occurrenceId ||
            live.state.phase.kind !== "ranked_finale_voting"
          ) {
            return;
          }
          const picks = chooseBotRankedFinaleBallot(bot.id, targets, Math.random);
          if (!picks) return;
          try {
            const prevOcc = live.state.phaseOccurrenceId;
            castRankedFinaleVotes(
              live.state,
              { voterId: bot.id, isAudience: false, picks },
              this.engineCtx()
            );
            this.afterStateChange(live, prevOcc);
          } catch {
            // Ignore if voting ended.
          }
        }, delay);
        live.botTimers.set(key, timer);
      }
    }
  }

  private afterStateChange(live: LiveRoom, previousOccurrenceId?: string): void {
    if (previousOccurrenceId !== live.state.phaseOccurrenceId) {
      this.scheduleBotsForPhase(live);
    }
    void this.broadcastRoom(live);
  }

  private onTick(): void {
    const now = Date.now();
    this.limiter.prune(now, 60_000);

    for (const [code, live] of this.rooms.entries()) {
      try {
        // Expire stale pending reclaim requests.
        let reclaimExpired = false;
        for (const [reqId, entry] of live.pendingReclaims.entries()) {
          if (now - entry.req.requestedAt > this.config.server.reclaimRequestTtlMs) {
            live.pendingReclaims.delete(reqId);
            this.send(entry.ws, {
              type: "reclaim:denied",
              reason: "Reclaim request timed out. Ask the host to watch the TV."
            });
            reclaimExpired = true;
          }
        }
        if (reclaimExpired) {
          void this.broadcastRoom(live);
        }

        if (
          live.hostSockets.size === 0 &&
          live.watchSockets.size === 0 &&
          live.participantSockets.size === 0 &&
          now - live.state.updatedAt > this.config.server.idleRoomTtlMs
        ) {
          this.clearBotTimers(live);
          this.rooms.delete(code);
          logEvent("info", "room.pruned", { roomCode: code });
          continue;
        }

        const prevOcc = live.state.phaseOccurrenceId;
        const changed = tickRoom(live.state, this.engineCtx());
        if (changed) {
          this.afterStateChange(live, prevOcc);
        }
      } catch (err) {
        logEvent("error", "room.tick_error", {
          roomCode: code,
          message: err instanceof Error ? err.message : String(err)
        });
      }
    }
  }

  handleDisconnect(ws: WebSocket): void {
    const live = this.unbindSocket(ws);
    if (live) {
      const prevOcc = live.state.phaseOccurrenceId;
      reconcileRoomProgress(live.state, this.engineCtx());
      this.afterStateChange(live, prevOcc);
    }
  }

  async handleMessage(ws: WebSocket, rawData: string): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawData);
    } catch {
      this.send(ws, { type: "error", code: "BAD_JSON", message: "Invalid JSON payload." });
      return;
    }

    const result = ClientMessageSchema.safeParse(parsedJson);
    if (!result.success) {
      this.send(ws, {
        type: "error",
        code: "INVALID_MESSAGE",
        message: result.error.issues[0]?.message ?? "Invalid message."
      });
      return;
    }

    const msg = result.data;
    const now = Date.now();
    const clientIp = this.getClientIp(ws);

    try {
      switch (msg.type) {
        case "ping":
          this.send(ws, {
            type: "pong",
            serverNow: now,
            clientSentAt: msg.clientSentAt
          });
          return;

        case "host:create_room": {
          if (!this.limiter.allow(`create:${clientIp}`, 12, 60_000, now)) {
            throw new EngineError("RATE_LIMITED", "Too many rooms created. Wait a moment.");
          }
          if (this.rooms.size >= this.config.server.maxRooms) {
            throw new EngineError("MAX_ROOMS", "Server reached maximum active rooms.");
          }
          const code = this.generateRoomCode();
          const hostToken = randomBytes(16).toString("hex");
          const state = createRoom({
            code,
            hostToken,
            defaultPackIds: this.packs.map((p) => p.id),
            settings: msg.settings,
            now
          });
          const live: LiveRoom = {
            state,
            hostSockets: new Set(),
            watchSockets: new Set(),
            participantSockets: new Map(),
            pendingReclaims: new Map(),
            preferPublicLink: Boolean(this.publicBaseUrl || this.tunnel.getSnapshot().publicUrl),
            qrCacheUrl: null,
            qrCacheSvg: "",
            qrVersion: 1,
            botScheduledOccurrenceId: null,
            botTimers: new Map()
          };
          this.rooms.set(code, live);
          this.bindSocket(ws, live, { role: "host", roomCode: code });
          logEvent("info", "room.created", { roomCode: code });
          await this.broadcastRoom(live);
          return;
        }

        case "host:attach_room": {
          const code = normalizeRoomCode(msg.roomCode);
          const live = code ? this.rooms.get(code) : undefined;
          if (!live || live.state.hostToken !== msg.hostToken) {
            this.send(ws, {
              type: "error",
              code: "ROOM_NOT_FOUND",
              message: "Previous room expired. Creating a fresh room."
            });
            return;
          }
          this.bindSocket(ws, live, { role: "host", roomCode: live.state.code });
          await this.broadcastRoom(live);
          return;
        }

        case "watch:join": {
          const code = normalizeRoomCode(msg.roomCode);
          const live = code ? this.rooms.get(code) : undefined;
          if (!live) {
            this.send(ws, {
              type: "error",
              code: "ROOM_NOT_FOUND",
              message: "Room not found. Check the 4-letter room code."
            });
            return;
          }
          this.bindSocket(ws, live, { role: "watch", roomCode: live.state.code });
          await this.broadcastRoom(live);
          return;
        }

        case "host:update_settings": {
          const live = this.requireHostRoom(ws);
          updateRoomSettings(live.state, msg.settings, this.packs, now);
          await this.broadcastRoom(live);
          return;
        }

        case "host:start_game": {
          const live = this.requireHostRoom(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          startGame(live.state, this.engineCtx());
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "host:advance_phase": {
          const live = this.requireHostRoom(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          advancePhase(live.state, this.engineCtx());
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "host:toggle_pause": {
          const live = this.requireHostRoom(ws);
          togglePause(live.state, now);
          this.scheduleBotsForPhase(live);
          await this.broadcastRoom(live);
          return;
        }

        case "host:extend_timer": {
          const live = this.requireHostRoom(ws);
          extendTimer(live.state, msg.extraMs, now);
          await this.broadcastRoom(live);
          return;
        }

        case "host:transfer_vip": {
          const live = this.requireHostRoom(ws);
          transferVip(live.state, parsePlayerId(msg.playerId), now);
          await this.broadcastRoom(live);
          return;
        }

        case "host:kick_player": {
          const live = this.requireHostRoom(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          const targetId = parsePlayerId(msg.playerId);
          const revokedToken = parseReconnectToken(randomBytes(16).toString("hex"));
          kickPlayer(live.state, targetId, now, revokedToken);
          const targetSocket = live.participantSockets.get(targetId);
          if (targetSocket) {
            this.send(targetSocket, { type: "kicked", reason: "Removed by host." });
            this.bindings.delete(targetSocket);
            live.participantSockets.delete(targetId);
          }
          for (const [reqId, pending] of live.pendingReclaims.entries()) {
            if (pending.req.playerId === targetId) {
              live.pendingReclaims.delete(reqId);
              this.send(pending.ws, { type: "reclaim:denied", reason: "Seat is no longer available." });
            }
          }
          reconcileRoomProgress(live.state, this.engineCtx());
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "host:approve_reclaim": {
          const live = this.requireHostRoom(ws);
          const entry = live.pendingReclaims.get(msg.requestId);
          if (!entry) return;
          live.pendingReclaims.delete(msg.requestId);
          if (entry.ws.readyState !== entry.ws.OPEN) {
            await this.broadcastRoom(live);
            return;
          }
          const freshToken = parseReconnectToken(randomBytes(16).toString("hex"));
          const ok = reclaimDisconnectedSeat(live.state, entry.req.playerId, freshToken, now);
          if (!ok) {
            this.send(entry.ws, {
              type: "reclaim:denied",
              reason: "That seat is already taken or unavailable."
            });
            await this.broadcastRoom(live);
            return;
          }
          this.bindSocket(entry.ws, live, {
            role: "participant",
            roomCode: live.state.code,
            participantId: entry.req.playerId
          });
          await this.broadcastRoom(live);
          return;
        }

        case "host:deny_reclaim": {
          const live = this.requireHostRoom(ws);
          const entry = live.pendingReclaims.get(msg.requestId);
          if (!entry) return;
          live.pendingReclaims.delete(msg.requestId);
          this.send(entry.ws, {
            type: "reclaim:denied",
            reason: "The host declined the seat reclaim request."
          });
          await this.broadcastRoom(live);
          return;
        }

        case "host:add_bot": {
          const live = this.requireHostRoom(ws);
          if (live.state.phase.kind !== "lobby") {
            throw new EngineError("NOT_IN_LOBBY", "Bots can only be added in the lobby.");
          }
          const botId = parsePlayerId(`bot_${randomBytes(4).toString("hex")}`);
          const usedNames = new Set(live.state.players.map((p) => p.name));
          const botName =
            this.config.bots.names.find((name) => !usedNames.has(name)) ??
            `QuipBot ${live.state.players.length + 1}`;
          const usedAvatars = new Set(live.state.players.map((p) => p.avatar));
          const avatarDef =
            this.config.avatars.find((a) => !usedAvatars.has(a.id)) ??
            this.config.avatars[live.state.players.length % this.config.avatars.length]!;
          joinRoom(live.state, {
            playerId: botId,
            name: botName,
            avatar: avatarDef.id as AvatarId,
            isBot: true,
            reconnectToken: parseReconnectToken(randomBytes(12).toString("hex")),
            config: this.config,
            now
          });
          await this.broadcastRoom(live);
          return;
        }

        case "host:remove_bot": {
          const live = this.requireHostRoom(ws);
          const targetId = parsePlayerId(msg.playerId);
          const target = live.state.players.find((p) => p.id === targetId && p.isBot);
          if (target) {
            kickPlayer(live.state, targetId, now);
            await this.broadcastRoom(live);
          }
          return;
        }

        case "host:play_again": {
          const live = this.requireHostRoom(ws);
          this.clearBotTimers(live);
          live.botScheduledOccurrenceId = null;
          resetToLobby(live.state, now);
          await this.broadcastRoom(live);
          return;
        }

        case "host:toggle_tunnel": {
          const live = this.requireHostRoom(ws);
          if (this.publicBaseUrl) {
            return;
          }
          if (msg.enabled) {
            live.preferPublicLink = true;
            if (this.allowHostTunnelControl && this.rooms.size === 1) {
              this.tunnel.start(this.port);
            } else if (!this.tunnel.getSnapshot().publicUrl) {
              live.preferPublicLink = false;
              throw new EngineError(
                "TUNNEL_OPERATOR_ONLY",
                "Public tunnel can only be enabled by the server operator on multi-room servers."
              );
            }
          } else {
            live.preferPublicLink = false;
            // Only stop the local tunnel if no other room wants it and host tunnel control is enabled.
            const anyRoomWantsPublic = Array.from(this.rooms.values()).some(
              (room) => room.preferPublicLink
            );
            if (this.allowHostTunnelControl && !anyRoomWantsPublic) {
              this.tunnel.close();
            }
          }
          live.qrVersion += 1;
          await this.broadcastRoom(live);
          return;
        }

        case "host:set_music_level": {
          const live = this.requireHostRoom(ws);
          live.state.musicLevel = msg.level;
          live.state.updatedAt = now;
          await this.broadcastRoom(live);
          return;
        }

        case "player:join": {
          if (!this.limiter.allow(`join:${clientIp}`, 25, 60_000, now)) {
            throw new EngineError("RATE_LIMITED", "Too many join attempts. Wait a moment.");
          }
          const code = normalizeRoomCode(msg.roomCode);
          const live = code ? this.rooms.get(code) : undefined;
          if (!live) {
            throw new EngineError("ROOM_NOT_FOUND", "Room code not found. Check the TV screen.");
          }
          const playerId = parsePlayerId(`pl_${randomBytes(5).toString("hex")}`);
          const reconnectToken = parseReconnectToken(randomBytes(16).toString("hex"));
          joinRoom(live.state, {
            playerId,
            name: msg.name,
            avatar: msg.avatar,
            asAudience: msg.asAudience,
            reconnectToken,
            config: this.config,
            now
          });
          this.bindSocket(ws, live, {
            role: "participant",
            roomCode: live.state.code,
            participantId: playerId
          });
          await this.broadcastRoom(live);
          return;
        }

        case "player:reconnect": {
          const code = normalizeRoomCode(msg.roomCode);
          const live = code ? this.rooms.get(code) : undefined;
          if (!live) {
            throw new EngineError("ROOM_NOT_FOUND", "Room has ended.");
          }
          const participantId = parsePlayerId(msg.playerId);
          const matchingPlayer = live.state.players.find(
            (p) => p.id === participantId && !p.kicked && p.reconnectToken === msg.reconnectToken
          );
          const matchingAudience = live.state.audience.find(
            (a) => a.id === participantId && a.reconnectToken === msg.reconnectToken
          );
          if (!matchingPlayer && !matchingAudience) {
            throw new EngineError("SESSION_EXPIRED", "Session expired. Please join again.");
          }
          this.bindSocket(ws, live, {
            role: "participant",
            roomCode: live.state.code,
            participantId
          });
          setParticipantConnection(live.state, participantId, true, now);
          await this.broadcastRoom(live);
          return;
        }

        case "player:request_reclaim": {
          if (!this.limiter.allow(`reclaim:${clientIp}`, 10, 60_000, now)) {
            throw new EngineError("RATE_LIMITED", "Too many reclaim requests. Wait a moment.");
          }
          const code = normalizeRoomCode(msg.roomCode);
          const live = code ? this.rooms.get(code) : undefined;
          if (!live) {
            throw new EngineError("ROOM_NOT_FOUND", "Room has ended.");
          }
          const normalizedName = msg.name.trim().toLowerCase();
          const target = live.state.players.find(
            (p) =>
              !p.isBot &&
              !p.connected &&
              !p.kicked &&
              p.name.trim().toLowerCase() === normalizedName
          );
          if (!target) {
            throw new EngineError(
              "SEAT_UNAVAILABLE",
              "No disconnected player matches that name."
            );
          }

          // Replace any earlier request from this socket or for this player, notifying superseded devices.
          for (const [existingId, existing] of live.pendingReclaims.entries()) {
            if (existing.ws === ws || existing.req.playerId === target.id) {
              live.pendingReclaims.delete(existingId);
              if (existing.ws !== ws) {
                this.send(existing.ws, {
                  type: "reclaim:denied",
                  reason: "Another device requested this seat."
                });
              }
            }
          }

          const requestId = `rec_${randomBytes(6).toString("hex")}`;
          const confirmCode = String(1000 + (randomBytes(2).readUInt16BE(0) % 9000));
          const req: PendingReclaimRequest = {
            requestId,
            confirmCode,
            playerId: target.id,
            playerName: target.name,
            playerAvatar: target.avatar,
            requestedAt: now
          };
          live.pendingReclaims.set(requestId, { req, ws });
          this.send(ws, {
            type: "reclaim:pending",
            requestId,
            confirmCode,
            playerName: target.name
          });
          await this.broadcastRoom(live);
          return;
        }

        case "player:cancel_reclaim": {
          for (const live of this.rooms.values()) {
            const entry = live.pendingReclaims.get(msg.requestId);
            if (entry && entry.ws === ws) {
              live.pendingReclaims.delete(msg.requestId);
              await this.broadcastRoom(live);
              return;
            }
          }
          return;
        }

        case "player:leave": {
          const binding = this.bindings.get(ws);
          if (!binding || binding.role !== "participant" || !binding.participantId) {
            return;
          }
          const live = this.rooms.get(binding.roomCode);
          this.bindings.delete(ws);
          if (live) {
            if (live.participantSockets.get(binding.participantId) === ws) {
              live.participantSockets.delete(binding.participantId);
            }
            const prevOcc = live.state.phaseOccurrenceId;
            leaveRoom(live.state, binding.participantId, now);
            reconcileRoomProgress(live.state, this.engineCtx());
            this.afterStateChange(live, prevOcc);
          }
          return;
        }

        case "player:update_profile": {
          const { live, participantId } = this.requireParticipant(ws);
          updatePlayerProfile(
            live.state,
            participantId,
            { name: msg.name, avatar: msg.avatar },
            this.config,
            now
          );
          await this.broadcastRoom(live);
          return;
        }

        case "player:start_game": {
          const { live, participantId } = this.requireParticipant(ws);
          const player = live.state.players.find((p) => p.id === participantId);
          if (!player?.isVip) {
            throw new EngineError("VIP_ONLY", "Only the VIP player or TV host can start.");
          }
          const prevOcc = live.state.phaseOccurrenceId;
          startGame(live.state, this.engineCtx());
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "player:advance_phase": {
          const { live, participantId } = this.requireParticipant(ws);
          const player = live.state.players.find((p) => p.id === participantId);
          if (!player?.isVip) {
            throw new EngineError("VIP_ONLY", "Only the VIP player or TV host can skip ahead.");
          }
          const prevOcc = live.state.phaseOccurrenceId;
          advancePhase(live.state, this.engineCtx());
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "player:skip_bit": {
          const { live, participantId } = this.requireParticipant(ws);
          const player = live.state.players.find((p) => p.id === participantId);
          if (!player?.isVip) {
            throw new EngineError("VIP_ONLY", "Only the VIP player can skip this bit.");
          }
          const prevOcc = live.state.phaseOccurrenceId;
          if (skipBit(live.state, msg.occurrenceId, this.engineCtx())) {
            this.afterStateChange(live, prevOcc);
          }
          return;
        }

        case "player:toggle_pause": {
          const { live, participantId } = this.requireParticipant(ws);
          const player = live.state.players.find((p) => p.id === participantId);
          if (!player?.isVip) {
            throw new EngineError("VIP_ONLY", "Only the VIP player or TV host can pause.");
          }
          togglePause(live.state, now);
          this.scheduleBotsForPhase(live);
          await this.broadcastRoom(live);
          return;
        }

        case "player:extend_timer": {
          const { live, participantId } = this.requireParticipant(ws);
          const player = live.state.players.find((p) => p.id === participantId);
          if (!player?.isVip) {
            throw new EngineError("VIP_ONLY", "Only the VIP player or TV host can add time.");
          }
          extendTimer(live.state, msg.extraMs, now);
          await this.broadcastRoom(live);
          return;
        }

        case "player:set_music_level": {
          const { live, participantId } = this.requireParticipant(ws);
          const player = live.state.players.find((p) => p.id === participantId);
          if (!player?.isVip) {
            throw new EngineError("VIP_ONLY", "Only the VIP player or TV host can control TV music.");
          }
          live.state.musicLevel = msg.level;
          live.state.updatedAt = now;
          await this.broadcastRoom(live);
          return;
        }

        case "player:play_again": {
          const { live, participantId } = this.requireParticipant(ws);
          const player = live.state.players.find((p) => p.id === participantId);
          if (!player?.isVip) {
            throw new EngineError("VIP_ONLY", "Only the VIP player or TV host can restart.");
          }
          this.clearBotTimers(live);
          live.botScheduledOccurrenceId = null;
          resetToLobby(live.state, now);
          await this.broadcastRoom(live);
          return;
        }

        case "player:save_draft": {
          const { live, participantId } = this.requireParticipant(ws);
          if (!this.limiter.allow(`draft:${participantId}`, 24, 10_000, now)) {
            return;
          }
          saveDraft(
            live.state,
            {
              playerId: participantId,
              kind: msg.kind,
              matchupId: msg.matchupId ? parseMatchupId(msg.matchupId) : undefined,
              text: msg.text,
              parts: msg.parts
            },
            this.config,
            now
          );
          return;
        }

        case "player:submit_quip": {
          const { live, participantId } = this.requireParticipant(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          submitQuip(
            live.state,
            {
              playerId: participantId,
              matchupId: parseMatchupId(msg.matchupId),
              text: msg.text,
              usedBackupAnswer: msg.usedBackupAnswer
            },
            this.engineCtx()
          );
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "player:submit_three_line": {
          const { live, participantId } = this.requireParticipant(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          submitThreeLine(
            live.state,
            {
              playerId: participantId,
              matchupId: parseMatchupId(msg.matchupId),
              parts: msg.parts,
              usedBackupAnswer: msg.usedBackupAnswer
            },
            this.engineCtx()
          );
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "player:submit_ranked_finale": {
          const { live, participantId } = this.requireParticipant(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          submitRankedFinale(
            live.state,
            {
              playerId: participantId,
              text: msg.text,
              usedBackupAnswer: msg.usedBackupAnswer
            },
            this.engineCtx()
          );
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "player:cast_vote": {
          const { live, participantId, isAudience } = this.requireParticipant(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          castMatchupVote(
            live.state,
            {
              voterId: participantId,
              isAudience,
              matchupId: parseMatchupId(msg.matchupId),
              side: msg.side
            },
            this.engineCtx()
          );
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "player:cast_ranked_finale_votes": {
          const { live, participantId, isAudience } = this.requireParticipant(ws);
          const prevOcc = live.state.phaseOccurrenceId;
          castRankedFinaleVotes(
            live.state,
            {
              voterId: participantId,
              isAudience,
              picks: {
                gold: parsePlayerId(msg.picks.gold),
                silver: msg.picks.silver ? parsePlayerId(msg.picks.silver) : undefined,
                bronze: msg.picks.bronze ? parsePlayerId(msg.picks.bronze) : undefined
              }
            },
            this.engineCtx()
          );
          this.afterStateChange(live, prevOcc);
          return;
        }

        case "player:react": {
          const { live, participantId } = this.requireParticipant(ws);
          if (!this.limiter.allow(`react:${participantId}`, 6, 5_000, now)) {
            return;
          }
          const sender =
            live.state.players.find((p) => p.id === participantId) ??
            live.state.audience.find((a) => a.id === participantId);
          if (!sender) return;
          const reactionMsg: ServerMessage = {
            type: "host:reaction",
            reaction: msg.reaction,
            senderName: sender.name,
            senderAvatar: sender.avatar,
            id: randomBytes(4).toString("hex")
          };
          for (const hostWs of live.hostSockets) {
            this.send(hostWs, reactionMsg);
          }
          for (const watchWs of live.watchSockets) {
            this.send(watchWs, reactionMsg);
          }
          return;
        }

        default: {
          const _exhaustive: never = msg;
          return _exhaustive;
        }
      }
    } catch (err) {
      if (err instanceof EngineError) {
        this.send(ws, { type: "error", code: err.code, message: err.message });
      } else {
        const message = err instanceof Error ? err.message : "Unexpected server error.";
        logEvent("error", "ws.handler_error", { message });
        this.send(ws, { type: "error", code: "INTERNAL_ERROR", message });
      }
    }
  }

  private requireHostRoom(ws: WebSocket): LiveRoom {
    const binding = this.bindings.get(ws);
    if (!binding || binding.role !== "host") {
      throw new EngineError("NOT_HOST", "Only the TV host can perform that action.");
    }
    const live = this.rooms.get(binding.roomCode);
    if (!live) {
      throw new EngineError("ROOM_NOT_FOUND", "Room no longer exists.");
    }
    return live;
  }

  private requireParticipant(ws: WebSocket): {
    live: LiveRoom;
    participantId: PlayerId;
    isAudience: boolean;
  } {
    const binding = this.bindings.get(ws);
    if (!binding || binding.role !== "participant" || !binding.participantId) {
      throw new EngineError("NOT_JOINED", "Please join a room first.");
    }
    const live = this.rooms.get(binding.roomCode);
    if (!live) {
      throw new EngineError("ROOM_NOT_FOUND", "Room no longer exists.");
    }
    const isAudience = live.state.audience.some((a) => a.id === binding.participantId);
    return { live, participantId: binding.participantId, isAudience };
  }
}
