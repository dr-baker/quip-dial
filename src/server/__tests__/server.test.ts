import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { GAME_CONFIG } from "../../generated/config.js";
import { PROMPT_PACKS } from "../../generated/packs.js";
import type { ClientMessage } from "../../shared/schemas.js";
import type { HostStateSnapshot, PlayerStateSnapshot, ServerMessage } from "../../shared/types.js";
import { startQuipServer, type QuipServerHandle } from "../server.js";

class TestSocket {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  closeCode: number | null = null;
  private waiters: Array<(msg: ServerMessage) => void> = [];
  private closeWaiters: Array<(code: number) => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString("utf8")) as ServerMessage;
      this.messages.push(msg);
      const pending = this.waiters;
      this.waiters = [];
      for (const fn of pending) fn(msg);
    });
    ws.on("close", (code) => {
      this.closeCode = code;
      const pending = this.closeWaiters;
      this.closeWaiters = [];
      for (const fn of pending) fn(code);
    });
  }

  static async connect(url: string): Promise<TestSocket> {
    const ws = new WebSocket(url);
    await new Promise<void>((res, rej) => {
      ws.once("open", () => res());
      ws.once("error", rej);
    });
    return new TestSocket(ws);
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitForClose(timeoutMs = 3000): Promise<number> {
    if (this.closeCode !== null) return Promise.resolve(this.closeCode);
    return new Promise<number>((res, rej) => {
      const timer = setTimeout(() => rej(new Error("Timed out waiting for WS close")), timeoutMs);
      this.closeWaiters.push((code) => {
        clearTimeout(timer);
        res(code);
      });
    });
  }

  async waitFor<T extends ServerMessage>(
    predicate: (msg: ServerMessage) => msg is T,
    timeoutMs = 3000
  ): Promise<T> {
    const existing = [...this.messages].reverse().find(predicate);
    if (existing) return existing;

    return new Promise<T>((res, rej) => {
      const timer = setTimeout(() => rej(new Error("Timed out waiting for WS message")), timeoutMs);
      const check = (msg: ServerMessage) => {
        if (predicate(msg)) {
          clearTimeout(timer);
          res(msg);
        } else {
          this.waiters.push(check);
        }
      };
      this.waiters.push(check);
    });
  }

  async nextState<T extends "host:state" | "player:state">(
    kind: T,
    predicate: (msg: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 3000
  ): Promise<Extract<ServerMessage, { type: T }>> {
    return this.waitFor(
      (msg): msg is Extract<ServerMessage, { type: T }> =>
        msg.type === kind && predicate(msg as Extract<ServerMessage, { type: T }>),
      timeoutMs
    );
  }

  close(): void {
    this.ws.close();
  }
}

describe("Live HTTP + WebSocket Server", () => {
  let server: QuipServerHandle | null = null;
  const sockets: TestSocket[] = [];

  afterEach(async () => {
    for (const s of sockets) s.close();
    sockets.length = 0;
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("hosts a live room, serves QR SVG safely, supports /watch mirror, host-approved reclaim, and completes a round", async () => {
    server = await startQuipServer({
      config: GAME_CONFIG,
      packs: PROMPT_PACKS,
      port: 0,
      host: "127.0.0.1",
      clientDistDir: resolve(process.cwd(), "dist", "client")
    });

    const healthRes = await fetch(`http://127.0.0.1:${server.port}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; packs: number };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.packs).toBe(PROMPT_PACKS.length);

    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const host = await TestSocket.connect(wsUrl);
    sockets.push(host);

    // Ping echoes clientSentAt for RTT clock sync
    const pingSentAt = 123456789;
    host.send({ type: "ping", clientSentAt: pingSentAt });
    const pong = await host.waitFor(
      (m): m is Extract<ServerMessage, { type: "pong" }> => m.type === "pong"
    );
    expect(pong.clientSentAt).toBe(pingSentAt);

    host.send({ type: "host:create_room" });
    const created = await host.nextState("host:state", (m) => m.state.phase.kind === "lobby");
    const roomCode = created.state.roomCode;
    expect(created.state.network.qrUrl).toContain(`/api/rooms/${roomCode}/qr.svg`);

    const qrRes = await fetch(`http://127.0.0.1:${server.port}${created.state.network.qrUrl}`);
    expect(qrRes.status).toBe(200);
    expect(await qrRes.text()).toContain("<svg");

    const roomApi = (await (
      await fetch(`http://127.0.0.1:${server.port}/api/rooms/${roomCode}`)
    ).json()) as Record<string, unknown>;
    expect(roomApi.exists).toBe(true);
    expect(roomApi.inLobby).toBe(true);
    // Must not expose player IDs or names on public room summary endpoint
    expect("disconnectedPlayers" in roomApi).toBe(false);

    // Read-only watch spectator receives host:state without hostToken
    const watcher = await TestSocket.connect(wsUrl);
    sockets.push(watcher);
    watcher.send({ type: "watch:join", roomCode });
    const watchSnap = await watcher.nextState("host:state", (m) => m.state.roomCode === roomCode);
    expect(watchSnap.state.isWatchOnly).toBe(true);
    expect(watchSnap.state.hostToken).toBe("");
    watcher.send({ type: "host:advance_phase" });
    const watchErr = await watcher.waitFor(
      (m): m is Extract<ServerMessage, { type: "error" }> => m.type === "error"
    );
    expect(watchErr.code).toBe("NOT_HOST");

    const phones: Array<{ sock: TestSocket; state: PlayerStateSnapshot }> = [];
    for (const [name, avatar] of [
      ["Alice", "pip"],
      ["Bob", "barnaby"],
      ["Cara", "marmalade"]
    ] as const) {
      const sock = await TestSocket.connect(wsUrl);
      sockets.push(sock);
      sock.send({ type: "player:join", roomCode, name, avatar });
      const joined = await sock.nextState("player:state", (m) => m.state.phase.kind === "lobby");
      phones.push({ sock, state: joined.state });
    }

    // VIP phone toggles TV music off and starts the game!
    expect(phones[0]!.state.self.isVip).toBe(true);
    phones[0]!.sock.send({ type: "player:set_music_level", level: "off" });
    const mutedHost = await host.nextState("host:state", (m) => m.state.musicLevel === "off");
    expect(mutedHost.state.musicLevel).toBe("off");

    phones[0]!.sock.send({ type: "player:start_game" });

    await host.nextState("host:state", (m) => m.state.phase.kind === "round_intro");
    host.send({ type: "host:advance_phase" });

    const writingStates = await Promise.all(
      phones.map((p) =>
        p.sock.nextState("player:state", (m) => m.state.phase.kind === "writing")
      )
    );

    // Duplicate tab reconnect closes the previous socket with code 4001 (session_replaced)
    const p0Self = writingStates[0]!.state.self;
    const oldSock = phones[0]!.sock;
    const replacement = await TestSocket.connect(wsUrl);
    sockets.push(replacement);
    replacement.send({
      type: "player:reconnect",
      roomCode,
      playerId: p0Self.id,
      reconnectToken: p0Self.reconnectToken
    });
    const replacedCloseCode = await oldSock.waitForClose();
    expect(replacedCloseCode).toBe(4001);
    const restored = await replacement.nextState(
      "player:state",
      (m) => m.state.phase.kind === "writing"
    );
    expect(restored.state.self.id).toBe(p0Self.id);
    phones[0]!.sock = replacement;

    // Host-approved seat reclaim flow for disconnected player 1 (Bob)
    phones[1]!.sock.close();
    await host.nextState(
      "host:state",
      (m) => m.state.players.some((p) => p.name === "Bob" && !p.connected)
    );
    const bobNewPhone = await TestSocket.connect(wsUrl);
    sockets.push(bobNewPhone);
    bobNewPhone.send({ type: "player:request_reclaim", roomCode, name: "Bob" });
    const pendingMsg = await bobNewPhone.waitFor(
      (m): m is Extract<ServerMessage, { type: "reclaim:pending" }> => m.type === "reclaim:pending"
    );
    expect(pendingMsg.playerName).toBe("Bob");

    const hostWithToast = await host.nextState(
      "host:state",
      (m) => m.state.pendingReclaims.length === 1
    );
    host.send({
      type: "host:approve_reclaim",
      requestId: hostWithToast.state.pendingReclaims[0]!.requestId
    });
    const bobReclaimed = await bobNewPhone.nextState(
      "player:state",
      (m) => m.state.self.name === "Bob" && m.state.phase.kind === "writing"
    );
    phones[1]!.sock = bobNewPhone;
    writingStates[1] = bobReclaimed;

    // Submit all 2 prompts per player
    for (let i = 0; i < phones.length; i += 1) {
      const state = i === 0 ? restored.state : writingStates[i]!.state;
      if (state.phase.kind !== "writing") throw new Error("expected writing");
      for (const task of state.phase.pendingTasks) {
        phones[i]!.sock.send({
          type: "player:submit_quip",
          matchupId: task.matchupId,
          text: `Quip from ${state.self.name} on ${task.matchupId}`
        });
      }
    }

    const revealMsg = await host.nextState(
      "host:state",
      (m): m is { type: "host:state"; state: HostStateSnapshot } =>
        m.state.phase.kind === "matchup_reveal"
    );
    expect(revealMsg.state.phase.kind).toBe("matchup_reveal");
  });

  it("schedules every bot once per voting occurrence without overwriting ballots and rejects oversized payloads", async () => {
    const fastConfig = {
      ...GAME_CONFIG,
      bots: {
        ...GAME_CONFIG.bots,
        writeDelayMinMs: 20,
        writeDelayMaxMs: 60,
        voteDelayMinMs: 20,
        voteDelayMaxMs: 60
      }
    };

    server = await startQuipServer({
      config: fastConfig,
      packs: PROMPT_PACKS,
      port: 0,
      host: "127.0.0.1",
      clientDistDir: resolve(process.cwd(), "dist", "client")
    });

    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const host = await TestSocket.connect(wsUrl);
    sockets.push(host);

    host.send({ type: "host:create_room" });
    const created = await host.nextState("host:state", (m) => m.state.phase.kind === "lobby");
    const roomCode = created.state.roomCode;

    // 2 humans + 2 bots
    const human1 = await TestSocket.connect(wsUrl);
    const human2 = await TestSocket.connect(wsUrl);
    sockets.push(human1, human2);
    human1.send({ type: "player:join", roomCode, name: "H1", avatar: "pip" });
    human2.send({ type: "player:join", roomCode, name: "H2", avatar: "barnaby" });
    await human1.nextState("player:state", (m) => m.state.phase.kind === "lobby");
    await human2.nextState("player:state", (m) => m.state.phase.kind === "lobby");

    host.send({ type: "host:add_bot" });
    host.send({ type: "host:add_bot" });
    await host.nextState("host:state", (m) => m.state.players.length === 4);

    host.send({ type: "host:start_game" });
    await host.nextState("host:state", (m) => m.state.phase.kind === "round_intro");
    host.send({ type: "host:advance_phase" }); // -> writing

    // Wait for both bots to finish writing both of their prompts
    await host.nextState("host:state", (m) => {
      if (m.state.phase.kind !== "writing") return false;
      const botIds = new Set(m.state.players.filter((p) => p.isBot).map((p) => p.id));
      return m.state.phase.progress
        .filter((r) => botIds.has(r.playerId))
        .every((r) => r.doneCount === r.totalCount && r.totalCount === 2);
    });

    // Skip to Round 3 Ranked Finale writing with all 4 players
    const seenOccIds = new Set<string>(
      host.messages
        .filter((m): m is Extract<ServerMessage, { type: "host:state" }> => m.type === "host:state")
        .map((m) => m.state.occurrenceId)
    );
    let reachedRankedFinaleWriting = false;
    for (let step = 0; step < 30; step += 1) {
      host.send({ type: "host:advance_phase" });
      const next = await host.waitFor(
        (m): m is Extract<ServerMessage, { type: "host:state" }> =>
          m.type === "host:state" && !seenOccIds.has(m.state.occurrenceId)
      );
      seenOccIds.add(next.state.occurrenceId);
      if (next.state.phase.kind === "ranked_finale_writing") {
        reachedRankedFinaleWriting = true;
        break;
      }
    }
    expect(reachedRankedFinaleWriting).toBe(true);

    // Both humans submit Ranked Finale; bots submit automatically -> enters ranked_finale_voting
    human1.send({ type: "player:submit_ranked_finale", text: "Human one answer" });
    human2.send({ type: "player:submit_ranked_finale", text: "Human two answer" });

    const llVoting = await host.nextState(
      "host:state",
      (m) => m.state.phase.kind === "ranked_finale_voting"
    );
    expect(llVoting.state.phase.kind).toBe("ranked_finale_voting");

    // Both bots MUST cast distinct ballots so votedCount reaches 2 (before humans vote)!
    const bothBotsVoted = await host.nextState(
      "host:state",
      (m) => m.state.phase.kind === "ranked_finale_voting" && m.state.phase.votedCount >= 2
    );
    expect(bothBotsVoted.state.phase.kind).toBe("ranked_finale_voting");

    // Oversized WS payload (> 16KB) is closed with 1009 (Message Too Big)
    const abuseSock = await TestSocket.connect(wsUrl);
    sockets.push(abuseSock);
    abuseSock.ws.send("x".repeat(GAME_CONFIG.server.maxWsPayloadBytes + 512));
    const abuseCode = await abuseSock.waitForClose();
    expect(abuseCode).toBe(1009);
  });
});
