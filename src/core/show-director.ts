import type { AvatarId, EpisodeMood, GameConfig } from "../shared/schemas.js";
import type {
  CrewGag,
  HeadToHeadMatchup,
  HostRemark,
  RankedFinaleState,
  RoomState,
  RoundNumber,
  ShowDirectorState
} from "../shared/types.js";

const EPISODE_MOODS: readonly EpisodeMood[] = ["deadpan", "sports_desk", "public_access"];
const MAX_DISCRETIONARY_MATCHUP_SPEECH = 3;

interface LineSpec {
  key: string;
  tag: string;
  text: string;
  speak: boolean;
  avatar: AvatarId;
}

function pickFreshLine(
  state: ShowDirectorState,
  candidates: readonly LineSpec[],
  rng: () => number
): LineSpec | null {
  const used = new Set(state.usedLineKeys);
  const fresh = candidates.filter((line) => !used.has(line.key));
  if (fresh.length === 0) return null;
  return fresh[Math.floor(rng() * fresh.length)]!;
}

function commitMatchupRemark(
  state: ShowDirectorState,
  spec: LineSpec,
  occurrenceId: string,
  maxRemarks: number
): HostRemark | null {
  if (state.remarksUsed >= maxRemarks) return null;
  const shouldSpeak = spec.speak && state.spokenRemarksUsed < MAX_DISCRETIONARY_MATCHUP_SPEECH;
  state.remarksUsed += 1;
  if (shouldSpeak) {
    state.spokenRemarksUsed += 1;
  }
  state.usedLineKeys.push(spec.key);
  const remark: HostRemark = {
    id: `${occurrenceId}_${spec.key}`,
    tag: spec.tag,
    text: spec.text,
    speak: shouldSpeak,
    speakerAvatar: spec.avatar
  };
  state.currentRemark = remark;
  return remark;
}

function getLeaderIds(scores: ReadonlyMap<string, number>): Set<string> {
  let max = -1;
  for (const val of scores.values()) {
    if (val > max) max = val;
  }
  const leaders = new Set<string>();
  if (max <= 0) return leaders;
  for (const [id, val] of scores.entries()) {
    if (val === max) leaders.add(id);
  }
  return leaders;
}

export function detectSoleLeadChange(
  preScores: ReadonlyMap<string, number>,
  players: readonly { id: string; name: string; score: number }[]
): { id: string; name: string } | null {
  const before = getLeaderIds(preScores);
  if (before.size === 0) return null;
  const afterMap = new Map<string, number>(players.map((p) => [p.id, p.score]));
  const after = getLeaderIds(afterMap);
  if (after.size !== 1) return null;
  const [soleId] = [...after];
  if (!soleId) return null;
  if (before.size === 1 && before.has(soleId)) return null;
  const leader = players.find((p) => p.id === soleId);
  return leader ? { id: leader.id, name: leader.name } : null;
}

export function didOverallLeadChange(
  preScores: ReadonlyMap<string, number>,
  players: readonly { id: string; name: string; score: number }[]
): boolean {
  return detectSoleLeadChange(preScores, players) !== null;
}

export function createInitialShowState(rng: () => number): ShowDirectorState {
  const episodeMood = EPISODE_MOODS[Math.floor(rng() * EPISODE_MOODS.length)] ?? "deadpan";
  return {
    episodeMood,
    remarksUsed: 0,
    spokenRemarksUsed: 0,
    usedLineKeys: [],
    currentRemark: null,
    currentCrewGag: {
      id: "lobby_boba",
      kind: "boba_booth",
      avatar: "boba",
      caption: "Boba is warming up the ON AIR lamp."
    }
  };
}

export function directLobbyScene(room: RoomState): void {
  room.showState.currentRemark = null;
  room.showState.currentCrewGag = {
    id: `${room.phaseOccurrenceId}_boba`,
    kind: "boba_booth",
    avatar: "boba",
    caption:
      room.players.length === 0
        ? "Studio is live. Grab a seat on your phone."
        : `${room.players.length} in the green room. Boba is ready on the switch.`
  };
}

export function directRoundIntroScene(
  room: RoomState,
  round: RoundNumber,
  rng: () => number
): void {
  const mood = room.showState.episodeMood;
  room.showState.currentCrewGag = null;
  const introLines: Record<RoundNumber, Record<EpisodeMood, string>> = {
    1: {
      deadpan: "Welcome to Quip Dial. Standard points, questionable judgment.",
      sports_desk: "Round 1 is underway. Two prompts on the board, zero warm-up swings.",
      public_access: "Broadcast tape is rolling. Please keep all jokes inside the building."
    },
    2: {
      deadpan: "Round 2. Same studio, double the damage.",
      sports_desk: "Second half, double points. This is where comfortable leads vanish.",
      public_access: "Doubling the stakes because our sponsor paid for the extra zero."
    },
    3: {
      deadpan: "Final round. Everybody suddenly cares about the scoreboard.",
      sports_desk: "Championship frame. Triple stakes and zero mercy.",
      public_access: "Finale time before the station cuts to infomercials."
    }
  };
  const avatar: AvatarId =
    mood === "sports_desk" ? "marmalade" : mood === "public_access" ? "boba" : "wisp";
  room.showState.currentRemark = {
    id: `${room.phaseOccurrenceId}_intro_${round}`,
    tag: `Round ${round}`,
    text: introLines[round][mood],
    speak: round === 1 || rng() < 0.65,
    speakerAvatar: avatar
  };
}

export function directWritingScene(room: RoomState, round: RoundNumber, rng: () => number): void {
  room.showState.currentRemark = null;
  const gags: readonly CrewGag[] = [
    {
      id: `${room.phaseOccurrenceId}_writers`,
      kind: "writers_gag",
      avatar: "barnaby",
      caption: "Writers' room is typing fast."
    },
    {
      id: `${room.phaseOccurrenceId}_writers_crisp`,
      kind: "writers_gag",
      avatar: "crisp",
      caption: round === 3 ? "Final draft panic in progress." : "Crisp is watching the clock."
    }
  ];
  room.showState.currentCrewGag = gags[Math.floor(rng() * gags.length)] ?? null;
}

export function directMatchupRevealScene(room: RoomState): void {
  room.showState.currentRemark = null;
  room.showState.currentCrewGag = null;
}

export function directVotingScene(room: RoomState): void {
  room.showState.currentRemark = null;
  room.showState.currentCrewGag = {
    id: `${room.phaseOccurrenceId}_crisp_gasp`,
    kind: "crisp_gasp",
    avatar: "crisp",
    caption: "Cast your vote. Eyes up when ON AIR turns gold."
  };
}

export function directMatchupResultScene(
  room: RoomState,
  matchup: HeadToHeadMatchup,
  config: GameConfig,
  rng: () => number,
  preScores: ReadonlyMap<string, number>
): boolean {
  const result = matchup.result;
  room.showState.currentRemark = null;
  room.showState.currentCrewGag = null;
  if (!result) return false;

  const maxRemarks = config.show.maxHostRemarksPerGame;
  const mood = room.showState.episodeMood;
  const leftPlayer = room.players.find((p) => p.id === matchup.leftPlayerId);
  const rightPlayer = room.players.find((p) => p.id === matchup.rightPlayerId);
  const newSoleLeader = detectSoleLeadChange(preScores, room.players);
  const leadChanged = newSoleLeader !== null;

  // 1. Jinx — Clank prints a duplicate receipt.
  if (result.isJinx) {
    room.showState.currentCrewGag = {
      id: `${room.phaseOccurrenceId}_clank_jinx`,
      kind: "clank_jinx",
      avatar: "clank",
      caption: "COPY 2 OF 2",
      detail: "Same brain, zero points."
    };
    const spec = pickFreshLine(
      room.showState,
      [
        {
          key: "jinx_1",
          tag: "JINX",
          text: "Shared brain cell detected. Zero points split evenly.",
          speak: true,
          avatar: "clank"
        },
        {
          key: "jinx_2",
          tag: "JINX",
          text: "Clank flagged a duplicate filing. Nobody gets paid.",
          speak: true,
          avatar: "clank"
        }
      ],
      rng
    );
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
    return false;
  }

  // 2. No contest (double timeout or zero votes).
  if (result.noContest) {
    const spec = pickFreshLine(
      room.showState,
      [
        {
          key: "nocontest_1",
          tag: "Dead Air",
          text: "Dead air on stage. Moving right along.",
          speak: false,
          avatar: "boba"
        }
      ],
      rng
    );
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
    return false;
  }

  const leftWon = result.leftPoints > result.rightPoints;
  const rightWon = result.rightPoints > result.leftPoints;
  const isTiedWithVotes =
    result.leftPoints === result.rightPoints && result.leftVotes + result.rightVotes > 0;
  const winnerPlayer = leftWon ? leftPlayer : rightWon ? rightPlayer : null;
  const loserPlayer = leftWon ? rightPlayer : rightWon ? leftPlayer : null;
  const winnerEntry = leftWon ? matchup.leftEntry : rightWon ? matchup.rightEntry : null;

  // 3. Tied vote with ballots — Clank recounts.
  if (isTiedWithVotes) {
    const spec = pickFreshLine(
      room.showState,
      [
        {
          key: "tie_1",
          tag: "Dead Heat",
          text: "The recount came back tied, too.",
          speak: false,
          avatar: "clank"
        },
        {
          key: "tie_2",
          tag: "Split Decision",
          text: "Both sides take half. Nobody leaves satisfied.",
          speak: false,
          avatar: "wisp"
        }
      ],
      rng
    );
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
    return leadChanged;
  }

  const totalBallots =
    result.leftVotes + result.rightVotes + result.leftAudienceVotes + result.rightAudienceVotes;

  // 4. Backup Answer win outranks sweep COPY (while keeping sweep SOUND!).
  if (winnerEntry?.usedBackupAnswer && winnerPlayer && loserPlayer && totalBallots > 0) {
    const spec = pickFreshLine(
      room.showState,
      [
        {
          key: "safety_win_1",
          tag: "Backup Tape",
          text: "In a first for this station, the backup tape wins.",
          speak: true,
          avatar: "boba"
        },
        {
          key: "safety_win_2",
          tag: "House Joke",
          text: `A Backup Answer just beat ${loserPlayer.name}. The booth takes a bow.`,
          speak: true,
          avatar: "clank"
        }
      ],
      rng
    );
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
    return Boolean(result.sweepSide || leadChanged);
  }

  // 5. True overall sole lead change -> Pip swings the desk lamp to the actual new leader!
  if (newSoleLeader) {
    const leaderSide =
      newSoleLeader.id === matchup.leftPlayerId
        ? "left"
        : newSoleLeader.id === matchup.rightPlayerId
          ? "right"
          : undefined;
    room.showState.currentCrewGag = {
      id: `${room.phaseOccurrenceId}_pip_underdog`,
      kind: "pip_underdog",
      avatar: "pip",
      caption: `NEW LEADER · ${newSoleLeader.name}`,
      detail: "Pip swung the desk lamp.",
      targetSide: leaderSide
    };
    const spec = pickFreshLine(
      room.showState,
      [
        {
          key: "lead_change_1",
          tag: "Lead Change",
          text:
            mood === "sports_desk"
              ? `${newSoleLeader.name} just took the top spot on the board.`
              : `New leader. ${newSoleLeader.name} is suddenly very smug.`,
          speak: true,
          avatar: "pip"
        }
      ],
      rng
    );
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
    return true;
  }

  // 6. Voting sweep (distinct by episode mood, shared retirement key for receipt gag).
  if (result.sweepSide && winnerPlayer) {
    const sweepCandidates: LineSpec[] =
      mood === "deadpan"
        ? [
            {
              key: "blowout_receipt",
              tag: "SWEEP",
              text: "The other side received a receipt.",
              speak: true,
              avatar: "wisp"
            },
            {
              key: "quip_deadpan_2",
              tag: "SWEEP",
              text: `Not a single mercy vote. ${winnerPlayer.name} clears the room.`,
              speak: true,
              avatar: "wisp"
            }
          ]
        : mood === "sports_desk"
          ? [
              {
                key: "quip_sports_1",
                tag: "SWEEP",
                text: `${winnerPlayer.name} pitches a shutout.`,
                speak: true,
                avatar: "marmalade"
              },
              {
                key: "quip_sports_2",
                tag: "SWEEP",
                text: "Unanimous decision. Tape it for the highlight reel.",
                speak: true,
                avatar: "marmalade"
              }
            ]
          : [
              {
                key: "quip_public_1",
                tag: "SWEEP",
                text: `${winnerPlayer.name} took every phone in the living room.`,
                speak: true,
                avatar: "boba"
              },
              {
                key: "blowout_receipt",
                tag: "SWEEP",
                text: "The other side received a receipt.",
                speak: true,
                avatar: "wisp"
              }
            ];
    const spec = pickFreshLine(room.showState, sweepCandidates, rng);
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
    return true;
  }

  // 7. One-vote squeaker.
  const hi = Math.max(result.leftVotes, result.rightVotes);
  const lo = Math.min(result.leftVotes, result.rightVotes);
  if (hi - lo === 1 && hi + lo >= 3 && winnerPlayer) {
    const spec = pickFreshLine(
      room.showState,
      [
        {
          key: "squeaker_1",
          tag: "Photo Finish",
          text: `${hi}–${lo}. Get the chains.`,
          speak: false,
          avatar: "marmalade"
        },
        {
          key: "squeaker_2",
          tag: "One Vote",
          text: `${winnerPlayer.name} snuck past by a single thumb.`,
          speak: false,
          avatar: "crisp"
        }
      ],
      rng
    );
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
    return false;
  }

  // 8. Heavy blowout (non-unanimous, >= 75% share with 4+ votes).
  const winShare = Math.max(result.leftShare, result.rightShare);
  if (winShare >= 0.75 && hi + lo >= 4 && winnerPlayer) {
    const spec = pickFreshLine(
      room.showState,
      [
        {
          key: "blowout_receipt",
          tag: "Landslide",
          text: "The other side received a receipt.",
          speak: false,
          avatar: "wisp"
        }
      ],
      rng
    );
    if (spec) commitMatchupRemark(room.showState, spec, room.phaseOccurrenceId, maxRemarks);
  }

  return false;
}

export function directScoreboardScene(
  room: RoomState,
  completedRound: 1 | 2,
  rng: () => number
): void {
  // Silent scoreboard gag for the first tracked fast writer (used once per episode).
  const speedKey = "scoreboard_speed_gag";
  const fastWriter = [...room.players]
    .filter((p) => !p.isBot && p.speedDemonCount > 0)
    .sort((a, b) => b.speedDemonCount - a.speedDemonCount)[0];

  if (fastWriter && !room.showState.usedLineKeys.includes(speedKey)) {
    room.showState.usedLineKeys.push(speedKey);
    room.showState.currentRemark = {
      id: `${room.phaseOccurrenceId}_${speedKey}`,
      tag: `${fastWriter.name} Speed Demon`,
      text: "Barnaby is still opening the document.",
      speak: false,
      speakerAvatar: "barnaby"
    };
  } else {
    room.showState.currentRemark = null;
  }

  const sponsors: readonly { caption: string; detail: string; avatar: AvatarId }[] = [
    {
      caption: "SPONSORED BY MARMALADE'S DISCOUNT AIRHORNS",
      detail: "For rooms that need 14% more chaos.",
      avatar: "marmalade"
    },
    {
      caption: "BROUGHT TO YOU BY WISP'S MIDNIGHT TEA",
      detail: "Zero caffeine, maximum judgment.",
      avatar: "wisp"
    },
    {
      caption: "STUDIO POWER PROVIDED BY CRISP'S TOASTER",
      detail: "Running hot since Round 1.",
      avatar: "crisp"
    }
  ];
  const pick = sponsors[Math.floor(rng() * sponsors.length)]!;
  room.showState.currentCrewGag = {
    id: `${room.phaseOccurrenceId}_sponsor_${completedRound}`,
    kind: "marmalade_sponsor",
    avatar: pick.avatar,
    caption: pick.caption,
    detail: pick.detail
  };
}

export function directRankedFinaleResultScene(
  room: RoomState,
  rankedFinale: RankedFinaleState,
  leadChanged: boolean
): void {
  const winners = room.players.filter((p) => rankedFinale.entries[p.id]?.isWinner);
  room.showState.currentCrewGag = null;

  if (winners.length > 1) {
    room.showState.currentRemark = {
      id: `${room.phaseOccurrenceId}_ll_tie`,
      tag: "Photo Finish",
      text: "We have one crown. Wardrobe has scissors.",
      speak: true,
      speakerAvatar: "marmalade"
    };
    return;
  }

  if (leadChanged) {
    room.showState.currentRemark = {
      id: `${room.phaseOccurrenceId}_ll_flip`,
      tag: "Plot Twist",
      text: "We printed the wrong winner's card.",
      speak: true,
      speakerAvatar: "boba"
    };
    return;
  }

  if (winners.length === 1) {
    room.showState.currentRemark = {
      id: `${room.phaseOccurrenceId}_ll_win`,
      tag: "Ranked Finale",
      text: `${winners[0]!.name} takes the finale crown.`,
      speak: true,
      speakerAvatar: "marmalade"
    };
    return;
  }

  room.showState.currentRemark = null;
}

export function directGameOverScene(room: RoomState): void {
  const sorted = [...room.players].sort((a, b) => b.score - a.score);
  const topScore = sorted[0]?.score ?? 0;
  const champs = sorted.filter((p) => p.score === topScore);
  room.showState.currentCrewGag = null;
  room.showState.currentRemark =
    champs.length > 1
      ? {
          id: `${room.phaseOccurrenceId}_tie_champs`,
          tag: "Co-Champions",
          text: `${champs.map((c) => c.name).join(" & ")} share the trophy. Wardrobe has scissors.`,
          speak: true,
          speakerAvatar: "marmalade"
        }
      : champs[0]
        ? {
            id: `${room.phaseOccurrenceId}_champ`,
            tag: "Champion",
            text: `${champs[0].name} wins Quip Dial with ${champs[0].score.toLocaleString()} points!`,
            speak: true,
            speakerAvatar: "marmalade"
          }
        : null;
}
