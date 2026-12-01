import {
  parseMatchupId,
  parsePackId,
  parsePromptId,
  parseReconnectToken,
  type MatchupId,
  type PackId,
  type PlayerId,
  type ReconnectToken,
  type RoomCode
} from "../shared/ids.js";
import type {
  AvatarId,
  GameConfig,
  RankedFinalePrompt,
  PromptPack,
  RoomSettings,
  StandardPrompt,
  ThreeLinePrompt
} from "../shared/schemas.js";
import type {
  GamePhase,
  HeadToHeadMatchup,
  HostMatchupPublic,
  HostPhaseView,
  HostStateSnapshot,
  RankedFinaleEntry,
  RankedFinaleState,
  MatchupSide,
  NetworkJoinInfo,
  PackSummary,
  PendingReclaimRequest,
  PlayerPhaseView,
  PlayerPromptTask,
  PlayerRecord,
  PlayerStateSnapshot,
  PublicPlayer,
  RoomState,
  RoundNumber
} from "../shared/types.js";
import { buildStandardRoundPairings, buildThreeLinePairings, shuffleArray } from "./pairing.js";
import {
  computeGameAwards,
  computePlayerRanks,
  detectMatchupJinx,
  evaluateRankedFinaleScores,
  evaluateMatchupResult
} from "./scoring.js";
import {
  createInitialShowState,
  didOverallLeadChange,
  directGameOverScene,
  directRankedFinaleResultScene,
  directLobbyScene,
  directMatchupResultScene,
  directMatchupRevealScene,
  directRoundIntroScene,
  directScoreboardScene,
  directVotingScene,
  directWritingScene
} from "./show-director.js";

export interface EngineContext {
  packs: readonly PromptPack[];
  config: GameConfig;
  now: number;
  rng: () => number;
}

export class EngineError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const SKIPPABLE_BIT_PHASES = new Set<GamePhase["kind"]>([
  "round_intro",
  "matchup_reveal",
  "matchup_result",
  "scoreboard",
  "ranked_finale_result"
]);

function getTimerSchedule(room: RoomState, config: GameConfig) {
  return config.timers[room.settings.timerPreset];
}

function draftKey(playerId: PlayerId, scope: string): string {
  return `${playerId}:${scope}`;
}

const OFFLINE_AUDIENCE_GRACE_MS = 120_000;

function setPhase(
  room: RoomState,
  nextPhase: GamePhase,
  now: number,
  revealAt: number | null = null
): void {
  room.occurrenceCounter += 1;
  room.phaseOccurrenceId = `occ_${room.occurrenceCounter}_${nextPhase.kind}`;
  room.phaseStartedAt = now;
  room.phaseRevealAt = revealAt;
  room.phase = nextPhase;
  if (room.paused) {
    room.pauseRemainingMs =
      "endsAt" in nextPhase ? Math.max(0, nextPhase.endsAt - now) : null;
    room.pauseRevealRemainingMs =
      revealAt !== null ? Math.max(0, revealAt - now) : null;
  } else {
    room.pauseRemainingMs = null;
    room.pauseRevealRemainingMs = null;
  }
  room.updatedAt = now;
}

function toPublicPlayer(player: PlayerRecord, rank?: number): PublicPlayer {
  return {
    id: player.id,
    name: player.name,
    avatar: player.avatar,
    isVip: player.isVip,
    isBot: player.isBot,
    connected: player.connected,
    score: player.score,
    roundDelta: player.roundDelta,
    sweepCount: player.sweepCount,
    rank
  };
}

function getPackName(packs: readonly PromptPack[], packId: PackId): string {
  return packs.find((p) => p.id === packId)?.name ?? "Prompt Pack";
}

function ensureUniqueName(existingNames: readonly string[], requested: string, maxLen: number): string {
  const cleaned = requested.trim().replace(/\s+/g, " ").slice(0, maxLen) || "Player";
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  if (!taken.has(cleaned.toLowerCase())) {
    return cleaned;
  }
  for (let suffix = 2; suffix < 99; suffix += 1) {
    const candidate = `${cleaned.slice(0, Math.max(1, maxLen - 3))} ${suffix}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return cleaned;
}

function reassignVip(players: PlayerRecord[]): void {
  const activeVip = players.find((p) => p.isVip && !p.isBot && !p.kicked && p.connected);
  if (activeVip) return;

  const connectedHuman = players.find((p) => !p.isBot && !p.kicked && p.connected);
  if (connectedHuman) {
    for (const p of players) p.isVip = false;
    connectedHuman.isVip = true;
    return;
  }

  // Nobody is currently connected: preserve an existing non-kicked human VIP if present.
  const existingHumanVip = players.find((p) => p.isVip && !p.isBot && !p.kicked);
  if (existingHumanVip) return;

  for (const p of players) p.isVip = false;
  const fallback = players.find((p) => !p.isBot && !p.kicked) ?? players.find((p) => !p.kicked);
  if (fallback) {
    fallback.isVip = true;
  }
}

function getActivePacks(room: RoomState, packs: readonly PromptPack[]): PromptPack[] {
  const enabled = new Set(room.settings.enabledPackIds);
  const matched = packs.filter((p) => enabled.has(p.id));
  return matched.length > 0 ? matched : [...packs];
}

function applyContentFilter<T extends { prompt: { spicy?: boolean } }>(
  room: RoomState,
  pool: T[],
  minNeeded: number
): T[] {
  if (room.settings.contentFilter !== "pg13") return pool;
  const clean = pool.filter((item) => !item.prompt.spicy);
  return clean.length >= minNeeded ? clean : pool;
}

function drawFromPool<T extends { prompt: { id: string } }>(
  room: RoomState,
  allPool: readonly T[],
  count: number,
  rng: () => number
): T[] {
  if (allPool.length === 0) {
    throw new EngineError("NO_PROMPTS", "No prompts available in the selected packs.");
  }
  const used = new Set(room.usedPromptIds);
  let fresh = allPool.filter((item) => !used.has(item.prompt.id));
  if (fresh.length < count) {
    const ids = new Set(allPool.map((item) => item.prompt.id));
    room.usedPromptIds = room.usedPromptIds.filter((id) => !ids.has(id));
    fresh = [...allPool];
  }

  const picked: T[] = [];
  let bag = shuffleArray(fresh, rng);
  while (picked.length < count) {
    if (bag.length === 0) {
      bag = shuffleArray(allPool, rng);
    }
    const next = bag.shift();
    if (!next) break;
    picked.push(next);
  }
  for (const item of picked) {
    room.usedPromptIds.push(item.prompt.id);
  }
  return picked;
}

function drawStandardPrompts(
  room: RoomState,
  count: number,
  packs: readonly PromptPack[],
  rng: () => number
): Array<{ packId: PackId; prompt: StandardPrompt }> {
  const activePacks = getActivePacks(room, packs);
  const rawPool = activePacks.flatMap((pack) =>
    pack.standard.map((prompt) => ({ packId: parsePackId(pack.id), prompt }))
  );
  const allPool = applyContentFilter(room, rawPool, count);
  return drawFromPool(room, allPool, count, rng);
}

function drawThreeLinePrompts(
  room: RoomState,
  count: number,
  packs: readonly PromptPack[],
  rng: () => number
): Array<{ packId: PackId; prompt: ThreeLinePrompt }> {
  const activePacks = getActivePacks(room, packs);
  const rawPool = activePacks.flatMap((pack) =>
    pack.threeLine.map((prompt) => ({ packId: parsePackId(pack.id), prompt }))
  );
  const allPool = applyContentFilter(room, rawPool, count);
  return drawFromPool(room, allPool, count, rng);
}

function drawRankedFinalePrompt(
  room: RoomState,
  packs: readonly PromptPack[],
  rng: () => number
): { packId: PackId; prompt: RankedFinalePrompt } {
  const activePacks = getActivePacks(room, packs);
  const rawPool = activePacks.flatMap((pack) =>
    pack.rankedFinale.map((prompt) => ({ packId: parsePackId(pack.id), prompt }))
  );
  const allPool = applyContentFilter(room, rawPool, 1);
  return drawFromPool(room, allPool, 1, rng)[0]!;
}

export function createRoom(params: {
  code: RoomCode;
  hostToken: string;
  defaultPackIds: readonly string[];
  settings?: RoomSettings;
  now: number;
  rng?: () => number;
}): RoomState {
  const settings: RoomSettings = params.settings ?? {
    enabledPackIds: [...params.defaultPackIds],
    finalRoundMode: "ranked_finale",
    timerPreset: "standard",
    audienceVoting: true,
    contentFilter: "all"
  };
  const rng = params.rng ?? Math.random;

  const room: RoomState = {
    code: params.code,
    hostToken: params.hostToken,
    settings,
    players: [],
    audience: [],
    usedPromptIds: [],
    round1Pairs: [],
    drafts: {},
    highlights: [],
    phase: { kind: "lobby" },
    occurrenceCounter: 1,
    phaseOccurrenceId: "occ_1_lobby",
    phaseStartedAt: params.now,
    phaseRevealAt: null,
    showState: createInitialShowState(rng),
    musicLevel: "on",
    paused: false,
    pauseRemainingMs: null,
    pauseRevealRemainingMs: null,
    createdAt: params.now,
    updatedAt: params.now
  };
  directLobbyScene(room);
  return room;
}

export function updateRoomSettings(
  room: RoomState,
  settings: RoomSettings,
  packs: readonly PromptPack[],
  now: number
): void {
  if (room.phase.kind !== "lobby") {
    throw new EngineError("NOT_IN_LOBBY", "Settings can only be changed in the lobby.");
  }
  const validPackIds = new Set(packs.map((p) => p.id));
  const filtered = settings.enabledPackIds.filter((id) => validPackIds.has(id));
  if (filtered.length === 0) {
    throw new EngineError("EMPTY_PACKS", "Select at least one prompt pack.");
  }
  room.settings = {
    ...settings,
    enabledPackIds: filtered
  };
  room.updatedAt = now;
}

function pruneOfflineAudience(room: RoomState, now: number): void {
  room.audience = room.audience.filter(
    (a) => a.connected || a.disconnectedAt === null || now - a.disconnectedAt < OFFLINE_AUDIENCE_GRACE_MS
  );
}

export function joinRoom(
  room: RoomState,
  params: {
    playerId: PlayerId;
    name: string;
    avatar: AvatarId;
    asAudience?: boolean;
    isBot?: boolean;
    reconnectToken: ReconnectToken;
    config: GameConfig;
    now: number;
  }
): { isAudience: boolean; assignedName: string } {
  pruneOfflineAudience(room, params.now);

  const existingNames = [
    ...room.players.map((p) => p.name),
    ...room.audience.map((a) => a.name)
  ];
  const assignedName = ensureUniqueName(
    existingNames,
    params.name,
    params.config.players.maxNameLength
  );

  const shouldJoinAsAudience =
    Boolean(params.asAudience) ||
    room.phase.kind !== "lobby" ||
    room.players.length >= params.config.players.maxPlayers;

  if (shouldJoinAsAudience) {
    if (params.isBot) {
      throw new EngineError("ROOM_FULL", "Room is full.");
    }
    if (room.audience.length >= params.config.players.maxAudience) {
      // Evict the oldest disconnected spectator before rejecting a live spectator.
      const oldestOfflineIdx = room.audience.findIndex((a) => !a.connected);
      if (oldestOfflineIdx !== -1) {
        room.audience.splice(oldestOfflineIdx, 1);
      } else {
        throw new EngineError("AUDIENCE_FULL", "Audience is full.");
      }
    }
    room.audience.push({
      id: params.playerId,
      name: assignedName,
      avatar: params.avatar,
      connected: true,
      disconnectedAt: null,
      reconnectToken: params.reconnectToken
    });
    room.updatedAt = params.now;
    return { isAudience: true, assignedName };
  }

  room.players.push({
    id: params.playerId,
    name: assignedName,
    avatar: params.avatar,
    isVip: false,
    isBot: Boolean(params.isBot),
    connected: true,
    disconnectedAt: null,
    kicked: false,
    score: 0,
    roundDelta: 0,
    sweepCount: 0,
    backupAnswerCount: 0,
    bestMatchupPoints: 0,
    speedDemonCount: 0,
    buzzerSaveCount: 0,
    reconnectToken: params.reconnectToken
  });
  reassignVip(room.players);
  if (room.phase.kind === "lobby") {
    directLobbyScene(room);
  }
  room.updatedAt = params.now;
  return { isAudience: false, assignedName };
}

export function updatePlayerProfile(
  room: RoomState,
  playerId: PlayerId,
  updates: { name?: string; avatar?: AvatarId },
  config: GameConfig,
  now: number
): void {
  if (room.phase.kind !== "lobby") return;
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return;
  if (updates.name) {
    const otherNames = [
      ...room.players.filter((p) => p.id !== playerId).map((p) => p.name),
      ...room.audience.map((a) => a.name)
    ];
    player.name = ensureUniqueName(otherNames, updates.name, config.players.maxNameLength);
  }
  if (updates.avatar) {
    player.avatar = updates.avatar;
  }
  room.updatedAt = now;
}

export function setParticipantConnection(
  room: RoomState,
  participantId: PlayerId,
  connected: boolean,
  now: number
): void {
  const player = room.players.find((p) => p.id === participantId);
  if (player) {
    if (connected && player.kicked) return;
    player.connected = connected;
    player.disconnectedAt = connected ? null : now;
    if (!connected && player.isVip) {
      reassignVip(room.players);
    } else if (connected && !room.players.some((p) => p.isVip && p.connected && !p.isBot && !p.kicked)) {
      reassignVip(room.players);
    }
    room.updatedAt = now;
    return;
  }
  const aud = room.audience.find((a) => a.id === participantId);
  if (aud) {
    aud.connected = connected;
    aud.disconnectedAt = connected ? null : now;
    room.updatedAt = now;
  }
}

export function leaveRoom(room: RoomState, participantId: PlayerId, now: number): boolean {
  const playerIdx = room.players.findIndex((p) => p.id === participantId);
  if (playerIdx !== -1) {
    if (room.phase.kind === "lobby") {
      room.players.splice(playerIdx, 1);
      reassignVip(room.players);
      directLobbyScene(room);
    } else {
      const player = room.players[playerIdx]!;
      player.connected = false;
      player.disconnectedAt = now;
      if (player.isVip) {
        reassignVip(room.players);
      }
    }
    room.updatedAt = now;
    return true;
  }
  const audIdx = room.audience.findIndex((a) => a.id === participantId);
  if (audIdx !== -1) {
    room.audience.splice(audIdx, 1);
    room.updatedAt = now;
    return true;
  }
  return false;
}

export function transferVip(room: RoomState, targetPlayerId: PlayerId, now: number): boolean {
  const target = room.players.find((p) => p.id === targetPlayerId && !p.isBot && !p.kicked);
  if (!target) return false;
  for (const p of room.players) {
    p.isVip = p.id === target.id;
  }
  room.updatedAt = now;
  return true;
}

export function reclaimDisconnectedSeat(
  room: RoomState,
  playerId: PlayerId,
  newToken: ReconnectToken,
  now: number
): boolean {
  const player = room.players.find(
    (p) => p.id === playerId && !p.isBot && !p.connected && !p.kicked
  );
  if (!player) return false;
  player.connected = true;
  player.disconnectedAt = null;
  player.reconnectToken = newToken;
  reassignVip(room.players);
  room.updatedAt = now;
  return true;
}

export function kickPlayer(
  room: RoomState,
  playerId: PlayerId,
  now: number,
  revokedToken?: ReconnectToken
): boolean {
  const idx = room.players.findIndex((p) => p.id === playerId);
  if (idx === -1) return false;
  if (room.phase.kind === "lobby") {
    room.players.splice(idx, 1);
    reassignVip(room.players);
    directLobbyScene(room);
  } else {
    const player = room.players[idx]!;
    player.connected = false;
    player.disconnectedAt = now;
    player.kicked = true;
    player.isVip = false;
    player.reconnectToken = revokedToken ?? parseReconnectToken(`revoked_${now}_${idx}`);
    reassignVip(room.players);
  }
  room.updatedAt = now;
  return true;
}

export function saveDraft(
  room: RoomState,
  params: {
    playerId: PlayerId;
    kind: "standard" | "three_line" | "ranked_finale";
    matchupId?: MatchupId;
    text?: string;
    parts?: [string, string, string];
  },
  config: GameConfig,
  now: number
): void {
  const player = room.players.find((p) => p.id === params.playerId && !p.kicked);
  if (!player) return;

  if (params.kind === "ranked_finale") {
    if (room.phase.kind !== "ranked_finale_writing") return;
    const cleaned = (params.text ?? "").trim().replace(/\s+/g, " ").slice(0, config.players.maxAnswerLength);
    const key = draftKey(params.playerId, "ranked_finale");
    if (cleaned.length > 0) {
      room.drafts[key] = { text: cleaned, updatedAt: now };
    } else {
      delete room.drafts[key];
    }
    return;
  }

  if (room.phase.kind !== "writing" || !params.matchupId) return;
  const matchup = room.phase.matchups.find(
    (m) => m.id === params.matchupId && (m.leftPlayerId === params.playerId || m.rightPlayerId === params.playerId)
  );
  if (!matchup) return;

  const key = draftKey(params.playerId, params.matchupId);
  if (params.kind === "three_line" && params.parts) {
    const maxPart = config.players.maxThreeLinePartLength;
    const cleanedParts: [string, string, string] = [
      params.parts[0].trim().replace(/\s+/g, " ").slice(0, maxPart),
      params.parts[1].trim().replace(/\s+/g, " ").slice(0, maxPart),
      params.parts[2].trim().replace(/\s+/g, " ").slice(0, maxPart)
    ];
    if (cleanedParts.some((part) => part.length > 0)) {
      room.drafts[key] = { parts: cleanedParts, updatedAt: now };
    } else {
      delete room.drafts[key];
    }
  } else {
    const cleaned = (params.text ?? "").trim().replace(/\s+/g, " ").slice(0, config.players.maxAnswerLength);
    if (cleaned.length > 0) {
      room.drafts[key] = { text: cleaned, updatedAt: now };
    } else {
      delete room.drafts[key];
    }
  }
}

function makeRoundIntroPhase(
  room: RoomState,
  round: RoundNumber,
  ctx: EngineContext
): GamePhase {
  const schedule = getTimerSchedule(room, ctx.config);
  if (round === 1) {
    return {
      kind: "round_intro",
      round: 1,
      label: "Round 1",
      multiplierLabel: "1× Points",
      subtitle: "Two prompts each. Write something funny.",
      endsAt: ctx.now + schedule.roundIntroMs
    };
  }
  if (round === 2) {
    return {
      kind: "round_intro",
      round: 2,
      label: "Round 2",
      multiplierLabel: "Double Points",
      subtitle: "Fresh matchups. Every vote is worth 2×.",
      endsAt: ctx.now + schedule.roundIntroMs
    };
  }
  if (room.settings.finalRoundMode === "three_line") {
    return {
      kind: "round_intro",
      round: 3,
      label: "Final Round: Three-Line Duel",
      multiplierLabel: "Triple Points",
      subtitle: "Answer in three lines. Setup, build, punchline.",
      endsAt: ctx.now + schedule.roundIntroMs
    };
  }
  return {
    kind: "round_intro",
    round: 3,
    label: "Final Round: Ranked Finale",
    multiplierLabel: "Medal Finale",
    subtitle: "One prompt for everyone. Award Gold, Silver, and Bronze.",
    endsAt: ctx.now + schedule.roundIntroMs
  };
}

export function startGame(room: RoomState, ctx: EngineContext): void {
  if (room.phase.kind !== "lobby") {
    throw new EngineError("ALREADY_STARTED", "Game is already in progress.");
  }
  if (room.players.length < ctx.config.players.minPlayers) {
    throw new EngineError(
      "NOT_ENOUGH_PLAYERS",
      `Need at least ${ctx.config.players.minPlayers} players to start.`
    );
  }
  for (const player of room.players) {
    player.score = 0;
    player.roundDelta = 0;
    player.sweepCount = 0;
    player.backupAnswerCount = 0;
    player.bestMatchupPoints = 0;
    player.speedDemonCount = 0;
    player.buzzerSaveCount = 0;
    player.kicked = false;
  }
  room.highlights = [];
  room.round1Pairs = [];
  room.drafts = {};
  room.showState = createInitialShowState(ctx.rng);
  room.paused = false;
  room.pauseRemainingMs = null;
  room.pauseRevealRemainingMs = null;
  setPhase(room, makeRoundIntroPhase(room, 1, ctx), ctx.now);
  directRoundIntroScene(room, 1, ctx.rng);
}

export function resetToLobby(room: RoomState, now: number, rng: () => number = Math.random): void {
  // Drop players who were kicked mid-game and disconnected spectators so seats stay clean.
  room.players = room.players.filter((p) => !p.kicked);
  room.audience = room.audience.filter((a) => a.connected);
  for (const player of room.players) {
    player.score = 0;
    player.roundDelta = 0;
    player.sweepCount = 0;
    player.backupAnswerCount = 0;
    player.bestMatchupPoints = 0;
    player.speedDemonCount = 0;
    player.buzzerSaveCount = 0;
  }
  reassignVip(room.players);
  room.highlights = [];
  room.round1Pairs = [];
  room.drafts = {};
  room.showState = createInitialShowState(rng);
  room.paused = false;
  room.pauseRemainingMs = null;
  room.pauseRevealRemainingMs = null;
  setPhase(room, { kind: "lobby" }, now);
  directLobbyScene(room);
}

function enterWritingPhase(room: RoomState, round: 1 | 2 | 3, ctx: EngineContext): void {
  const schedule = getTimerSchedule(room, ctx.config);
  const activePlayers = room.players.filter((p) => !p.kicked);
  const playerIds = activePlayers.map((p) => p.id);
  room.drafts = {};

  if (playerIds.length < ctx.config.players.minPlayers) {
    setPhase(
      room,
      {
        kind: "game_over",
        awards: computeGameAwards(room.players),
        highlights: topHighlights(room)
      },
      ctx.now
    );
    directGameOverScene(room);
    return;
  }

  if (round === 3 && room.settings.finalRoundMode === "ranked_finale") {
    const drawn = drawRankedFinalePrompt(room, ctx.packs, ctx.rng);
    const rankedFinale: RankedFinaleState = {
      promptId: parsePromptId(drawn.prompt.id),
      packId: drawn.packId,
      kind: drawn.prompt.kind,
      acronym: drawn.prompt.kind === "acronym" ? drawn.prompt.acronym : undefined,
      promptText: drawn.prompt.text,
      backupAnswers: drawn.prompt.backupAnswers,
      entries: {},
      displayOrder: [],
      ballots: {},
      audienceBallots: {}
    };
    setPhase(
      room,
      {
        kind: "ranked_finale_writing",
        rankedFinale,
        endsAt: ctx.now + schedule.writingFinalMs
      },
      ctx.now
    );
    directWritingScene(room, 3, ctx.rng);
    return;
  }

  const isThreeLine = round === 3;
  const pairings = isThreeLine
    ? buildThreeLinePairings(playerIds, ctx.rng)
    : buildStandardRoundPairings(
        playerIds,
        round,
        ctx.rng,
        round === 2 ? room.round1Pairs : undefined
      );

  if (round === 1) {
    room.round1Pairs = pairings.map(([a, b]) => [a, b]);
  }

  const matchups: HeadToHeadMatchup[] = [];

  if (isThreeLine) {
    const drawn = drawThreeLinePrompts(room, pairings.length, ctx.packs, ctx.rng);
    for (let i = 0; i < pairings.length; i += 1) {
      const [leftPlayerId, rightPlayerId] = pairings[i]!;
      const item = drawn[i]!;
      matchups.push({
        id: parseMatchupId(`r3_m${i + 1}_${Math.floor(ctx.rng() * 1e6)}`),
        round: 3,
        isThreeLine: true,
        promptId: parsePromptId(item.prompt.id),
        packId: item.packId,
        promptText: item.prompt.text,
        backupAnswers: [item.prompt.backupAnswers[0].join(" / "), item.prompt.backupAnswers[1].join(" / ")],
        threeLineBackupAnswers: item.prompt.backupAnswers,
        leftPlayerId,
        rightPlayerId,
        leftEntry: null,
        rightEntry: null,
        votes: {},
        audienceVotes: {},
        result: null
      });
    }
  } else {
    const drawn = drawStandardPrompts(room, pairings.length, ctx.packs, ctx.rng);
    for (let i = 0; i < pairings.length; i += 1) {
      const [leftPlayerId, rightPlayerId] = pairings[i]!;
      const item = drawn[i]!;
      matchups.push({
        id: parseMatchupId(`r${round}_m${i + 1}_${Math.floor(ctx.rng() * 1e6)}`),
        round,
        isThreeLine: false,
        promptId: parsePromptId(item.prompt.id),
        packId: item.packId,
        promptText: item.prompt.text,
        backupAnswers: item.prompt.backupAnswers,
        leftPlayerId,
        rightPlayerId,
        leftEntry: null,
        rightEntry: null,
        votes: {},
        audienceVotes: {},
        result: null
      });
    }
  }

  setPhase(
    room,
    {
      kind: "writing",
      round,
      isThreeLine,
      matchups,
      endsAt: ctx.now + (isThreeLine ? schedule.writingFinalMs : schedule.writingStandardMs)
    },
    ctx.now
  );
  directWritingScene(room, round, ctx.rng);
}

function getThreeLinePoolDivisor(room: RoomState, matchupsCount: number, isThreeLine: boolean): number {
  const activeCount = room.players.filter((p) => !p.kicked).length;
  if (!isThreeLine || activeCount === 0) return 1;
  const promptsPerPlayer = Math.round((matchupsCount * 2) / activeCount);
  return promptsPerPlayer >= 2 ? 2 : 1;
}

function finalizeMatchupAndScore(
  room: RoomState,
  matchup: HeadToHeadMatchup,
  matchupsCount: number,
  ctx: EngineContext
): Map<string, number> {
  const preScores = new Map<string, number>(room.players.map((p) => [p.id, p.score]));
  const poolDivisor = getThreeLinePoolDivisor(room, matchupsCount, matchup.isThreeLine);
  const result = evaluateMatchupResult(matchup, ctx.config.scoring, poolDivisor);
  matchup.result = result;

  const leftPlayer = room.players.find((p) => p.id === matchup.leftPlayerId);
  const rightPlayer = room.players.find((p) => p.id === matchup.rightPlayerId);

  if (leftPlayer) {
    leftPlayer.score += result.leftPoints;
    leftPlayer.roundDelta += result.leftPoints;
    if (result.leftPoints > leftPlayer.bestMatchupPoints) {
      leftPlayer.bestMatchupPoints = result.leftPoints;
    }
    if (result.sweepSide === "left") {
      leftPlayer.sweepCount += 1;
    }
  }
  if (rightPlayer) {
    rightPlayer.score += result.rightPoints;
    rightPlayer.roundDelta += result.rightPoints;
    if (result.rightPoints > rightPlayer.bestMatchupPoints) {
      rightPlayer.bestMatchupPoints = result.rightPoints;
    }
    if (result.sweepSide === "right") {
      rightPlayer.sweepCount += 1;
    }
  }

  if (!result.isJinx && !result.noContest) {
    const leftWon = result.leftPoints >= result.rightPoints && result.leftPoints > 0;
    const winnerEntry = leftWon ? matchup.leftEntry : matchup.rightEntry;
    const winnerPlayer = leftWon ? leftPlayer : rightPlayer;
    const winnerPoints = leftWon ? result.leftPoints : result.rightPoints;
    if (winnerEntry && !winnerEntry.timedOut && winnerPlayer && winnerPoints > 0) {
      room.highlights.push({
        id: matchup.id,
        promptText: matchup.promptText,
        quipText: winnerEntry.text,
        authorName: winnerPlayer.name,
        authorAvatar: winnerPlayer.avatar,
        points: winnerPoints,
        wasSweep: result.sweepSide === (leftWon ? "left" : "right")
      });
    }
  }

  return preScores;
}

function shouldSkipVoting(matchup: HeadToHeadMatchup): boolean {
  const leftValid = Boolean(
    matchup.leftEntry && !matchup.leftEntry.timedOut && matchup.leftEntry.text.trim().length > 0
  );
  const rightValid = Boolean(
    matchup.rightEntry && !matchup.rightEntry.timedOut && matchup.rightEntry.text.trim().length > 0
  );
  if (!leftValid || !rightValid) return true;
  return detectMatchupJinx(matchup);
}

function finalizeRankedFinaleAndScore(room: RoomState, rankedFinale: RankedFinaleState, ctx: EngineContext): void {
  const scored = evaluateRankedFinaleScores(rankedFinale, ctx.config.scoring);
  for (const [playerId, row] of Object.entries(scored)) {
    const entry = rankedFinale.entries[playerId];
    if (entry) {
      entry.goldCount = row.goldCount;
      entry.silverCount = row.silverCount;
      entry.bronzeCount = row.bronzeCount;
      entry.pointsEarned = row.points;
      entry.isWinner = row.isWinner;
    }
    const player = room.players.find((p) => p.id === playerId);
    if (player) {
      player.score += row.points;
      player.roundDelta += row.points;
      if (row.points > player.bestMatchupPoints) {
        player.bestMatchupPoints = row.points;
      }
      if (row.isWinner && entry && !entry.timedOut && row.points > 0) {
        room.highlights.push({
          id: `ll_${playerId}`,
          promptText: rankedFinale.promptText,
          quipText: entry.text,
          authorName: player.name,
          authorAvatar: player.avatar,
          points: row.points,
          wasSweep: false
        });
      }
    }
  }
}

function topHighlights(room: RoomState) {
  return [...room.highlights]
    .sort((a, b) => Number(b.wasSweep) - Number(a.wasSweep) || b.points - a.points)
    .slice(0, 3);
}

function isPlayerStalledOffline(player: PlayerRecord | undefined, now: number, config: GameConfig): boolean {
  if (!player) return true;
  if (player.isBot) return false;
  if (player.kicked) return true;
  if (player.connected) return false;
  if (player.disconnectedAt === null) return false;
  return now - player.disconnectedAt >= config.show.disconnectedWriteGraceMs;
}

function allActiveWritersFinished(room: RoomState, now: number, config: GameConfig): boolean {
  if (room.phase.kind === "writing") {
    const matchups = room.phase.matchups;
    const anyConnectedPlayer = room.players.some((p) => p.connected && !p.kicked);
    if (!anyConnectedPlayer) return false;
    return matchups.every((m) => {
      const leftDone =
        m.leftEntry !== null ||
        isPlayerStalledOffline(
          room.players.find((p) => p.id === m.leftPlayerId),
          now,
          config
        );
      const rightDone =
        m.rightEntry !== null ||
        isPlayerStalledOffline(
          room.players.find((p) => p.id === m.rightPlayerId),
          now,
          config
        );
      return leftDone && rightDone;
    });
  }
  if (room.phase.kind === "ranked_finale_writing") {
    const anyConnectedPlayer = room.players.some((p) => p.connected && !p.kicked);
    if (!anyConnectedPlayer) return false;
    const entries = room.phase.rankedFinale.entries;
    return room.players.every(
      (p) => Boolean(entries[p.id]) || isPlayerStalledOffline(p, now, config)
    );
  }
  return false;
}

function rescueDraftForMatchup(
  room: RoomState,
  matchup: HeadToHeadMatchup,
  playerId: PlayerId,
  ctx: EngineContext
): {
  playerId: PlayerId;
  text: string;
  parts?: [string, string, string];
  usedBackupAnswer: boolean;
  timedOut: boolean;
  submittedAt?: number;
} {
  const key = draftKey(playerId, matchup.id);
  const draft = room.drafts[key];
  if (draft) {
    if (matchup.isThreeLine && draft.parts && draft.parts.every((part) => part.trim().length > 0)) {
      const player = room.players.find((p) => p.id === playerId);
      if (player) player.buzzerSaveCount += 1;
      return {
        playerId,
        text: draft.parts.join(" / "),
        parts: [draft.parts[0], draft.parts[1], draft.parts[2]],
        usedBackupAnswer: false,
        timedOut: false,
        submittedAt: draft.updatedAt
      };
    }
    if (!matchup.isThreeLine && draft.text && draft.text.trim().length > 0) {
      const player = room.players.find((p) => p.id === playerId);
      if (player) player.buzzerSaveCount += 1;
      return {
        playerId,
        text: draft.text.trim(),
        usedBackupAnswer: false,
        timedOut: false,
        submittedAt: draft.updatedAt
      };
    }
  }
  return {
    playerId,
    text: "",
    usedBackupAnswer: false,
    timedOut: true
  };
}

export function advancePhase(room: RoomState, ctx: EngineContext): void {
  const schedule = getTimerSchedule(room, ctx.config);
  const phase = room.phase;

  switch (phase.kind) {
    case "lobby":
      startGame(room, ctx);
      return;

    case "round_intro":
      enterWritingPhase(room, phase.round, ctx);
      return;

    case "writing": {
      for (const matchup of phase.matchups) {
        if (!matchup.leftEntry) {
          matchup.leftEntry = rescueDraftForMatchup(room, matchup, matchup.leftPlayerId, ctx);
        }
        if (!matchup.rightEntry) {
          matchup.rightEntry = rescueDraftForMatchup(room, matchup, matchup.rightPlayerId, ctx);
        }
      }
      room.drafts = {};
      setPhase(
        room,
        {
          kind: "matchup_reveal",
          round: phase.round,
          isThreeLine: phase.isThreeLine,
          matchups: phase.matchups,
          activeIndex: 0,
          endsAt: ctx.now + schedule.matchupRevealMs
        },
        ctx.now
      );
      directMatchupRevealScene(room);
      return;
    }

    case "matchup_reveal": {
      const current = phase.matchups[phase.activeIndex];
      if (!current) {
        setPhase(
          room,
          {
            kind: "game_over",
            awards: computeGameAwards(room.players),
            highlights: topHighlights(room)
          },
          ctx.now
        );
        directGameOverScene(room);
        return;
      }
      if (shouldSkipVoting(current)) {
        const preScores = finalizeMatchupAndScore(room, current, phase.matchups.length, ctx);
        const isSpecial = Boolean(
          current.result?.sweepSide || didOverallLeadChange(preScores, room.players)
        );
        const duration = current.result?.isJinx
          ? schedule.jinxResultMs
          : isSpecial
            ? schedule.specialResultMs
            : schedule.matchupResultMs;
        setPhase(
          room,
          {
            kind: "matchup_result",
            round: phase.round,
            isThreeLine: phase.isThreeLine,
            matchups: phase.matchups,
            activeIndex: phase.activeIndex,
            endsAt: ctx.now + duration
          },
          ctx.now,
          ctx.now + schedule.resultRevealDelayMs
        );
        directMatchupResultScene(room, current, ctx.config, ctx.rng, preScores);
      } else {
        setPhase(
          room,
          {
            kind: "voting",
            round: phase.round,
            isThreeLine: phase.isThreeLine,
            matchups: phase.matchups,
            activeIndex: phase.activeIndex,
            endsAt: ctx.now + schedule.votingStandardMs
          },
          ctx.now
        );
        directVotingScene(room);
      }
      return;
    }

    case "voting": {
      const current = phase.matchups[phase.activeIndex];
      const preScores = current
        ? finalizeMatchupAndScore(room, current, phase.matchups.length, ctx)
        : new Map<string, number>();
      const isSpecial = Boolean(
        current?.result?.sweepSide || didOverallLeadChange(preScores, room.players)
      );
      const duration = isSpecial ? schedule.specialResultMs : schedule.matchupResultMs;
      setPhase(
        room,
        {
          kind: "matchup_result",
          round: phase.round,
          isThreeLine: phase.isThreeLine,
          matchups: phase.matchups,
          activeIndex: phase.activeIndex,
          endsAt: ctx.now + duration
        },
        ctx.now,
        ctx.now + schedule.resultRevealDelayMs
      );
      if (current) {
        directMatchupResultScene(room, current, ctx.config, ctx.rng, preScores);
      }
      return;
    }

    case "matchup_result": {
      const nextIdx = phase.activeIndex + 1;
      if (nextIdx < phase.matchups.length) {
        setPhase(
          room,
          {
            kind: "matchup_reveal",
            round: phase.round,
            isThreeLine: phase.isThreeLine,
            matchups: phase.matchups,
            activeIndex: nextIdx,
            endsAt: ctx.now + schedule.matchupRevealMs
          },
          ctx.now
        );
        directMatchupRevealScene(room);
      } else if (phase.round === 1 || phase.round === 2) {
        setPhase(
          room,
          {
            kind: "scoreboard",
            completedRound: phase.round,
            endsAt: ctx.now + schedule.scoreboardMs
          },
          ctx.now
        );
        directScoreboardScene(room, phase.round, ctx.rng);
      } else {
        setPhase(
          room,
          {
            kind: "game_over",
            awards: computeGameAwards(room.players),
            highlights: topHighlights(room)
          },
          ctx.now
        );
        directGameOverScene(room);
      }
      return;
    }

    case "scoreboard": {
      for (const player of room.players) {
        player.roundDelta = 0;
      }
      const nextRound: RoundNumber = phase.completedRound === 1 ? 2 : 3;
      setPhase(room, makeRoundIntroPhase(room, nextRound, ctx), ctx.now);
      directRoundIntroScene(room, nextRound, ctx.rng);
      return;
    }

    case "ranked_finale_writing": {
      const rankedFinale = phase.rankedFinale;
      const activePlayers = room.players.filter((p) => !p.kicked);
      for (const player of activePlayers) {
        if (!rankedFinale.entries[player.id]) {
          const saved = room.drafts[draftKey(player.id, "ranked_finale")];
          if (saved?.text && saved.text.trim().length > 0) {
            player.buzzerSaveCount += 1;
            rankedFinale.entries[player.id] = {
              playerId: player.id,
              text: saved.text.trim(),
              usedBackupAnswer: false,
              timedOut: false,
              goldCount: 0,
              silverCount: 0,
              bronzeCount: 0,
              pointsEarned: 0,
              isWinner: false
            };
          } else {
            rankedFinale.entries[player.id] = {
              playerId: player.id,
              text: "",
              usedBackupAnswer: false,
              timedOut: true,
              goldCount: 0,
              silverCount: 0,
              bronzeCount: 0,
              pointsEarned: 0,
              isWinner: false
            };
          }
        }
      }
      room.drafts = {};
      const validIds = activePlayers
        .map((p) => p.id)
        .filter((id) => {
          const entry = rankedFinale.entries[id];
          return Boolean(entry && !entry.timedOut && entry.text.trim().length > 0);
        });
      rankedFinale.displayOrder = shuffleArray(validIds, ctx.rng);

      if (rankedFinale.displayOrder.length < 2) {
        const preScores = new Map<string, number>(room.players.map((p) => [p.id, p.score]));
        finalizeRankedFinaleAndScore(room, rankedFinale, ctx);
        const leadChanged = didOverallLeadChange(preScores, room.players);
        setPhase(
          room,
          {
            kind: "ranked_finale_result",
            rankedFinale,
            endsAt: ctx.now + schedule.rankedFinaleResultMs
          },
          ctx.now,
          ctx.now + schedule.resultRevealDelayMs
        );
        directRankedFinaleResultScene(room, rankedFinale, leadChanged);
      } else {
        setPhase(
          room,
          {
            kind: "ranked_finale_voting",
            rankedFinale,
            endsAt: ctx.now + schedule.votingFinalMs
          },
          ctx.now
        );
        directVotingScene(room);
      }
      return;
    }

    case "ranked_finale_voting": {
      const preScores = new Map<string, number>(room.players.map((p) => [p.id, p.score]));
      finalizeRankedFinaleAndScore(room, phase.rankedFinale, ctx);
      const leadChanged = didOverallLeadChange(preScores, room.players);
      setPhase(
        room,
        {
          kind: "ranked_finale_result",
          rankedFinale: phase.rankedFinale,
          endsAt: ctx.now + schedule.rankedFinaleResultMs
        },
        ctx.now,
        ctx.now + schedule.resultRevealDelayMs
      );
      directRankedFinaleResultScene(room, phase.rankedFinale, leadChanged);
      return;
    }

    case "ranked_finale_result": {
      setPhase(
        room,
        {
          kind: "game_over",
          awards: computeGameAwards(room.players),
          highlights: topHighlights(room)
        },
        ctx.now
      );
      directGameOverScene(room);
      return;
    }

    case "game_over":
      return;

    default: {
      const _exhaustive: never = phase;
      return _exhaustive;
    }
  }
}

export function skipBit(room: RoomState, occurrenceId: string, ctx: EngineContext): boolean {
  if (room.phaseOccurrenceId !== occurrenceId) return false;
  if (!SKIPPABLE_BIT_PHASES.has(room.phase.kind)) return false;
  advancePhase(room, ctx);
  return true;
}

function recordWritingTimingStats(
  room: RoomState,
  player: PlayerRecord | undefined,
  usedBackup: boolean,
  endsAt: number,
  ctx: EngineContext
): void {
  if (!player || player.isBot || usedBackup) return;
  if (ctx.now - room.phaseStartedAt <= ctx.config.show.speedDemonThresholdMs) {
    player.speedDemonCount += 1;
  }
  if (!room.paused && endsAt - ctx.now <= ctx.config.show.buzzerSaveThresholdMs) {
    player.buzzerSaveCount += 1;
  }
}

export function submitQuip(
  room: RoomState,
  params: {
    playerId: PlayerId;
    matchupId: MatchupId;
    text: string;
    usedBackupAnswer?: boolean;
  },
  ctx: EngineContext
): void {
  if (room.phase.kind !== "writing" || room.phase.isThreeLine) {
    throw new EngineError("WRONG_PHASE", "Not currently accepting standard quips.");
  }
  if (!room.paused && ctx.now > room.phase.endsAt) {
    throw new EngineError("DEADLINE_PASSED", "Time is up for writing.");
  }

  const matchup = room.phase.matchups.find((m) => m.id === params.matchupId);
  if (!matchup) {
    throw new EngineError("UNKNOWN_MATCHUP", "Matchup not found.");
  }

  const isLeft = matchup.leftPlayerId === params.playerId;
  const isRight = matchup.rightPlayerId === params.playerId;
  if (!isLeft && !isRight) {
    throw new EngineError("NOT_IN_MATCHUP", "You are not assigned to this prompt.");
  }

  const existing = isLeft ? matchup.leftEntry : matchup.rightEntry;
  if (existing) return;

  const usedBackup = Boolean(params.usedBackupAnswer);
  const rawText = usedBackup
    ? matchup.backupAnswers[isLeft ? 0 : 1]
    : params.text.trim().replace(/\s+/g, " ").slice(0, ctx.config.players.maxAnswerLength);

  if (rawText.length === 0) {
    throw new EngineError("EMPTY_ANSWER", "Write an answer or tap Backup Answer.");
  }

  const entry = {
    playerId: params.playerId,
    text: rawText,
    usedBackupAnswer: usedBackup,
    timedOut: false,
    submittedAt: ctx.now
  };

  if (isLeft) matchup.leftEntry = entry;
  else matchup.rightEntry = entry;

  delete room.drafts[draftKey(params.playerId, params.matchupId)];

  const player = room.players.find((p) => p.id === params.playerId);
  if (usedBackup && player) {
    player.backupAnswerCount += 1;
  }
  recordWritingTimingStats(room, player, usedBackup, room.phase.endsAt, ctx);

  room.updatedAt = ctx.now;

  if (allActiveWritersFinished(room, ctx.now, ctx.config)) {
    advancePhase(room, ctx);
  }
}

export function submitThreeLine(
  room: RoomState,
  params: {
    playerId: PlayerId;
    matchupId: MatchupId;
    parts: [string, string, string];
    usedBackupAnswer?: boolean;
  },
  ctx: EngineContext
): void {
  if (room.phase.kind !== "writing" || !room.phase.isThreeLine) {
    throw new EngineError("WRONG_PHASE", "Not currently accepting three-line answers.");
  }
  if (!room.paused && ctx.now > room.phase.endsAt) {
    throw new EngineError("DEADLINE_PASSED", "Time is up for writing.");
  }

  const matchup = room.phase.matchups.find((m) => m.id === params.matchupId);
  if (!matchup) {
    throw new EngineError("UNKNOWN_MATCHUP", "Matchup not found.");
  }

  const isLeft = matchup.leftPlayerId === params.playerId;
  const isRight = matchup.rightPlayerId === params.playerId;
  if (!isLeft && !isRight) {
    throw new EngineError("NOT_IN_MATCHUP", "You are not assigned to this prompt.");
  }

  const existing = isLeft ? matchup.leftEntry : matchup.rightEntry;
  if (existing) return;

  const usedBackup = Boolean(params.usedBackupAnswer);
  const maxPart = ctx.config.players.maxThreeLinePartLength;
  const cleanedParts: [string, string, string] =
    usedBackup && matchup.threeLineBackupAnswers
      ? [...matchup.threeLineBackupAnswers[isLeft ? 0 : 1]]
      : [
          params.parts[0].trim().replace(/\s+/g, " ").slice(0, maxPart),
          params.parts[1].trim().replace(/\s+/g, " ").slice(0, maxPart),
          params.parts[2].trim().replace(/\s+/g, " ").slice(0, maxPart)
        ];

  if (cleanedParts.some((part) => part.length === 0)) {
    throw new EngineError("EMPTY_ANSWER", "Fill in all three lines or tap Backup Answer.");
  }

  const entry = {
    playerId: params.playerId,
    text: cleanedParts.join(" / "),
    parts: cleanedParts,
    usedBackupAnswer: usedBackup,
    timedOut: false,
    submittedAt: ctx.now
  };

  if (isLeft) matchup.leftEntry = entry;
  else matchup.rightEntry = entry;

  delete room.drafts[draftKey(params.playerId, params.matchupId)];

  const player = room.players.find((p) => p.id === params.playerId);
  if (usedBackup && player) {
    player.backupAnswerCount += 1;
  }
  recordWritingTimingStats(room, player, usedBackup, room.phase.endsAt, ctx);

  room.updatedAt = ctx.now;

  if (allActiveWritersFinished(room, ctx.now, ctx.config)) {
    advancePhase(room, ctx);
  }
}

export function submitRankedFinale(
  room: RoomState,
  params: {
    playerId: PlayerId;
    text: string;
    usedBackupAnswer?: boolean;
  },
  ctx: EngineContext
): void {
  if (room.phase.kind !== "ranked_finale_writing") {
    throw new EngineError("WRONG_PHASE", "Not currently accepting Ranked Finale answers.");
  }
  if (!room.paused && ctx.now > room.phase.endsAt) {
    throw new EngineError("DEADLINE_PASSED", "Time is up for writing.");
  }
  const playerIdx = room.players.findIndex((p) => p.id === params.playerId && !p.kicked);
  if (playerIdx === -1) {
    throw new EngineError("NOT_A_PLAYER", "Only active players submit answers.");
  }
  const rankedFinale = room.phase.rankedFinale;
  if (rankedFinale.entries[params.playerId]) return;

  const usedBackup = Boolean(params.usedBackupAnswer);
  const cleaned = usedBackup
    ? rankedFinale.backupAnswers[playerIdx % 2]!
    : params.text.trim().replace(/\s+/g, " ").slice(0, ctx.config.players.maxAnswerLength);

  if (cleaned.length === 0) {
    throw new EngineError("EMPTY_ANSWER", "Write an answer or tap Backup Answer.");
  }

  const entry: RankedFinaleEntry = {
    playerId: params.playerId,
    text: cleaned,
    usedBackupAnswer: usedBackup,
    timedOut: false,
    goldCount: 0,
    silverCount: 0,
    bronzeCount: 0,
    pointsEarned: 0,
    isWinner: false
  };
  rankedFinale.entries[params.playerId] = entry;
  delete room.drafts[draftKey(params.playerId, "ranked_finale")];

  const player = room.players[playerIdx]!;
  if (usedBackup) {
    player.backupAnswerCount += 1;
  }
  recordWritingTimingStats(room, player, usedBackup, room.phase.endsAt, ctx);

  room.updatedAt = ctx.now;

  if (allActiveWritersFinished(room, ctx.now, ctx.config)) {
    advancePhase(room, ctx);
  }
}

function maybeFinishOrClampVoting(
  room: RoomState,
  allPlayersVoted: boolean,
  hasPendingAudience: boolean,
  ctx: EngineContext
): boolean {
  if (!allPlayersVoted) return false;
  if (hasPendingAudience) {
    const graceMs = ctx.config.show.audienceVoteGraceMs;
    if (room.paused) {
      if (room.pauseRemainingMs !== null && room.pauseRemainingMs > graceMs) {
        room.pauseRemainingMs = graceMs;
        return true;
      }
      return false;
    }
    const graceEndsAt = ctx.now + graceMs;
    if (room.phase.kind === "voting" || room.phase.kind === "ranked_finale_voting") {
      if (room.phase.endsAt > graceEndsAt) {
        room.phase.endsAt = graceEndsAt;
        return true;
      }
    }
    return false;
  }
  advancePhase(room, ctx);
  return true;
}

function evaluateVotingProgress(room: RoomState, ctx: EngineContext): boolean {
  if (room.phase.kind === "voting") {
    const matchup = room.phase.matchups[room.phase.activeIndex];
    if (!matchup) return false;
    const eligiblePlayers = room.players.filter(
      (p) => p.connected && !p.kicked && p.id !== matchup.leftPlayerId && p.id !== matchup.rightPlayerId
    );
    const allPlayersVoted =
      eligiblePlayers.length > 0 && eligiblePlayers.every((p) => Boolean(matchup.votes[p.id]));
    const connectedAudience = room.settings.audienceVoting
      ? room.audience.filter((a) => a.connected)
      : [];
    const hasPendingAudience = connectedAudience.some((a) => !matchup.audienceVotes[a.id]);
    return maybeFinishOrClampVoting(room, allPlayersVoted, hasPendingAudience, ctx);
  }
  if (room.phase.kind === "ranked_finale_voting") {
    const rankedFinale = room.phase.rankedFinale;
    const eligibleVoters = room.players.filter((p) => {
      if (!p.connected || p.kicked) return false;
      const otherEntries = rankedFinale.displayOrder.filter((id) => id !== p.id);
      return otherEntries.length > 0;
    });
    const allPlayersVoted =
      eligibleVoters.length > 0 && eligibleVoters.every((p) => Boolean(rankedFinale.ballots[p.id]));
    const connectedAudience = room.settings.audienceVoting
      ? room.audience.filter((a) => a.connected)
      : [];
    const hasPendingAudience = connectedAudience.some((a) => !rankedFinale.audienceBallots[a.id]);
    return maybeFinishOrClampVoting(room, allPlayersVoted, hasPendingAudience, ctx);
  }
  return false;
}

export function reconcileRoomProgress(room: RoomState, ctx: EngineContext): boolean {
  if (room.paused) return false;
  if (room.phase.kind === "voting" || room.phase.kind === "ranked_finale_voting") {
    return evaluateVotingProgress(room, ctx);
  }
  if (
    (room.phase.kind === "writing" || room.phase.kind === "ranked_finale_writing") &&
    allActiveWritersFinished(room, ctx.now, ctx.config)
  ) {
    advancePhase(room, ctx);
    return true;
  }
  return false;
}

export function castMatchupVote(
  room: RoomState,
  params: {
    voterId: PlayerId;
    isAudience: boolean;
    matchupId: MatchupId;
    side: MatchupSide;
  },
  ctx: EngineContext
): void {
  if (room.phase.kind !== "voting") {
    throw new EngineError("WRONG_PHASE", "Voting is not open right now.");
  }
  if (!room.paused && ctx.now > room.phase.endsAt) {
    throw new EngineError("DEADLINE_PASSED", "Voting has already closed.");
  }
  const matchup = room.phase.matchups[room.phase.activeIndex];
  if (!matchup || matchup.id !== params.matchupId) {
    throw new EngineError("WRONG_MATCHUP", "That matchup is no longer open for voting.");
  }

  if (params.isAudience) {
    if (!room.settings.audienceVoting) {
      throw new EngineError("AUDIENCE_VOTING_OFF", "Audience voting is disabled.");
    }
    matchup.audienceVotes[params.voterId] = params.side;
    room.updatedAt = ctx.now;
  } else {
    if (matchup.leftPlayerId === params.voterId || matchup.rightPlayerId === params.voterId) {
      throw new EngineError("CANNOT_SELF_VOTE", "You cannot vote on your own matchup.");
    }
    matchup.votes[params.voterId] = params.side;
    room.updatedAt = ctx.now;
  }

  evaluateVotingProgress(room, ctx);
}

export function castRankedFinaleVotes(
  room: RoomState,
  params: {
    voterId: PlayerId;
    isAudience: boolean;
    picks: { gold: PlayerId; silver?: PlayerId; bronze?: PlayerId };
  },
  ctx: EngineContext
): void {
  if (room.phase.kind !== "ranked_finale_voting") {
    throw new EngineError("WRONG_PHASE", "Final round voting is not open.");
  }
  if (!room.paused && ctx.now > room.phase.endsAt) {
    throw new EngineError("DEADLINE_PASSED", "Voting has already closed.");
  }
  const rankedFinale = room.phase.rankedFinale;
  const validSet = new Set(rankedFinale.displayOrder);
  const chosen = [params.picks.gold, params.picks.silver, params.picks.bronze].filter(
    (id): id is PlayerId => Boolean(id)
  );

  if (chosen.length === 0) {
    throw new EngineError("EMPTY_BALLOT", "Pick at least your Gold favorite.");
  }
  if (new Set(chosen).size !== chosen.length) {
    throw new EngineError("DUPLICATE_MEDAL", "Award each medal to a different quip.");
  }
  for (const target of chosen) {
    if (!validSet.has(target)) {
      throw new EngineError("INVALID_TARGET", "Selected answer is not valid.");
    }
    if (!params.isAudience && target === params.voterId) {
      throw new EngineError("CANNOT_SELF_VOTE", "You cannot vote for your own quip.");
    }
  }

  if (params.isAudience) {
    if (!room.settings.audienceVoting) {
      throw new EngineError("AUDIENCE_VOTING_OFF", "Audience voting is disabled.");
    }
    rankedFinale.audienceBallots[params.voterId] = params.picks;
    room.updatedAt = ctx.now;
  } else {
    rankedFinale.ballots[params.voterId] = params.picks;
    room.updatedAt = ctx.now;
  }

  evaluateVotingProgress(room, ctx);
}

export function togglePause(room: RoomState, now: number): void {
  if (room.phase.kind === "lobby" || room.phase.kind === "game_over") return;
  if (!room.paused) {
    room.paused = true;
    room.pauseRemainingMs = Math.max(0, room.phase.endsAt - now);
    room.pauseRevealRemainingMs =
      room.phaseRevealAt !== null ? Math.max(0, room.phaseRevealAt - now) : null;
  } else {
    room.paused = false;
    const remaining = room.pauseRemainingMs ?? 5000;
    room.phase.endsAt = now + remaining;
    room.pauseRemainingMs = null;
    if (room.pauseRevealRemainingMs !== null) {
      room.phaseRevealAt =
        room.pauseRevealRemainingMs > 0 ? now + room.pauseRevealRemainingMs : null;
      room.pauseRevealRemainingMs = null;
    }
  }
  room.updatedAt = now;
}

export function extendTimer(room: RoomState, extraMs: number, now: number): void {
  if (room.phase.kind === "lobby" || room.phase.kind === "game_over") return;
  if (room.paused) {
    room.pauseRemainingMs = (room.pauseRemainingMs ?? 0) + extraMs;
  } else {
    room.phase.endsAt += extraMs;
  }
  room.updatedAt = now;
}

export function tickRoom(room: RoomState, ctx: EngineContext): boolean {
  pruneOfflineAudience(room, ctx.now);
  if (room.paused) return false;
  if (room.phase.kind === "lobby" || room.phase.kind === "game_over") return false;
  if (ctx.now >= room.phase.endsAt) {
    advancePhase(room, ctx);
    return true;
  }
  return reconcileRoomProgress(room, ctx);
}

function buildHostMatchupPublic(
  room: RoomState,
  matchup: HeadToHeadMatchup,
  revealAuthors: boolean,
  packs: readonly PromptPack[],
  ranks: ReadonlyMap<PlayerId, number>
): HostMatchupPublic {
  const leftPlayer = room.players.find((p) => p.id === matchup.leftPlayerId) ?? null;
  const rightPlayer = room.players.find((p) => p.id === matchup.rightPlayerId) ?? null;
  const totalEligibleVoters = room.players.filter(
    (p) => p.connected && !p.kicked && p.id !== matchup.leftPlayerId && p.id !== matchup.rightPlayerId
  ).length;

  return {
    id: matchup.id,
    promptText: matchup.promptText,
    packName: getPackName(packs, matchup.packId),
    isThreeLine: matchup.isThreeLine,
    leftText: matchup.leftEntry?.timedOut ? null : (matchup.leftEntry?.text ?? null),
    leftParts: matchup.leftEntry?.timedOut ? undefined : matchup.leftEntry?.parts,
    rightText: matchup.rightEntry?.timedOut ? null : (matchup.rightEntry?.text ?? null),
    rightParts: matchup.rightEntry?.timedOut ? undefined : matchup.rightEntry?.parts,
    leftUsedBackup: Boolean(matchup.leftEntry?.usedBackupAnswer),
    rightUsedBackup: Boolean(matchup.rightEntry?.usedBackupAnswer),
    leftTimedOut: Boolean(matchup.leftEntry?.timedOut),
    rightTimedOut: Boolean(matchup.rightEntry?.timedOut),
    revealedAuthors: revealAuthors,
    leftAuthor: revealAuthors && leftPlayer ? toPublicPlayer(leftPlayer, ranks.get(leftPlayer.id)) : null,
    rightAuthor: revealAuthors && rightPlayer ? toPublicPlayer(rightPlayer, ranks.get(rightPlayer.id)) : null,
    totalEligibleVoters,
    votesCast: Object.keys(matchup.votes).length,
    audienceVotesCast: Object.keys(matchup.audienceVotes).length,
    result: revealAuthors ? matchup.result : null
  };
}

export function buildHostSnapshot(
  room: RoomState,
  params: {
    packs: readonly PromptPack[];
    network: NetworkJoinInfo;
    now: number;
    pendingReclaims?: readonly PendingReclaimRequest[];
    isWatchOnly?: boolean;
  }
): HostStateSnapshot {
  const packSummaries: PackSummary[] = params.packs.map((pack) => ({
    id: pack.id,
    name: pack.name,
    subtitle: pack.subtitle,
    author: pack.author,
    standardCount: pack.standard.length,
    rankedFinaleCount: pack.rankedFinale.length,
    threeLineCount: pack.threeLine.length
  }));

  const ranks = computePlayerRanks(room.players);
  const phase = room.phase;
  let phaseView: HostPhaseView;

  switch (phase.kind) {
    case "lobby":
      phaseView = { kind: "lobby" };
      break;
    case "round_intro":
      phaseView = {
        kind: "round_intro",
        round: phase.round,
        label: phase.label,
        multiplierLabel: phase.multiplierLabel,
        subtitle: phase.subtitle,
        endsAt: phase.endsAt
      };
      break;
    case "writing":
      phaseView = {
        kind: "writing",
        round: phase.round,
        isThreeLine: phase.isThreeLine,
        endsAt: phase.endsAt,
        progress: room.players
          .filter((p) => !p.kicked)
          .map((p) => {
            const assigned = phase.matchups.filter(
              (m) => m.leftPlayerId === p.id || m.rightPlayerId === p.id
            );
            const done = assigned.filter((m) =>
              m.leftPlayerId === p.id ? m.leftEntry !== null : m.rightEntry !== null
            ).length;
            return {
              playerId: p.id,
              doneCount: done,
              totalCount: assigned.length
            };
          })
      };
      break;
    case "matchup_reveal":
      phaseView = {
        kind: "matchup_reveal",
        round: phase.round,
        matchupIndex: phase.activeIndex,
        matchupTotal: phase.matchups.length,
        matchup: buildHostMatchupPublic(room, phase.matchups[phase.activeIndex]!, false, params.packs, ranks),
        endsAt: phase.endsAt
      };
      break;
    case "voting":
      phaseView = {
        kind: "voting",
        round: phase.round,
        matchupIndex: phase.activeIndex,
        matchupTotal: phase.matchups.length,
        matchup: buildHostMatchupPublic(room, phase.matchups[phase.activeIndex]!, false, params.packs, ranks),
        endsAt: phase.endsAt
      };
      break;
    case "matchup_result":
      phaseView = {
        kind: "matchup_result",
        round: phase.round,
        matchupIndex: phase.activeIndex,
        matchupTotal: phase.matchups.length,
        matchup: buildHostMatchupPublic(room, phase.matchups[phase.activeIndex]!, true, params.packs, ranks),
        endsAt: phase.endsAt
      };
      break;
    case "scoreboard":
      phaseView = {
        kind: "scoreboard",
        completedRound: phase.completedRound,
        endsAt: phase.endsAt
      };
      break;
    case "ranked_finale_writing":
      phaseView = {
        kind: "ranked_finale_writing",
        kindTag: phase.rankedFinale.kind,
        acronym: phase.rankedFinale.acronym,
        promptText: phase.rankedFinale.promptText,
        packName: getPackName(params.packs, phase.rankedFinale.packId),
        endsAt: phase.endsAt,
        submittedPlayerIds: Object.keys(phase.rankedFinale.entries) as PlayerId[]
      };
      break;
    case "ranked_finale_voting":
      phaseView = {
        kind: "ranked_finale_voting",
        kindTag: phase.rankedFinale.kind,
        acronym: phase.rankedFinale.acronym,
        promptText: phase.rankedFinale.promptText,
        packName: getPackName(params.packs, phase.rankedFinale.packId),
        endsAt: phase.endsAt,
        entries: phase.rankedFinale.displayOrder.map((playerId) => ({
          entryKey: playerId,
          text: phase.rankedFinale.entries[playerId]!.text
        })),
        votedCount: Object.keys(phase.rankedFinale.ballots).length,
        totalEligibleVoters: room.players.filter((p) => p.connected && !p.kicked).length
      };
      break;
    case "ranked_finale_result": {
      const sortedEntries = room.players
        .filter((p) => Boolean(phase.rankedFinale.entries[p.id]))
        .map((player) => {
          const entry = phase.rankedFinale.entries[player.id];
          return {
            player: toPublicPlayer(player, ranks.get(player.id)),
            text: entry?.text ?? "",
            usedBackupAnswer: Boolean(entry?.usedBackupAnswer),
            timedOut: Boolean(entry?.timedOut ?? true),
            goldCount: entry?.goldCount ?? 0,
            silverCount: entry?.silverCount ?? 0,
            bronzeCount: entry?.bronzeCount ?? 0,
            pointsEarned: entry?.pointsEarned ?? 0,
            isWinner: Boolean(entry?.isWinner)
          };
        })
        .sort((a, b) => Number(b.isWinner) - Number(a.isWinner) || b.pointsEarned - a.pointsEarned);

      phaseView = {
        kind: "ranked_finale_result",
        kindTag: phase.rankedFinale.kind,
        acronym: phase.rankedFinale.acronym,
        promptText: phase.rankedFinale.promptText,
        packName: getPackName(params.packs, phase.rankedFinale.packId),
        endsAt: phase.endsAt,
        entries: sortedEntries
      };
      break;
    }
    case "game_over":
      phaseView = {
        kind: "game_over",
        awards: phase.awards,
        highlights: phase.highlights
      };
      break;
    default: {
      const _exhaustive: never = phase;
      phaseView = _exhaustive;
    }
  }

  const effectiveRevealAt = room.paused
    ? room.pauseRevealRemainingMs !== null && room.pauseRevealRemainingMs > 0
      ? params.now + room.pauseRevealRemainingMs
      : null
    : room.phaseRevealAt;

  return {
    serverNow: params.now,
    roomCode: room.code,
    hostToken: params.isWatchOnly ? "" : room.hostToken,
    isWatchOnly: Boolean(params.isWatchOnly),
    occurrenceId: room.phaseOccurrenceId,
    phaseStartedAt: room.phaseStartedAt,
    revealAt: effectiveRevealAt,
    episodeMood: room.showState.episodeMood,
    hostRemark: room.showState.currentRemark,
    crewGag: room.showState.currentCrewGag,
    pendingReclaims: params.isWatchOnly ? [] : [...(params.pendingReclaims ?? [])],
    settings: room.settings,
    packs: packSummaries,
    players: room.players.map((p) => toPublicPlayer(p, ranks.get(p.id))),
    audienceCount: room.audience.filter((a) => a.connected).length,
    musicLevel: room.musicLevel,
    paused: room.paused,
    pauseRemainingMs: room.pauseRemainingMs,
    network: params.network,
    phase: phaseView
  };
}

export function buildPlayerSnapshot(
  room: RoomState,
  params: {
    participantId: PlayerId;
    now: number;
    config: GameConfig;
  }
): PlayerStateSnapshot | null {
  const player = room.players.find((p) => p.id === params.participantId);
  const audience = player ? null : room.audience.find((a) => a.id === params.participantId);

  if (!player && !audience) return null;

  const isAudience = Boolean(audience);
  const ranks = computePlayerRanks(room.players);
  const sortedPlayers = [...room.players].sort((a, b) => b.score - a.score);
  const rank = player ? (ranks.get(player.id) ?? 1) : 0;
  const topScore = sortedPlayers[0]?.score ?? 0;
  const topWinners = sortedPlayers.filter((p) => p.score === topScore);
  const winnerName =
    topWinners.length > 1
      ? topWinners.map((w) => w.name).join(" & ")
      : (sortedPlayers[0]?.name ?? "Nobody");

  const effectiveRevealAt = room.paused
    ? room.pauseRevealRemainingMs !== null && room.pauseRevealRemainingMs > 0
      ? params.now + room.pauseRevealRemainingMs
      : null
    : room.phaseRevealAt;

  const phase = room.phase;
  let phaseView: PlayerPhaseView;

  switch (phase.kind) {
    case "lobby":
      phaseView = {
        kind: "lobby",
        canStart: room.players.length >= params.config.players.minPlayers,
        minPlayers: params.config.players.minPlayers,
        playerCount: room.players.length,
        takenAvatars: room.players.map((p) => p.avatar)
      };
      break;
    case "round_intro":
      phaseView = {
        kind: "round_intro",
        round: phase.round,
        label: phase.label,
        subtitle: phase.subtitle
      };
      break;
    case "writing": {
      if (isAudience || !player) {
        phaseView = {
          kind: "matchup_watch",
          role: "reveal_wait",
          promptText: `Round ${phase.round}`,
          headline: "Players are writing quips",
          subline: "Hang tight! You will vote once the showdowns begin."
        };
      } else {
        const assigned = phase.matchups.filter(
          (m) => m.leftPlayerId === player.id || m.rightPlayerId === player.id
        );
        const pendingTasks: PlayerPromptTask[] = [];
        let completedCount = 0;

        for (const m of assigned) {
          const isLeft = m.leftPlayerId === player.id;
          const entry = isLeft ? m.leftEntry : m.rightEntry;
          if (entry) {
            completedCount += 1;
          } else {
            const saved = room.drafts[draftKey(player.id, m.id)];
            pendingTasks.push({
              matchupId: m.id,
              promptText: m.promptText,
              isThreeLine: m.isThreeLine,
              backupAnswerPreview: m.backupAnswers[isLeft ? 0 : 1],
              threeLineBackupPreview: m.threeLineBackupAnswers?.[isLeft ? 0 : 1],
              savedDraft: saved?.text,
              savedParts: saved?.parts
            });
          }
        }

        phaseView = {
          kind: "writing",
          round: phase.round,
          isThreeLine: phase.isThreeLine,
          endsAt: phase.endsAt,
          pendingTasks,
          completedCount,
          totalCount: assigned.length
        };
      }
      break;
    }
    case "matchup_reveal": {
      const m = phase.matchups[phase.activeIndex]!;
      const isAuthor =
        !isAudience && (m.leftPlayerId === params.participantId || m.rightPlayerId === params.participantId);
      phaseView = {
        kind: "matchup_watch",
        role: isAuthor ? "author" : "reveal_wait",
        promptText: m.promptText,
        headline: isAuthor ? "Your quip is up!" : "Eyes on the TV",
        subline: isAuthor ? "Keep a poker face. Voting opens in a second." : "Get ready to vote."
      };
      break;
    }
    case "voting": {
      const m = phase.matchups[phase.activeIndex]!;
      const isAuthor =
        !isAudience && (m.leftPlayerId === params.participantId || m.rightPlayerId === params.participantId);
      if (isAuthor) {
        phaseView = {
          kind: "matchup_watch",
          role: "author",
          promptText: m.promptText,
          headline: "You're on the hot seat!",
          subline: "Everyone else is voting on your matchup right now."
        };
      } else if (isAudience && !room.settings.audienceVoting) {
        phaseView = {
          kind: "matchup_watch",
          role: "reveal_wait",
          promptText: m.promptText,
          headline: "Audience voting is off",
          subline: "Send reactions while the room votes!"
        };
      } else {
        const votedSide = isAudience
          ? (m.audienceVotes[params.participantId] ?? null)
          : (m.votes[params.participantId] ?? null);
        phaseView = {
          kind: "voting",
          matchupId: m.id,
          promptText: m.promptText,
          isThreeLine: m.isThreeLine,
          leftText: m.leftEntry?.text ?? "",
          leftParts: m.leftEntry?.parts,
          rightText: m.rightEntry?.text ?? "",
          rightParts: m.rightEntry?.parts,
          endsAt: phase.endsAt,
          votedSide
        };
      }
      break;
    }
    case "matchup_result": {
      const m = phase.matchups[phase.activeIndex]!;
      const didVote = isAudience
        ? Boolean(m.audienceVotes[params.participantId])
        : Boolean(m.votes[params.participantId]);
      const postHeadline = m.result?.isJinx
        ? "JINX! Same answer!"
        : m.result?.noContest
          ? "No contest"
          : m.result?.sweepSide
            ? "SWEEP!"
            : "Votes are in!";
      phaseView = {
        kind: "matchup_watch",
        role: "result_wait",
        promptText: m.promptText,
        headline: "Eyes up.",
        subline: "",
        postRevealHeadline: postHeadline,
        postRevealSubline: "Look up at the TV for the score.",
        didVote
      };
      break;
    }
    case "scoreboard":
      phaseView = {
        kind: "scoreboard",
        completedRound: phase.completedRound,
        rank,
        score: player?.score ?? 0
      };
      break;
    case "ranked_finale_writing": {
      if (isAudience || !player) {
        phaseView = {
          kind: "matchup_watch",
          role: "reveal_wait",
          promptText: phase.rankedFinale.promptText,
          headline: "Ranked Finale!",
          subline: "Players are writing their final quip."
        };
      } else {
        const playerIdx = room.players.findIndex((p) => p.id === player.id);
        const saved = room.drafts[draftKey(player.id, "ranked_finale")];
        phaseView = {
          kind: "ranked_finale_writing",
          kindTag: phase.rankedFinale.kind,
          acronym: phase.rankedFinale.acronym,
          promptText: phase.rankedFinale.promptText,
          backupAnswerPreview: phase.rankedFinale.backupAnswers[playerIdx % 2]!,
          savedDraft: saved?.text,
          submitted: Boolean(phase.rankedFinale.entries[player.id]),
          endsAt: phase.endsAt
        };
      }
      break;
    }
    case "ranked_finale_voting": {
      if (isAudience && !room.settings.audienceVoting) {
        phaseView = {
          kind: "matchup_watch",
          role: "reveal_wait",
          promptText: phase.rankedFinale.promptText,
          headline: "Final votes in progress",
          subline: "Cheer along with reactions!"
        };
      } else {
        const options = phase.rankedFinale.displayOrder
          .filter((id) => isAudience || id !== params.participantId)
          .map((id) => ({
            entryKey: id,
            text: phase.rankedFinale.entries[id]!.text
          }));
        const submittedPicks = isAudience
          ? (phase.rankedFinale.audienceBallots[params.participantId] ?? null)
          : (phase.rankedFinale.ballots[params.participantId] ?? null);

        phaseView = {
          kind: "ranked_finale_voting",
          promptText: phase.rankedFinale.promptText,
          endsAt: phase.endsAt,
          medalsRequired: Math.min(3, options.length),
          options,
          submittedPicks
        };
      }
      break;
    }
    case "ranked_finale_result": {
      const entry = player ? phase.rankedFinale.entries[player.id] : undefined;
      const didVote = isAudience
        ? Boolean(phase.rankedFinale.audienceBallots[params.participantId])
        : Boolean(phase.rankedFinale.ballots[params.participantId]);
      phaseView = {
        kind: "ranked_finale_result",
        headline: "Eyes up · Final Tally",
        postRevealHeadline: entry?.isWinner ? "You won Ranked Finale!" : "Final tally is in!",
        pointsEarned: entry?.pointsEarned ?? 0,
        revealAt: effectiveRevealAt,
        didVote
      };
      break;
    }
    case "game_over":
      phaseView = {
        kind: "game_over",
        rank,
        score: player?.score ?? 0,
        winnerName
      };
      break;
    default: {
      const _exhaustive: never = phase;
      phaseView = _exhaustive;
    }
  }

  return {
    serverNow: params.now,
    roomCode: room.code,
    occurrenceId: room.phaseOccurrenceId,
    phaseStartedAt: room.phaseStartedAt,
    revealAt: effectiveRevealAt,
    canSkipBit: SKIPPABLE_BIT_PHASES.has(room.phase.kind),
    self: player
      ? {
          id: player.id,
          name: player.name,
          avatar: player.avatar,
          isVip: player.isVip,
          isAudience: false,
          score: player.score,
          reconnectToken: player.reconnectToken
        }
      : {
          id: audience!.id,
          name: audience!.name,
          avatar: audience!.avatar,
          isVip: false,
          isAudience: true,
          score: 0,
          reconnectToken: audience!.reconnectToken
        },
    finalRoundMode: room.settings.finalRoundMode,
    timerPreset: room.settings.timerPreset,
    musicLevel: room.musicLevel,
    paused: room.paused,
    pauseRemainingMs: room.pauseRemainingMs,
    phase: phaseView
  };
}
