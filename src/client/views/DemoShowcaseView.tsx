import { useCallback, useEffect, useMemo, useState } from "react";
import { GAME_CONFIG } from "../../generated/config.js";
import { PROMPT_PACKS } from "../../generated/packs.js";
import { parseMatchupId, parsePlayerId, parseRoomCode } from "../../shared/ids.js";
import type { AvatarId, CharacterMood, ClientMessage, MusicLevel } from "../../shared/schemas.js";
import type { HostStateSnapshot, PublicPlayer } from "../../shared/types.js";
import { AvatarBadge } from "../components/AvatarBadge.js";
import { MusicIcon, PauseIcon, PlayIcon, SkipIcon } from "../components/Icons.js";
import { soundEngine } from "../lib/sound.js";
import { TvHostView } from "./TvHostView.js";

const ALL_DEMO_PLAYERS: PublicPlayer[] = [
  {
    id: parsePlayerId("demo_1"),
    name: "Daniel",
    avatar: "pip",
    isVip: true,
    isBot: false,
    connected: true,
    score: 2850,
    roundDelta: 1500,
    sweepCount: 2,
    rank: 1
  },
  {
    id: parsePlayerId("demo_2"),
    name: "Maya",
    avatar: "barnaby",
    isVip: false,
    isBot: false,
    connected: true,
    score: 2420,
    roundDelta: 420,
    sweepCount: 1,
    rank: 2
  },
  {
    id: parsePlayerId("demo_3"),
    name: "Jordan",
    avatar: "marmalade",
    isVip: false,
    isBot: false,
    connected: true,
    score: 1980,
    roundDelta: 780,
    sweepCount: 0,
    rank: 3
  },
  {
    id: parsePlayerId("demo_4"),
    name: "Sam",
    avatar: "wisp",
    isVip: false,
    isBot: false,
    connected: true,
    score: 1640,
    roundDelta: 640,
    sweepCount: 0,
    rank: 4
  },
  {
    id: parsePlayerId("demo_5"),
    name: "Chloe",
    avatar: "noodle",
    isVip: false,
    isBot: false,
    connected: true,
    score: 1320,
    roundDelta: 420,
    sweepCount: 0,
    rank: 5
  },
  {
    id: parsePlayerId("demo_6"),
    name: "Devon",
    avatar: "prickles",
    isVip: false,
    isBot: false,
    connected: true,
    score: 1190,
    roundDelta: 390,
    sweepCount: 0,
    rank: 6
  },
  {
    id: parsePlayerId("demo_7"),
    name: "Priya",
    avatar: "zorp",
    isVip: false,
    isBot: false,
    connected: true,
    score: 980,
    roundDelta: 280,
    sweepCount: 0,
    rank: 7
  },
  {
    id: parsePlayerId("demo_8"),
    name: "Marcus",
    avatar: "clank",
    isVip: false,
    isBot: false,
    connected: true,
    score: 760,
    roundDelta: 210,
    sweepCount: 0,
    rank: 8
  }
];

interface DemoSceneSpec {
  id: string;
  label: string;
  shortLabel: string;
  dwellMs: number;
  forceUrgent?: boolean;
  build: (now: number, musicLevel: MusicLevel, players: PublicPlayer[]) => HostStateSnapshot;
}

function makeBaseSnapshot(
  now: number,
  musicLevel: MusicLevel,
  players: PublicPlayer[],
  occId: string
): Omit<HostStateSnapshot, "phase"> {
  return {
    serverNow: now,
    roomCode: parseRoomCode("DEMO"),
    hostToken: "demo_host_token",
    occurrenceId: `${occId}_${now}`,
    phaseStartedAt: now,
    revealAt: null,
    episodeMood: "deadpan",
    hostRemark: null,
    crewGag: null,
    pendingReclaims: [],
    settings: {
      enabledPackIds: PROMPT_PACKS.map((p) => p.id),
      finalRoundMode: "ranked_finale",
      timerPreset: "standard",
      audienceVoting: true,
      contentFilter: "all"
    },
    packs: PROMPT_PACKS.map((pack) => ({
      id: pack.id,
      name: pack.name,
      subtitle: pack.subtitle,
      author: pack.author,
      standardCount: pack.standard.length,
      rankedFinaleCount: pack.rankedFinale.length,
      threeLineCount: pack.threeLine.length
    })),
    players,
    audienceCount: 4,
    musicLevel,
    paused: false,
    pauseRemainingMs: null,
    network: {
      joinUrl: "http://192.168.1.42:3456/join/DEMO",
      lanUrl: "http://192.168.1.42:3456/join/DEMO",
      publicUrl: null,
      publicBaseConfigured: false,
      canToggleTunnel: false,
      tunnelStatus: "off",
      tunnelError: null,
      qrUrl: "",
      roomCode: parseRoomCode("DEMO")
    }
  };
}

const DEMO_RANKED_FINALE_TEXTS = [
  "Frogs Buying Insurance",
  "Free Bread Inside",
  "Federal Bureau of Improv",
  "Fellas Baking Indoors",
  "Forever Borrowing Iguanas",
  "Feral Beavers Investigating",
  "Fancy Biscuits Incorporated",
  "Fourteen Burritos Immediately"
];

const CONTINUOUS_SHOWDOWN = {
  id: parseMatchupId("demo_showdown_1"),
  promptText: "Name a brand of jeans that would make you lie about where you got them.",
  packName: "Extended: Sol",
  leftText: "Dad's Divorce Denim",
  rightText: "Costco Executive Slacks"
};

const SWEEP_SHOWDOWN = {
  promptText: "The fine print on a free sunset.",
  winningAnswer: "The birds are billed separately."
};

const DEMO_SCENES: DemoSceneSpec[] = [
  {
    id: "lobby",
    label: "Lobby",
    shortLabel: "1. Lobby",
    dwellMs: 6000,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_lobby"),
      crewGag: {
        id: "demo_boba",
        kind: "boba_booth",
        avatar: "boba",
        caption: `${players.length} in the green room. Boba is ready on the switch.`
      },
      phase: { kind: "lobby" }
    })
  },
  {
    id: "round_intro",
    label: "Round Intro (2×)",
    shortLabel: "2. Intro",
    dwellMs: 4200,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_intro"),
      hostRemark: {
        id: "demo_intro_remark",
        tag: "Round 2",
        text: "Same studio, double the damage.",
        speak: false,
        speakerAvatar: "wisp"
      },
      phase: {
        kind: "round_intro",
        round: 2,
        label: "Round 2",
        multiplierLabel: "Double Points",
        subtitle: "Fresh matchups. Every vote is worth 2×.",
        endsAt: now + 60_000
      }
    })
  },
  {
    id: "writing_calm",
    label: "Writing (Calm)",
    shortLabel: "3. Writing",
    dwellMs: 5500,
    forceUrgent: false,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_write_calm"),
      crewGag: {
        id: "demo_writers",
        kind: "writers_gag",
        avatar: "barnaby",
        caption: "Writers' room is typing fast."
      },
      phase: {
        kind: "writing",
        round: 1,
        isThreeLine: false,
        endsAt: now + 48_000,
        progress: players.map((p, i) => ({
          playerId: p.id,
          doneCount: i < 2 ? 2 : i < players.length - 1 ? 1 : 0,
          totalCount: 2
        }))
      }
    })
  },
  {
    id: "writing_urgent",
    label: "Writing (Final Countdown)",
    shortLabel: "4. Urgent!",
    dwellMs: 5000,
    forceUrgent: true,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_write_urgent"),
      crewGag: {
        id: "demo_writers_crisp",
        kind: "writers_gag",
        avatar: "crisp",
        caption: "Crisp is watching the clock."
      },
      phase: {
        kind: "writing",
        round: 2,
        isThreeLine: false,
        endsAt: now + 8_500,
        progress: players.map((p, i) => ({
          playerId: p.id,
          doneCount: i < players.length - 2 ? 2 : 1,
          totalCount: 2
        }))
      }
    })
  },
  {
    id: "matchup_reveal",
    label: "Showdown Reveal",
    shortLabel: "5. Reveal",
    dwellMs: 4200,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_reveal"),
      phase: {
        kind: "matchup_reveal",
        round: 1,
        matchupIndex: 1,
        matchupTotal: players.length,
        endsAt: now + 12_000,
        matchup: {
          id: CONTINUOUS_SHOWDOWN.id,
          promptText: CONTINUOUS_SHOWDOWN.promptText,
          packName: CONTINUOUS_SHOWDOWN.packName,
          isThreeLine: false,
          leftText: CONTINUOUS_SHOWDOWN.leftText,
          rightText: CONTINUOUS_SHOWDOWN.rightText,
          leftUsedBackup: false,
          rightUsedBackup: false,
          leftTimedOut: false,
          rightTimedOut: false,
          revealedAuthors: false,
          leftAuthor: null,
          rightAuthor: null,
          totalEligibleVoters: Math.max(1, players.length - 2),
          votesCast: 0,
          audienceVotesCast: 0,
          result: null
        }
      }
    })
  },
  {
    id: "voting",
    label: "Showdown Voting",
    shortLabel: "6. Voting",
    dwellMs: 5500,
    forceUrgent: false,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_voting"),
      crewGag: {
        id: "demo_crisp_gasp",
        kind: "crisp_gasp",
        avatar: "crisp",
        caption: "Cast your vote. Eyes up when ON AIR turns gold."
      },
      phase: {
        kind: "voting",
        round: 1,
        matchupIndex: 1,
        matchupTotal: players.length,
        endsAt: now + 19_000,
        matchup: {
          id: CONTINUOUS_SHOWDOWN.id,
          promptText: CONTINUOUS_SHOWDOWN.promptText,
          packName: CONTINUOUS_SHOWDOWN.packName,
          isThreeLine: false,
          leftText: CONTINUOUS_SHOWDOWN.leftText,
          rightText: CONTINUOUS_SHOWDOWN.rightText,
          leftUsedBackup: false,
          rightUsedBackup: false,
          leftTimedOut: false,
          rightTimedOut: false,
          revealedAuthors: false,
          leftAuthor: null,
          rightAuthor: null,
          totalEligibleVoters: Math.max(1, players.length - 2),
          votesCast: Math.max(1, players.length - 3),
          audienceVotesCast: 4,
          result: null
        }
      }
    })
  },
  {
    id: "result_win",
    label: "Result: Winner + ON AIR Reveal",
    shortLabel: "7. Winner",
    dwellMs: 6500,
    build: (now, musicLevel, players) => {
      const voterPool = players.filter((_, idx) => idx !== 2 && idx !== 0);
      const splitIdx = Math.ceil(voterPool.length * 0.67);
      const leftVoters = voterPool.slice(0, splitIdx).map((p) => p.id);
      const rightVoters = voterPool.slice(splitIdx).map((p) => p.id);
      return {
        ...makeBaseSnapshot(now, musicLevel, players, "demo_res_win"),
        revealAt: now + 850,
        crewGag: {
          id: "demo_pip_underdog",
          kind: "pip_underdog",
          avatar: "pip",
          caption: `LEAD CHANGE · ${players[2]!.name}`,
          detail: "Pip swung the desk lamp toward the comeback."
        },
        hostRemark: {
          id: "demo_win_remark",
          tag: "Lead Change",
          text: `${players[2]!.name} just took a bite out of ${players[0]!.name}'s lead.`,
          speak: false,
          speakerAvatar: "pip"
        },
        phase: {
          kind: "matchup_result",
          round: 1,
          matchupIndex: 1,
          matchupTotal: players.length,
          endsAt: now + 60_000,
          matchup: {
            id: CONTINUOUS_SHOWDOWN.id,
            promptText: CONTINUOUS_SHOWDOWN.promptText,
            packName: CONTINUOUS_SHOWDOWN.packName,
            isThreeLine: false,
            leftText: CONTINUOUS_SHOWDOWN.leftText,
            rightText: CONTINUOUS_SHOWDOWN.rightText,
            leftUsedBackup: false,
            rightUsedBackup: false,
            leftTimedOut: false,
            rightTimedOut: false,
            revealedAuthors: true,
            leftAuthor: players[2]!,
            rightAuthor: players[0]!,
            totalEligibleVoters: voterPool.length,
            votesCast: voterPool.length,
            audienceVotesCast: 4,
            result: {
              isJinx: false,
              noContest: false,
              leftVotes: leftVoters.length,
              rightVotes: rightVoters.length,
              leftAudienceVotes: 3,
              rightAudienceVotes: 1,
              leftVoters,
              rightVoters,
              leftShare: 0.69,
              rightShare: 0.31,
              leftPoints: 690,
              rightPoints: 310,
              sweepSide: null,
              sweepBonusAwarded: 0
            }
          }
        }
      };
    }
  },
  {
    id: "result_sweep",
    label: "Result: SWEEP!",
    shortLabel: "8. Sweep!",
    dwellMs: 6500,
    build: (now, musicLevel, players) => {
      const voterPool = players.filter((_, idx) => idx !== 1 && idx !== 3);
      return {
        ...makeBaseSnapshot(now, musicLevel, players, "demo_res_quip"),
        revealAt: now + 850,
        hostRemark: {
          id: "demo_quip_remark",
          tag: "SWEEP",
          text: `${players[1]!.name} cleaned out the room. Unanimous.`,
          speak: false,
          speakerAvatar: "marmalade"
        },
        phase: {
          kind: "matchup_result",
          round: 2,
          matchupIndex: 3,
          matchupTotal: players.length,
          endsAt: now + 60_000,
          matchup: {
            id: parseMatchupId("demo_res_quip"),
            promptText: SWEEP_SHOWDOWN.promptText,
            packName: "House Pack",
            isThreeLine: false,
            leftText: SWEEP_SHOWDOWN.winningAnswer,
            rightText: "Some assembly required after dusk.",
            leftUsedBackup: false,
            rightUsedBackup: false,
            leftTimedOut: false,
            rightTimedOut: false,
            revealedAuthors: true,
            leftAuthor: players[1]!,
            rightAuthor: players[3]!,
            totalEligibleVoters: voterPool.length,
            votesCast: voterPool.length,
            audienceVotesCast: 4,
            result: {
              isJinx: false,
              noContest: false,
              leftVotes: voterPool.length,
              rightVotes: 0,
              leftAudienceVotes: 4,
              rightAudienceVotes: 0,
              leftVoters: voterPool.map((p) => p.id),
              rightVoters: [],
              leftShare: 1,
              rightShare: 0,
              leftPoints: 3000,
              rightPoints: 0,
              sweepSide: "left",
              sweepBonusAwarded: 1000
            }
          }
        }
      };
    }
  },
  {
    id: "result_jinx",
    label: "Result: JINX!",
    shortLabel: "9. Jinx!",
    dwellMs: 6000,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_res_jinx"),
      revealAt: now + 850,
      crewGag: {
        id: "demo_clank_jinx",
        kind: "clank_jinx",
        avatar: "clank",
        caption: "COPY 2 OF 2",
        detail: "Same brain, zero points."
      },
      hostRemark: {
        id: "demo_jinx_remark",
        tag: "JINX",
        text: "Clank flagged a duplicate filing. Nobody gets paid.",
        speak: false,
        speakerAvatar: "clank"
      },
      phase: {
        kind: "matchup_result",
        round: 1,
        matchupIndex: 2,
        matchupTotal: players.length,
        endsAt: now + 60_000,
        matchup: {
          id: parseMatchupId("demo_res_jinx"),
          promptText: "A deli lets you order your sandwich by emotion. What are you having?",
          packName: "House Pack",
          isThreeLine: false,
          leftText: "A medium grudge on rye",
          rightText: "A medium grudge on rye!",
          leftUsedBackup: false,
          rightUsedBackup: false,
          leftTimedOut: false,
          rightTimedOut: false,
          revealedAuthors: true,
          leftAuthor: players[2]!,
          rightAuthor: players[4]!,
          totalEligibleVoters: 3,
          votesCast: 0,
          audienceVotesCast: 0,
          result: {
            isJinx: true,
            noContest: false,
            leftVotes: 0,
            rightVotes: 0,
            leftAudienceVotes: 0,
            rightAudienceVotes: 0,
            leftVoters: [],
            rightVoters: [],
            leftShare: 0.5,
            rightShare: 0.5,
            leftPoints: 0,
            rightPoints: 0,
            sweepSide: null,
            sweepBonusAwarded: 0
          }
        }
      }
    })
  },
  {
    id: "three_line",
    label: "Three-Line Duel",
    shortLabel: "10. Three-Line Duel",
    dwellMs: 6000,
    forceUrgent: false,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_three_line"),
      phase: {
        kind: "voting",
        round: 3,
        matchupIndex: 0,
        matchupTotal: 2,
        endsAt: now + 22_000,
        matchup: {
          id: parseMatchupId("demo_three_line"),
          promptText: "Three items to buy together at Walmart at midnight to terrify the cashier.",
          packName: "Extended: Neon",
          isThreeLine: true,
          leftText: "A single banana / 40 pounds of Vaseline / Eye contact",
          leftParts: ["A single banana", "40 pounds of Vaseline", "Unbroken eye contact"],
          rightText: "A kiddie pool / 18 cans of beans / A tiny snorkel",
          rightParts: ["A kiddie pool", "18 cans of beans", "One tiny snorkel"],
          leftUsedBackup: false,
          rightUsedBackup: false,
          leftTimedOut: false,
          rightTimedOut: false,
          revealedAuthors: false,
          leftAuthor: null,
          rightAuthor: null,
          totalEligibleVoters: Math.max(1, players.length - 2),
          votesCast: 1,
          audienceVotesCast: 2,
          result: null
        }
      }
    })
  },
  {
    id: "scoreboard",
    label: "Scoreboard",
    shortLabel: "11. Scores",
    dwellMs: 6000,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_scoreboard"),
      crewGag: {
        id: "demo_sponsor",
        kind: "marmalade_sponsor",
        avatar: "marmalade",
        caption: "SPONSORED BY MARMALADE'S DISCOUNT AIRHORNS",
        detail: "For rooms that need 14% more chaos."
      },
      phase: {
        kind: "scoreboard",
        completedRound: 2,
        endsAt: now + 60_000
      }
    })
  },
  {
    id: "ranked_finale_writing",
    label: "Ranked Finale Writing",
    shortLabel: "12. Finale writing",
    dwellMs: 5500,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_finale_write"),
      phase: {
        kind: "ranked_finale_writing",
        kindTag: "acronym",
        acronym: "F.B.I.",
        promptText: "What does the F.B.I. actually stand for behind closed doors?",
        packName: "Extended: Neon",
        endsAt: now + 42_000,
        submittedPlayerIds: players.slice(0, Math.ceil(players.length * 0.6)).map((p) => p.id)
      }
    })
  },
  {
    id: "ranked_finale_voting",
    label: "Ranked Finale Voting",
    shortLabel: "13. Finale voting",
    dwellMs: 6500,
    forceUrgent: false,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_finale_vote"),
      phase: {
        kind: "ranked_finale_voting",
        kindTag: "acronym",
        acronym: "F.B.I.",
        promptText: "What does the F.B.I. actually stand for behind closed doors?",
        packName: "Extended: Neon",
        endsAt: now + 28_000,
        entries: players.map((p, idx) => ({
          entryKey: p.id,
          text: DEMO_RANKED_FINALE_TEXTS[idx % DEMO_RANKED_FINALE_TEXTS.length]!
        })),
        votedCount: Math.max(2, players.length - 2),
        totalEligibleVoters: players.length
      }
    })
  },
  {
    id: "ranked_finale_result",
    label: "Ranked Finale Result",
    shortLabel: "14. Medals",
    dwellMs: 7000,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_finale_res"),
      revealAt: now + 850,
      hostRemark: {
        id: "demo_finale_remark",
        tag: "Ranked Finale",
        text: `${players[0]!.name} takes the finale crown.`,
        speak: false,
        speakerAvatar: "marmalade"
      },
      phase: {
        kind: "ranked_finale_result",
        kindTag: "acronym",
        acronym: "F.B.I.",
        promptText: "What does the F.B.I. actually stand for behind closed doors?",
        packName: "Extended: Neon",
        endsAt: now + 60_000,
        entries: players.map((p, idx) => ({
          player: p,
          text: DEMO_RANKED_FINALE_TEXTS[idx % DEMO_RANKED_FINALE_TEXTS.length]!,
          usedBackupAnswer: idx === players.length - 1,
          timedOut: false,
          goldCount: idx === 0 ? 3 : idx === 1 ? 1 : 0,
          silverCount: idx === 0 ? 1 : idx === 1 ? 2 : idx === 2 ? 1 : 0,
          bronzeCount: idx === 2 ? 2 : idx === 3 ? 1 : 0,
          pointsEarned: Math.max(200, 2700 - idx * 350),
          isWinner: idx === 0
        }))
      }
    })
  },
  {
    id: "podium",
    label: "Final Podium",
    shortLabel: "15. Podium",
    dwellMs: 7500,
    build: (now, musicLevel, players) => ({
      ...makeBaseSnapshot(now, musicLevel, players, "demo_podium"),
      phase: {
        kind: "game_over",
        awards: [
          {
            id: "sharpest",
            title: "Sharpest Wit",
            subtitle: "Biggest single-prompt score",
            winnerId: players[1]!.id,
            winnerName: players[1]!.name,
            winnerAvatar: players[1]!.avatar,
            statLabel: "3,000 pts"
          },
          {
            id: "sweep",
            title: "Sweep Royalty",
            subtitle: "Most voting sweeps",
            winnerId: players[0]!.id,
            winnerName: players[0]!.name,
            winnerAvatar: players[0]!.avatar,
            statLabel: "2 sweeps"
          },
          {
            id: "speed",
            title: "Speed Demon",
            subtitle: "Fastest fingers in the room",
            winnerId: players[4]!.id,
            winnerName: players[4]!.name,
            winnerAvatar: players[4]!.avatar,
            statLabel: "2 lightning quips"
          }
        ],
        highlights: [
          {
            id: "h1",
            promptText: SWEEP_SHOWDOWN.promptText,
            quipText: SWEEP_SHOWDOWN.winningAnswer,
            authorName: players[1]!.name,
            authorAvatar: players[1]!.avatar,
            points: 3000,
            wasSweep: true
          },
          {
            id: "h2",
            promptText: "What does the F.B.I. actually stand for behind closed doors?",
            quipText: "Frogs Buying Insurance",
            authorName: players[0]!.name,
            authorAvatar: players[0]!.avatar,
            points: 2700,
            wasSweep: false
          },
          {
            id: "h3",
            promptText: "Name a brand of jeans that would make you lie about where you got them.",
            quipText: "Dad's Divorce Denim",
            authorName: players[2]!.name,
            authorAvatar: players[2]!.avatar,
            points: 1380,
            wasSweep: false
          }
        ]
      }
    })
  }
];

const ALL_MOODS: CharacterMood[] = ["idle", "happy", "thinking", "shocked"];

export function DemoShowcaseView({
  onExitDemo,
  onSwitchToPhone
}: {
  onExitDemo: () => void;
  onSwitchToPhone: () => void;
}) {
  const [sceneIdx, setSceneIdx] = useState(0);
  const [showCharacters, setShowCharacters] = useState(false);
  const [featuredAvatarId, setFeaturedAvatarId] = useState<AvatarId>("pip");
  const [stressEightPlayers, setStressEightPlayers] = useState(false);
  const [hideDock, setHideDock] = useState(false);
  const [autoTour, setAutoTour] = useState(false);
  const [musicLevel, setMusicLevel] = useState<MusicLevel>("on");
  const [sceneStamp, setSceneStamp] = useState(() => Date.now());
  const [nowPlaying, setNowPlaying] = useState<string | null>(null);

  const demoPlayers = useMemo(
    () => (stressEightPlayers ? ALL_DEMO_PLAYERS : ALL_DEMO_PLAYERS.slice(0, 5)),
    [stressEightPlayers]
  );

  const selectScene = useCallback((nextIdx: number) => {
    soundEngine.unlock();
    const wrapped = (nextIdx + DEMO_SCENES.length) % DEMO_SCENES.length;
    setShowCharacters(false);
    setSceneIdx(wrapped);
    setSceneStamp(Date.now());
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setNowPlaying(soundEngine.getNowPlayingLabel());
    }, 180);
    return () => clearTimeout(t);
  }, [sceneIdx, sceneStamp, musicLevel]);

  const activeScene = DEMO_SCENES[sceneIdx]!;

  // Per-scene dwell times for Auto-Tour
  useEffect(() => {
    if (!autoTour) return;
    const timer = setTimeout(() => {
      setShowCharacters(false);
      setSceneIdx((prev) => (prev + 1) % DEMO_SCENES.length);
      setSceneStamp(Date.now());
    }, activeScene.dwellMs);
    return () => clearTimeout(timer);
  }, [autoTour, sceneIdx, activeScene.dwellMs]);

  // Arrow keys to skip scenes, H to toggle Presentation Mode dock
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        selectScene(sceneIdx + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        selectScene(sceneIdx - 1);
      } else if (e.key === "h" || e.key === "H") {
        setHideDock((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sceneIdx, selectScene]);

  const snapshot = useMemo(
    () => activeScene.build(sceneStamp, musicLevel, demoPlayers),
    [activeScene, sceneStamp, musicLevel, demoPlayers]
  );

  const handleDemoCommand = useCallback(
    (msg: ClientMessage) => {
      if (msg.type === "host:set_music_level") {
        setMusicLevel(msg.level);
        soundEngine.setMusicLevel(msg.level);
      } else if (msg.type === "host:advance_phase" || msg.type === "host:start_game") {
        selectScene(sceneIdx + 1);
      } else if (msg.type === "host:play_again") {
        selectScene(0);
      }
    },
    [sceneIdx, selectScene]
  );

  const handleCrossfadeGroove = () => {
    const label = soundEngine.forceNextGroove();
    setNowPlaying(label);
  };

  const featuredMeta =
    GAME_CONFIG.avatars.find((a) => a.id === featuredAvatarId) ?? GAME_CONFIG.avatars[0]!;

  return (
    <div className={`relative min-h-dvh ${hideDock ? "" : "pb-28"}`}>
      {showCharacters ? (
        <div className="tv-stage min-h-dvh justify-between">
          <div className="max-w-5xl mx-auto w-full space-y-6 animate-deal">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <h1 className="font-display text-4xl font-extrabold">
                  {featuredMeta.label} · {featuredMeta.tagline}
                </h1>
                <p className="text-sm text-[var(--ink-secondary)] mt-1">
                  All 10 studio characters react live across 4 moods during writing, voting, wins, and Jinxes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCharacters(false)}
                className="px-4 py-2 rounded-full text-sm font-bold bg-[var(--ink-primary)] text-[var(--bg-surface)] cursor-pointer"
              >
                Back to Scene
              </button>
            </div>

            {/* Single-Focus Large 4-Mood Stage */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-5">
              {ALL_MOODS.map((mood) => (
                <div
                  key={mood}
                  className="surface-card p-6 flex flex-col items-center gap-4 text-center"
                >
                  <AvatarBadge
                    avatar={featuredAvatarId}
                    mood={mood}
                    size={136}
                    animated={mood === "happy" || mood === "idle"}
                  />
                  <div>
                    <div className="font-display text-xl font-extrabold capitalize">{mood}</div>
                    <div className="text-xs font-semibold text-[var(--ink-muted)] mt-0.5">
                      {mood === "idle"
                        ? "Lobby & waiting"
                        : mood === "thinking"
                          ? "Writing quips"
                          : mood === "happy"
                            ? "Locked in & winning"
                            : "Urgent or Jinxed"}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Cast Selector Strip */}
            <div className="grid grid-cols-5 sm:grid-cols-10 gap-2.5">
              {GAME_CONFIG.avatars.map((av) => {
                const id = av.id as AvatarId;
                const active = id === featuredAvatarId;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFeaturedAvatarId(id)}
                    className={`p-2 rounded-2xl flex flex-col items-center gap-1 border transition cursor-pointer ${
                      active
                        ? "bg-[var(--bg-surface)] border-[var(--ink-primary)] ring-2 ring-[var(--ink-primary)]"
                        : "bg-[var(--bg-surface)]/70 border-[var(--border-subtle)] opacity-80 hover:opacity-100"
                    }`}
                  >
                    <AvatarBadge avatar={id} mood={active ? "happy" : "idle"} size={48} />
                    <span className="text-xs font-bold truncate max-w-full">{av.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <TvHostView
          onSwitchToPhone={onSwitchToPhone}
          demoSnapshot={snapshot}
          onDemoCommand={handleDemoCommand}
          demoForceUrgent={activeScene.forceUrgent}
        />
      )}

      {hideDock ? (
        <button
          type="button"
          onClick={() => setHideDock(false)}
          className="fixed bottom-3 right-3 z-50 px-3 py-1.5 rounded-full text-xs font-bold bg-[#1A1816]/80 text-[#FAF7F0] opacity-40 hover:opacity-100 transition cursor-pointer"
        >
          Show Dock (H)
        </button>
      ) : (
        <nav
          aria-label="Demo scene switcher"
          className="fixed bottom-3 left-1/2 -translate-x-1/2 z-50 w-[min(96vw,1260px)] rounded-2xl bg-[#1A1816]/94 text-[#FAF7F0] shadow-[var(--shadow-lift)] backdrop-blur-md px-4 py-3 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-display text-xs font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[var(--accent-gold)] text-[#1A1816]">
                Demo Mode
              </span>
              <button
                type="button"
                onClick={() => selectScene(sceneIdx - 1)}
                className="px-3 py-1 rounded-full text-xs font-bold bg-white/12 hover:bg-white/22 transition cursor-pointer"
              >
                ← Prev
              </button>
              <span className="font-display text-sm font-bold px-1">
                {showCharacters
                  ? "Character Stage"
                  : `${sceneIdx + 1}/${DEMO_SCENES.length}: ${activeScene.label}`}
              </span>
              <button
                type="button"
                onClick={() => selectScene(sceneIdx + 1)}
                className="px-3 py-1 rounded-full text-xs font-bold bg-white/12 hover:bg-white/22 transition cursor-pointer"
              >
                Next →
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {nowPlaying && (
                <span className="font-code text-[11px] text-[#E6D9C2] hidden xl:inline">
                  ♪ {nowPlaying}
                </span>
              )}
              {!showCharacters &&
                (activeScene.id === "result_win" ||
                  activeScene.id === "result_sweep" ||
                  activeScene.id === "result_jinx" ||
                  activeScene.id === "ranked_finale_result" ||
                  activeScene.id === "scoreboard" ||
                  activeScene.id === "podium") && (
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.unlock();
                      setSceneStamp(Date.now());
                    }}
                    className="px-3 py-1 rounded-full text-xs font-bold bg-[#DF4334] text-white hover:brightness-110 transition cursor-pointer"
                  >
                    Replay Reveal
                  </button>
                )}
              <button
                type="button"
                onClick={() => {
                  setStressEightPlayers((prev) => !prev);
                  setSceneStamp(Date.now());
                }}
                className={`px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                  stressEightPlayers ? "bg-[#E6A112] text-[#1A1816]" : "bg-white/12 hover:bg-white/22"
                }`}
              >
                {stressEightPlayers ? "8 Players (Stress)" : "5 Players"}
              </button>
              <button
                type="button"
                onClick={handleCrossfadeGroove}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#2454C4] text-white hover:brightness-110 transition cursor-pointer"
              >
                <MusicIcon className="w-3.5 h-3.5" />
                <span>Swap Groove</span>
              </button>
              <button
                type="button"
                onClick={() => setAutoTour((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                  autoTour ? "bg-[#1A8D6C] text-white" : "bg-white/12 hover:bg-white/22"
                }`}
              >
                {autoTour ? <PauseIcon className="w-3 h-3" /> : <PlayIcon className="w-3 h-3" />}
                <span>{autoTour ? "Touring" : "Auto-Tour"}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCharacters((prev) => !prev)}
                className={`px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                  showCharacters ? "bg-[#DF4334] text-white" : "bg-white/12 hover:bg-white/22"
                }`}
              >
                Cast (10)
              </button>
              <button
                type="button"
                onClick={() => setHideDock(true)}
                className="px-2.5 py-1 rounded-full text-xs font-bold bg-white/12 hover:bg-white/22 transition cursor-pointer"
                title="Hide dock for clean 1080p presentation (H)"
              >
                Hide (H)
              </button>
              <button
                type="button"
                onClick={onExitDemo}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-white/12 hover:bg-white/22 transition cursor-pointer"
              >
                <SkipIcon className="w-3 h-3" />
                <span>Live Game</span>
              </button>
            </div>
          </div>

          {/* Clickable Scene Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {DEMO_SCENES.map((scene, idx) => {
              const active = !showCharacters && idx === sceneIdx;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => selectScene(idx)}
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                    active
                      ? "bg-[#FAF7F0] text-[#1A1816]"
                      : "bg-white/8 text-[#E6D9C2] hover:bg-white/18"
                  }`}
                >
                  {scene.shortLabel}
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
