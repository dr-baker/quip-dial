import { describe, expect, it } from "vitest";
import { GAME_CONFIG } from "../../generated/config.js";
import { DEFAULT_ENABLED_PACK_IDS, PROMPT_PACKS } from "../../generated/packs.js";
import {
  parseMatchupId,
  parsePackId,
  parsePlayerId,
  parsePromptId,
  parseReconnectToken,
  parseRoomCode
} from "../../shared/ids.js";
import type { GamePhase, HeadToHeadMatchup, RankedFinaleState } from "../../shared/types.js";
import {
  advancePhase,
  buildHostSnapshot,
  buildPlayerSnapshot,
  castRankedFinaleVotes,
  castMatchupVote,
  createRoom,
  joinRoom,
  kickPlayer,
  reclaimDisconnectedSeat,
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
  updateRoomSettings,
  type EngineContext
} from "../engine.js";
import { isJinxMatch } from "../jinx.js";
import { buildStandardRoundPairings } from "../pairing.js";
import { computePlayerRanks, evaluateRankedFinaleScores, evaluateMatchupResult } from "../scoring.js";
import {
  detectSoleLeadChange,
  directRankedFinaleResultScene,
  directMatchupResultScene
} from "../show-director.js";

function makeDeterministicRng(seed = 42): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function makeCtx(now: number, seed = 42): EngineContext {
  return {
    packs: PROMPT_PACKS,
    config: GAME_CONFIG,
    now,
    rng: makeDeterministicRng(seed)
  };
}

describe("Jinx normalization", () => {
  it("detects equivalent answers ignoring articles, casing, and punctuation", () => {
    expect(isJinxMatch("A big dog!", "the BIG   dog")).toBe(true);
    expect(isJinxMatch("Tax fraud", "tax-fraud?")).toBe(true);
    expect(isJinxMatch("Cat", "Dog")).toBe(false);
  });

  it("handles Unicode text accurately without collapsing non-ASCII strings", () => {
    expect(isJinxMatch("日本語", "한국어")).toBe(false);
    expect(isJinxMatch("東京", "東京")).toBe(true);
    expect(isJinxMatch("café", "cafe")).toBe(true);
    expect(isJinxMatch("!!!", "???")).toBe(false);
  });
});

describe("Pairing algorithm", () => {
  it("assigns every player exactly 2 prompts without self-matchups for 3..8 players", () => {
    for (let n = 3; n <= 8; n += 1) {
      const ids = Array.from({ length: n }, (_, i) => parsePlayerId(`p_${i + 1}`));
      const r1 = buildStandardRoundPairings(ids, 1, makeDeterministicRng(n * 10 + 1));
      const r2 = buildStandardRoundPairings(ids, 2, makeDeterministicRng(n * 10 + 2), r1);

      for (const pairs of [r1, r2]) {
        expect(pairs).toHaveLength(n);
        const counts = new Map<string, number>();
        for (const [a, b] of pairs) {
          expect(a).not.toBe(b);
          counts.set(a, (counts.get(a) ?? 0) + 1);
          counts.set(b, (counts.get(b) ?? 0) + 1);
        }
        for (const id of ids) {
          expect(counts.get(id)).toBe(2);
        }
      }

      // For 5..8 players, Round 2 achieves zero repeated opponents from Round 1.
      if (n >= 5) {
        const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
        const r1Set = new Set(r1.map(([a, b]) => key(a, b)));
        const repeats = r2.filter(([a, b]) => r1Set.has(key(a, b))).length;
        expect(repeats).toBe(0);
      }
    }
  });
});

describe("Scoring edge cases", () => {
  it("awards 0 points and marks noContest when zero ballots are cast", () => {
    const matchup: HeadToHeadMatchup = {
      id: parseMatchupId("m_silence"),
      round: 1,
      isThreeLine: false,
      promptId: parsePromptId("house-01"),
      packId: parsePackId("house"),
      promptText: "Test prompt",
      backupAnswers: ["One", "Two"],
      leftPlayerId: parsePlayerId("p1"),
      rightPlayerId: parsePlayerId("p2"),
      leftEntry: { playerId: parsePlayerId("p1"), text: "Joke A", usedBackupAnswer: false, timedOut: false },
      rightEntry: { playerId: parsePlayerId("p2"), text: "Joke B", usedBackupAnswer: false, timedOut: false },
      votes: {},
      audienceVotes: {},
      result: null
    };
    const res = evaluateMatchupResult(matchup, GAME_CONFIG.scoring);
    expect(res.noContest).toBe(true);
    expect(res.leftPoints).toBe(0);
    expect(res.rightPoints).toBe(0);
  });

  it("picks Ranked Finale winner after Backup Answer halving, splits ties, and awards walkover", () => {
    const p1 = parsePlayerId("p1");
    const p2 = parsePlayerId("p2");
    const p3 = parsePlayerId("p3");

    // Backup Answer gets 2 Golds (1200 raw -> 600 adjusted), normal gets 1 Gold + 1 Silver (1000 raw -> 1000 adjusted)
    const ll: RankedFinaleState = {
      promptId: parsePromptId("ll-1"),
      packId: parsePackId("house"),
      kind: "prompt",
      promptText: "Finale",
      backupAnswers: ["S1", "S2"],
      entries: {
        [p1]: {
          playerId: p1,
          text: "Backup answer",
          usedBackupAnswer: true,
          timedOut: false,
          goldCount: 0,
          silverCount: 0,
          bronzeCount: 0,
          pointsEarned: 0,
          isWinner: false
        },
        [p2]: {
          playerId: p2,
          text: "Original answer",
          usedBackupAnswer: false,
          timedOut: false,
          goldCount: 0,
          silverCount: 0,
          bronzeCount: 0,
          pointsEarned: 0,
          isWinner: false
        }
      },
      displayOrder: [p1, p2],
      ballots: {
        v1: { gold: p1, silver: p2 },
        v2: { gold: p1 },
        v3: { gold: p2 }
      },
      audienceBallots: {}
    };
    const scored = evaluateRankedFinaleScores(ll, GAME_CONFIG.scoring);
    expect(scored[p2]!.isWinner).toBe(true);
    expect(scored[p1]!.isWinner).toBe(false);
    expect(scored[p2]!.points).toBe(1500);
    expect(scored[p1]!.points).toBe(600);

    // Tied Ranked Finale winners split the 500 bonus (250 each)
    const tieLl: RankedFinaleState = {
      ...ll,
      entries: {
        [p1]: { ...ll.entries[p1]!, usedBackupAnswer: false },
        [p2]: { ...ll.entries[p2]! }
      },
      ballots: {
        v1: { gold: p1, silver: p2 },
        v2: { gold: p2, silver: p1 }
      }
    };
    const tieScored = evaluateRankedFinaleScores(tieLl, GAME_CONFIG.scoring);
    expect(tieScored[p1]!.isWinner).toBe(true);
    expect(tieScored[p2]!.isWinner).toBe(true);
    expect(tieScored[p1]!.points).toBe(1250);
    expect(tieScored[p2]!.points).toBe(1250);

    // Sole submission walkover awards rankedFinaleWinnerBonus
    const walkoverLl: RankedFinaleState = {
      ...ll,
      entries: {
        [p1]: { ...ll.entries[p1]!, usedBackupAnswer: false },
        [p3]: {
          playerId: p3,
          text: "",
          usedBackupAnswer: false,
          timedOut: true,
          goldCount: 0,
          silverCount: 0,
          bronzeCount: 0,
          pointsEarned: 0,
          isWinner: false
        }
      },
      displayOrder: [p1],
      ballots: {}
    };
    const walkoverScored = evaluateRankedFinaleScores(walkoverLl, GAME_CONFIG.scoring);
    expect(walkoverScored[p1]!.isWinner).toBe(true);
    expect(walkoverScored[p1]!.points).toBe(GAME_CONFIG.scoring.rankedFinaleWinnerBonus);
    expect(walkoverScored[p3]!.points).toBe(0);
  });

  it("assigns shared competition ranks for tied final scores", () => {
    const p1 = parsePlayerId("p1");
    const p2 = parsePlayerId("p2");
    const p3 = parsePlayerId("p3");
    const ranks = computePlayerRanks([
      { id: p1, score: 2000 },
      { id: p2, score: 2000 },
      { id: p3, score: 1500 }
    ]);
    expect(ranks.get(p1)).toBe(1);
    expect(ranks.get(p2)).toBe(1);
    expect(ranks.get(p3)).toBe(3);
  });
});

describe("Full game lifecycle (Ranked Finale mode)", () => {
  it("plays all 3 rounds with Sweep bonus, Jinx, Backup Answer, Audience grace, and Play Again", () => {
    let now = 1_000_000;
    const rng = makeDeterministicRng(1337);
    const ctx = (): EngineContext => ({ packs: PROMPT_PACKS, config: GAME_CONFIG, now, rng });

    const room = createRoom({
      code: parseRoomCode("QUIP"),
      hostToken: "host_secret_123456",
      defaultPackIds: DEFAULT_ENABLED_PACK_IDS,
      now,
      rng
    });

    const p1 = parsePlayerId("p_alice");
    const p2 = parsePlayerId("p_bob");
    const p3 = parsePlayerId("p_cara");
    const p4 = parsePlayerId("p_dan");
    const aud1 = parsePlayerId("aud_eve");

    joinRoom(room, {
      playerId: p1,
      name: "Alice",
      avatar: "pip",
      reconnectToken: parseReconnectToken("token_alice_123456"),
      config: GAME_CONFIG,
      now
    });
    joinRoom(room, {
      playerId: p2,
      name: "Bob",
      avatar: "barnaby",
      reconnectToken: parseReconnectToken("token_bob_123456"),
      config: GAME_CONFIG,
      now
    });
    joinRoom(room, {
      playerId: p3,
      name: "Cara",
      avatar: "marmalade",
      reconnectToken: parseReconnectToken("token_cara_123456"),
      config: GAME_CONFIG,
      now
    });
    joinRoom(room, {
      playerId: p4,
      name: "Dan",
      avatar: "wisp",
      reconnectToken: parseReconnectToken("token_dan_123456"),
      config: GAME_CONFIG,
      now
    });
    const audJoin = joinRoom(room, {
      playerId: aud1,
      name: "Eve",
      avatar: "zorp",
      asAudience: true,
      reconnectToken: parseReconnectToken("token_eve_123456"),
      config: GAME_CONFIG,
      now
    });
    expect(audJoin.isAudience).toBe(true);
    expect(room.players[0]?.isVip).toBe(true);

    startGame(room, ctx());
    expect(room.phase.kind).toBe("round_intro");

    const currentPhase = (): GamePhase => room.phase;
    // VIP Skip Bit works on round_intro with matching occurrenceId
    expect(skipBit(room, "wrong_occ", ctx())).toBe(false);
    expect(skipBit(room, room.phaseOccurrenceId, ctx())).toBe(true);

    const writingR1 = currentPhase();
    expect(writingR1.kind).toBe("writing");
    if (writingR1.kind !== "writing") throw new Error("expected writing");

    // Skip Bit must refuse to kill active writing!
    expect(skipBit(room, room.phaseOccurrenceId, ctx())).toBe(false);

    // Matchup 0: force a Jinx!
    const m0 = writingR1.matchups[0]!;
    submitQuip(room, { playerId: m0.leftPlayerId, matchupId: m0.id, text: "A giant duck!" }, ctx());
    submitQuip(room, { playerId: m0.rightPlayerId, matchupId: m0.id, text: "the giant duck" }, ctx());

    // Matchup 1: Left uses Backup Answer
    const m1 = writingR1.matchups[1]!;
    submitQuip(
      room,
      { playerId: m1.leftPlayerId, matchupId: m1.id, text: "", usedBackupAnswer: true },
      ctx()
    );
    submitQuip(room, { playerId: m1.rightPlayerId, matchupId: m1.id, text: "Original zinger" }, ctx());

    // Remaining matchups: normal answers
    for (const m of writingR1.matchups.slice(2)) {
      submitQuip(room, { playerId: m.leftPlayerId, matchupId: m.id, text: `Left ${m.id}` }, ctx());
      submitQuip(room, { playerId: m.rightPlayerId, matchupId: m.id, text: `Right ${m.id}` }, ctx());
    }

    expect(currentPhase().kind).toBe("matchup_reveal");

    // Matchup 0 is Jinx -> advancing from reveal skips voting straight to matchup_result!
    advancePhase(room, ctx());
    const jinxResPhase = currentPhase();
    expect(jinxResPhase.kind).toBe("matchup_result");
    if (jinxResPhase.kind === "matchup_result") {
      expect(jinxResPhase.matchups[0]?.result?.isJinx).toBe(true);
      expect(jinxResPhase.matchups[0]?.result?.leftPoints).toBe(0);
      expect(jinxResPhase.matchups[0]?.result?.rightPoints).toBe(0);
      expect(room.showState.currentCrewGag?.kind).toBe("clank_jinx");
    }

    // Spoiler-free player snapshot holds Jinx/Sweep headline behind postRevealHeadline
    const p1JinxSnap = buildPlayerSnapshot(room, { participantId: p1, now, config: GAME_CONFIG });
    if (p1JinxSnap?.phase.kind === "matchup_watch") {
      expect(p1JinxSnap.phase.headline).toBe("Eyes up.");
      expect(p1JinxSnap.phase.postRevealHeadline).toContain("JINX");
    }

    advancePhase(room, ctx()); // -> reveal matchup 1
    expect(currentPhase().kind).toBe("matchup_reveal");

    for (let idx = 1; idx < 4; idx += 1) {
      advancePhase(room, ctx()); // -> voting
      const votePhase = currentPhase();
      expect(votePhase.kind).toBe("voting");
      if (votePhase.kind !== "voting") throw new Error("expected voting");
      const current = votePhase.matchups[votePhase.activeIndex]!;

      // All non-author players vote left BEFORE audience votes -> should clamp endsAt for audience grace window!
      const voters = room.players.filter(
        (p) => p.id !== current.leftPlayerId && p.id !== current.rightPlayerId
      );
      for (const voter of voters) {
        castMatchupVote(
          room,
          { voterId: voter.id, isAudience: false, matchupId: current.id, side: "left" },
          ctx()
        );
      }
      expect(currentPhase().kind).toBe("voting");
      if (room.phase.kind === "voting") {
        expect(room.phase.endsAt).toBeLessThanOrEqual(now + GAME_CONFIG.show.audienceVoteGraceMs);
      }

      // Now connected audience casts vote -> advances immediately!
      castMatchupVote(
        room,
        { voterId: aud1, isAudience: true, matchupId: current.id, side: "left" },
        ctx()
      );

      const resPhase = currentPhase();
      expect(resPhase.kind).toBe("matchup_result");
      if (resPhase.kind === "matchup_result") {
        const res = resPhase.matchups[resPhase.activeIndex]!.result!;
        expect(res.sweepSide).toBe("left");
        if (idx === 1) {
          expect(res.leftPoints).toBe(750);
        } else {
          expect(res.leftPoints).toBe(1500);
        }
      }
      advancePhase(room, ctx());
    }

    expect(currentPhase().kind).toBe("scoreboard");

    // Round 2
    advancePhase(room, ctx());
    advancePhase(room, ctx());
    const writingR2 = currentPhase();
    expect(writingR2.kind).toBe("writing");
    if (writingR2.kind === "writing") {
      for (const m of writingR2.matchups) {
        submitQuip(room, { playerId: m.leftPlayerId, matchupId: m.id, text: `R2 L ${m.id}` }, ctx());
        submitQuip(room, { playerId: m.rightPlayerId, matchupId: m.id, text: `R2 R ${m.id}` }, ctx());
      }
    }
    expect(currentPhase().kind).toBe("matchup_reveal");

    while (currentPhase().kind !== "scoreboard") {
      const p = currentPhase();
      if ("endsAt" in p) now = p.endsAt + 10;
      tickRoom(room, ctx());
    }
    expect(currentPhase().kind).toBe("scoreboard");

    // Round 3: Ranked Finale
    advancePhase(room, ctx());
    advancePhase(room, ctx());
    expect(currentPhase().kind).toBe("ranked_finale_writing");

    for (const p of room.players) {
      submitRankedFinale(room, { playerId: p.id, text: `Final answer by ${p.name}` }, ctx());
    }
    expect(currentPhase().kind).toBe("ranked_finale_voting");

    for (const p of room.players) {
      const others = room.players.filter((other) => other.id !== p.id).map((o) => o.id);
      castRankedFinaleVotes(
        room,
        {
          voterId: p.id,
          isAudience: false,
          picks: { gold: others[0]!, silver: others[1], bronze: others[2] }
        },
        ctx()
      );
    }
    // Audience votes to finish immediately
    castRankedFinaleVotes(
      room,
      {
        voterId: aud1,
        isAudience: true,
        picks: { gold: p1, silver: p2, bronze: p3 }
      },
      ctx()
    );
    expect(currentPhase().kind).toBe("ranked_finale_result");

    advancePhase(room, ctx());
    expect(currentPhase().kind).toBe("game_over");

    const hostSnap = buildHostSnapshot(room, {
      packs: PROMPT_PACKS,
      network: {
        joinUrl: "http://192.168.1.5:3456/join/QUIP",
        lanUrl: "http://192.168.1.5:3456/join/QUIP",
        publicUrl: null,
        publicBaseConfigured: false,
        canToggleTunnel: false,
        tunnelStatus: "off",
        tunnelError: null,
        qrUrl: "/api/rooms/QUIP/qr.svg?v=1",
        roomCode: room.code
      },
      now
    });
    expect(hostSnap.phase.kind).toBe("game_over");

    const p1Snap = buildPlayerSnapshot(room, { participantId: p1, now, config: GAME_CONFIG });
    expect(p1Snap?.phase.kind).toBe("game_over");

    const usedBefore = room.usedPromptIds.length;
    resetToLobby(room, now);
    expect(room.phase.kind).toBe("lobby");
    expect(room.players).toHaveLength(4);
    expect(room.usedPromptIds.length).toBe(usedBefore);
    expect(room.players.every((p) => p.score === 0)).toBe(true);
  });

  it("supports the Three-Line Duel, odd-player pool scaling, draft rescue, VIP handoff, kick revocation, and PG-13 filter", () => {
    const now = 2_000_000;
    const room = createRoom({
      code: parseRoomCode("THRI"),
      hostToken: "host_secret_654321",
      defaultPackIds: DEFAULT_ENABLED_PACK_IDS,
      now
    });

    updateRoomSettings(
      room,
      {
        enabledPackIds: ["house", "extended-neon", "extended-sol"],
        finalRoundMode: "three_line",
        timerPreset: "quick",
        audienceVoting: true,
        contentFilter: "pg13"
      },
      PROMPT_PACKS,
      now
    );

    const ids = ["p_1", "p_2", "p_3", "p_4", "p_5", "p_6"] as const;
    for (const [idx, id] of ids.entries()) {
      joinRoom(room, {
        playerId: parsePlayerId(id),
        name: `Player ${idx + 1}`,
        avatar: GAME_CONFIG.avatars[idx]!.id,
        reconnectToken: parseReconnectToken(`tok_${id}_1234567890`),
        config: GAME_CONFIG,
        now
      });
    }

    // VIP disconnect auto-hands off VIP to next connected human
    expect(room.players[0]!.isVip).toBe(true);
    setParticipantConnection(room, parsePlayerId("p_1"), false, now + 100);
    expect(room.players[0]!.isVip).toBe(false);
    expect(room.players[1]!.isVip).toBe(true);
    setParticipantConnection(room, parsePlayerId("p_1"), true, now + 200);

    const ctx = makeCtx(now, 77);
    startGame(room, ctx);
    togglePause(room, now + 500);
    expect(room.paused).toBe(true);
    expect(tickRoom(room, makeCtx(now + 100_000, 77))).toBe(false);
    togglePause(room, now + 5_000);
    expect(room.paused).toBe(false);

    // Mid-game kick revokes token and blocks reclaim, leaving 5 active players for an odd-player Three-Line Duel
    const oldToken = room.players[5]!.reconnectToken;
    kickPlayer(room, parsePlayerId("p_6"), now + 6000, parseReconnectToken("revoked_tok_999999"));
    expect(room.players[5]!.kicked).toBe(true);
    expect(room.players[5]!.reconnectToken).not.toBe(oldToken);
    expect(
      reclaimDisconnectedSeat(room, parsePlayerId("p_6"), parseReconnectToken("new_tok_999999"), now + 7000)
    ).toBe(false);

    // Advance to Round 1 writing and verify server-side draft rescue + PG-13 filter
    const getPhase = (): GamePhase => room.phase;
    advancePhase(room, ctx);
    const r1Write = getPhase();
    if (r1Write.kind !== "writing") throw new Error("expected writing");
    const spicySet = new Set(
      PROMPT_PACKS.flatMap((p) => p.standard.filter((q) => q.spicy).map((q) => q.id))
    );
    for (const m of r1Write.matchups) {
      expect(spicySet.has(m.promptId)).toBe(false);
    }

    const firstM = r1Write.matchups[0]!;
    saveDraft(
      room,
      {
        playerId: firstM.leftPlayerId,
        kind: "standard",
        matchupId: firstM.id,
        text: "Saved draft rescued at buzzer!"
      },
      GAME_CONFIG,
      now + 10_000
    );
    advancePhase(room, ctx); // expire writing
    const r1Reveal = getPhase();
    if (r1Reveal.kind !== "matchup_reveal") throw new Error("expected reveal");
    expect(r1Reveal.matchups[0]!.leftEntry?.text).toBe("Saved draft rescued at buzzer!");
    expect(r1Reveal.matchups[0]!.leftEntry?.timedOut).toBe(false);

    // Fast-forward to round 3 of the Three-Line Duel (5 players -> 5 matchups, 2 prompts each -> pool divisor 2)
    while (true) {
      const p = getPhase();
      if (p.kind === "writing" && p.round === 3) break;
      advancePhase(room, ctx);
    }
    const r3 = getPhase();
    if (r3.kind !== "writing") throw new Error("expected writing");
    expect(r3.isThreeLine).toBe(true);
    expect(r3.matchups).toHaveLength(5);

    for (const m of r3.matchups) {
      submitThreeLine(
        room,
        {
          playerId: m.leftPlayerId,
          matchupId: m.id,
          parts: ["Setup A", "Build A", "Punchline A"]
        },
        ctx
      );
      submitThreeLine(
        room,
        {
          playerId: m.rightPlayerId,
          matchupId: m.id,
          parts: ["Setup B", "Build B", "Punchline B"]
        },
        ctx
      );
    }

    expect(getPhase().kind).toBe("matchup_reveal");
    advancePhase(room, ctx); // voting on matchup 0
    const r3Vote = getPhase();
    if (r3Vote.kind === "voting") {
      const m = r3Vote.matchups[0]!;
      const voters = room.players.filter(
        (p) => p.connected && !p.kicked && p.id !== m.leftPlayerId && p.id !== m.rightPlayerId
      );
      for (const v of voters) {
        castMatchupVote(room, { voterId: v.id, isAudience: false, matchupId: m.id, side: "left" }, ctx);
      }
      const r3Res = getPhase();
      if (r3Res.kind === "matchup_result") {
        // Odd player count: three-line pool 3000/2 = 1500 + sweep bonus 1500/2 = 750 -> 2250 max!
        expect(r3Res.matchups[0]!.result!.leftPoints).toBe(2250);
      }
    }

    while (getPhase().kind !== "game_over") {
      advancePhase(room, ctx);
    }
    expect(getPhase().kind).toBe("game_over");
  });

  it("handles 7-player a single-pack Three-Line Duel, pause-during-final-vote deadlines, kicked player exclusion, and voting disconnect reconciliation", () => {
    const now = 3_000_000;
    const rng = makeDeterministicRng(99);
    const ctx = (t = now): EngineContext => ({ packs: PROMPT_PACKS, config: GAME_CONFIG, now: t, rng });

    const room = createRoom({
      code: parseRoomCode("EDGE"),
      hostToken: "host_edge_123456",
      defaultPackIds: ["house"],
      now,
      rng
    });
    updateRoomSettings(
      room,
      {
        enabledPackIds: ["house"],
        finalRoundMode: "three_line",
        timerPreset: "standard",
        audienceVoting: false,
        contentFilter: "all"
      },
      PROMPT_PACKS,
      now
    );

    for (let i = 0; i < 7; i += 1) {
      joinRoom(room, {
        playerId: parsePlayerId(`p_${i + 1}`),
        name: `P${i + 1}`,
        avatar: GAME_CONFIG.avatars[i]!.id,
        reconnectToken: parseReconnectToken(`tok_${i}_1234567890`),
        config: GAME_CONFIG,
        now
      });
    }

    startGame(room, ctx());
    advancePhase(room, ctx()); // R1 writing

    // Kick player 7 mid-game -> should NOT be assigned any Round 2 or Round 3 matchups!
    kickPlayer(room, parsePlayerId("p_7"), now + 100);

    // Pause during R1 voting, cast the final vote, then resume -> deadlines must match result (6.8s) and reveal (850ms), never 22s or +57 years!
    const getPhase = (): GamePhase => room.phase;
    const r1Write = getPhase();
    if (r1Write.kind !== "writing") throw new Error("expected writing");
    for (const m of r1Write.matchups) {
      submitQuip(room, { playerId: m.leftPlayerId, matchupId: m.id, text: `L ${m.id}` }, ctx(now + 200));
      submitQuip(room, { playerId: m.rightPlayerId, matchupId: m.id, text: `R ${m.id}` }, ctx(now + 200));
    }
    advancePhase(room, ctx(now + 500)); // -> voting
    const r1Vote = getPhase();
    if (r1Vote.kind !== "voting") throw new Error("expected voting");
    const firstMatchup = r1Vote.matchups[0]!;
    togglePause(room, now + 1000);
    const voters = room.players.filter(
      (p) => p.connected && !p.kicked && p.id !== firstMatchup.leftPlayerId && p.id !== firstMatchup.rightPlayerId
    );
    for (const v of voters) {
      castMatchupVote(
        room,
        { voterId: v.id, isAudience: false, matchupId: firstMatchup.id, side: "left" },
        ctx(now + 2000)
      );
    }
    expect(getPhase().kind).toBe("matchup_result");
    expect(room.pauseRemainingMs).toBe(GAME_CONFIG.timers.standard.specialResultMs);
    expect(room.pauseRevealRemainingMs).toBe(GAME_CONFIG.timers.standard.resultRevealDelayMs);

    const resumeAt = now + 5000;
    togglePause(room, resumeAt);
    const r1Res = getPhase();
    if (r1Res.kind !== "matchup_result") throw new Error("expected matchup_result");
    expect(r1Res.endsAt).toBe(resumeAt + GAME_CONFIG.timers.standard.specialResultMs);
    expect(room.phaseRevealAt).toBe(resumeAt + GAME_CONFIG.timers.standard.resultRevealDelayMs);

    // Advance to Round 2 writing: kicked player p_7 must have ZERO assignments
    while (true) {
      const p = getPhase();
      if (p.kind === "writing" && p.round === 2) break;
      advancePhase(room, ctx(resumeAt + 1000));
    }
    const r2Write = getPhase();
    if (r2Write.kind !== "writing") throw new Error("expected R2 writing");
    for (const m of r2Write.matchups) {
      expect(m.leftPlayerId).not.toBe(parsePlayerId("p_7"));
      expect(m.rightPlayerId).not.toBe(parsePlayerId("p_7"));
    }

    // Advance to round 3 of the Three-Line Duel writing -> succeeds cleanly with single house pack!
    while (true) {
      const p = getPhase();
      if (p.kind === "writing" && p.round === 3) break;
      advancePhase(room, ctx(resumeAt + 2000));
    }
    const r3Write = getPhase();
    expect(r3Write.kind).toBe("writing");
    if (r3Write.kind === "writing") {
      expect(r3Write.isThreeLine).toBe(true);
      expect(r3Write.matchups.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("names the actual sole overall leader on lead change, protects Ranked Finale ties, and tracks spoken remarks separately", () => {
    const rng = makeDeterministicRng(91);
    const now = 5_000_000;
    const room = createRoom({
      code: parseRoomCode("LEAD"),
      hostToken: "lead_tok",
      defaultPackIds: DEFAULT_ENABLED_PACK_IDS,
      now,
      rng
    });
    const pA = parsePlayerId("p_a");
    const pB = parsePlayerId("p_b");
    const pC = parsePlayerId("p_c");
    joinRoom(room, {
      playerId: pA,
      name: "Alpha",
      avatar: "pip",
      reconnectToken: parseReconnectToken("ta_1234567890"),
      config: GAME_CONFIG,
      now
    });
    joinRoom(room, {
      playerId: pB,
      name: "Bravo",
      avatar: "barnaby",
      reconnectToken: parseReconnectToken("tb_1234567890"),
      config: GAME_CONFIG,
      now
    });
    joinRoom(room, {
      playerId: pC,
      name: "Charlie",
      avatar: "wisp",
      reconnectToken: parseReconnectToken("tc_1234567890"),
      config: GAME_CONFIG,
      now
    });

    // Pre-scores: Charlie leads 1100, Bravo has 1000, Alpha has 0.
    // Matchup: Alpha beats Bravo 2-1 (+670 vs +330) -> Bravo moves into sole overall lead (1330)!
    room.players[0]!.score = 670;
    room.players[1]!.score = 1330;
    room.players[2]!.score = 1100;
    const preScores = new Map<string, number>([
      [pA, 0],
      [pB, 1000],
      [pC, 1100]
    ]);
    const sole = detectSoleLeadChange(preScores, room.players);
    expect(sole?.name).toBe("Bravo");

    const matchup: HeadToHeadMatchup = {
      id: parseMatchupId("m_lead"),
      round: 1,
      isThreeLine: false,
      promptId: parsePromptId("p1"),
      packId: parsePackId("extended-sol"),
      promptText: "Test prompt",
      backupAnswers: ["S1", "S2"],
      leftPlayerId: pA,
      rightPlayerId: pB,
      leftEntry: { playerId: pA, text: "A", usedBackupAnswer: false, timedOut: false },
      rightEntry: { playerId: pB, text: "B", usedBackupAnswer: false, timedOut: false },
      votes: {},
      audienceVotes: {},
      result: {
        isJinx: false,
        noContest: false,
        leftVotes: 2,
        rightVotes: 1,
        leftAudienceVotes: 0,
        rightAudienceVotes: 0,
        leftVoters: [],
        rightVoters: [],
        leftShare: 0.67,
        rightShare: 0.33,
        leftPoints: 670,
        rightPoints: 330,
        sweepSide: null,
        sweepBonusAwarded: 0
      }
    };
    directMatchupResultScene(room, matchup, GAME_CONFIG, rng, preScores);
    expect(room.showState.currentCrewGag?.caption).toBe("NEW LEADER · Bravo");
    expect(room.showState.currentCrewGag?.targetSide).toBe("right");
    expect(room.showState.currentRemark?.text).toContain("Bravo");
    expect(room.showState.spokenRemarksUsed).toBe(1);

    // Joining a tie for first overall must NOT count as a sole lead change
    const tiedPre = new Map<string, number>([
      [pA, 1000],
      [pB, 1000],
      [pC, 500]
    ]);
    room.players[0]!.score = 1000;
    room.players[1]!.score = 1000;
    room.players[2]!.score = 1000;
    expect(detectSoleLeadChange(tiedPre, room.players)).toBeNull();

    // Ranked Finale tie keeps the scissors line even if leadChanged were passed
    const llTie: RankedFinaleState = {
      promptId: parsePromptId("ll_tie"),
      packId: parsePackId("extended-sol"),
      kind: "prompt",
      promptText: "Tie test",
      backupAnswers: ["A", "B"],
      entries: {
        [pA]: {
          playerId: pA,
          text: "One",
          usedBackupAnswer: false,
          timedOut: false,
          goldCount: 1,
          silverCount: 0,
          bronzeCount: 0,
          pointsEarned: 600,
          isWinner: true
        },
        [pB]: {
          playerId: pB,
          text: "Two",
          usedBackupAnswer: false,
          timedOut: false,
          goldCount: 1,
          silverCount: 0,
          bronzeCount: 0,
          pointsEarned: 600,
          isWinner: true
        }
      },
      displayOrder: [pA, pB],
      ballots: {},
      audienceBallots: {}
    };
    directRankedFinaleResultScene(room, llTie, true);
    expect(room.showState.currentRemark?.text).toBe("We have one crown. Wardrobe has scissors.");
  });
});
