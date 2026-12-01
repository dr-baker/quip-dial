import type { MatchupId, PackId, PlayerId, PromptId, ReconnectToken, RoomCode } from "./ids.js";
import type {
  AvatarId,
  CrewGagKind,
  EpisodeMood,
  FinalRoundMode,
  MedalRank,
  MusicLevel,
  ReactionKind,
  RoomSettings
} from "./schemas.js";

export type RoundNumber = 1 | 2 | 3;

export type MatchupSide = "left" | "right";

export interface HostRemark {
  id: string;
  tag: string;
  text: string;
  speak: boolean;
  speakerAvatar: AvatarId;
}

export interface CrewGag {
  id: string;
  kind: CrewGagKind;
  avatar: AvatarId;
  caption: string;
  detail?: string;
  targetSide?: MatchupSide;
}

export interface PendingReclaimRequest {
  requestId: string;
  confirmCode: string;
  playerId: PlayerId;
  playerName: string;
  playerAvatar: AvatarId;
  requestedAt: number;
}

export interface PlayerDraft {
  text?: string;
  parts?: [string, string, string];
  updatedAt: number;
}

export interface ShowDirectorState {
  episodeMood: EpisodeMood;
  remarksUsed: number;
  spokenRemarksUsed: number;
  usedLineKeys: string[];
  currentRemark: HostRemark | null;
  currentCrewGag: CrewGag | null;
}

export interface PlayerRecord {
  id: PlayerId;
  name: string;
  avatar: AvatarId;
  isVip: boolean;
  isBot: boolean;
  connected: boolean;
  disconnectedAt: number | null;
  kicked: boolean;
  score: number;
  roundDelta: number;
  sweepCount: number;
  backupAnswerCount: number;
  bestMatchupPoints: number;
  speedDemonCount: number;
  buzzerSaveCount: number;
  reconnectToken: ReconnectToken;
}

export interface AudienceRecord {
  id: PlayerId;
  name: string;
  avatar: AvatarId;
  connected: boolean;
  disconnectedAt: number | null;
  reconnectToken: ReconnectToken;
}

export interface QuipEntry {
  playerId: PlayerId;
  text: string;
  parts?: [string, string, string];
  usedBackupAnswer: boolean;
  timedOut: boolean;
  submittedAt?: number;
}

export interface MatchupResultSummary {
  isJinx: boolean;
  noContest: boolean;
  leftVotes: number;
  rightVotes: number;
  leftAudienceVotes: number;
  rightAudienceVotes: number;
  leftVoters: PlayerId[];
  rightVoters: PlayerId[];
  leftShare: number;
  rightShare: number;
  leftPoints: number;
  rightPoints: number;
  sweepSide: MatchupSide | null;
  sweepBonusAwarded: number;
}

export interface HeadToHeadMatchup {
  id: MatchupId;
  round: 1 | 2 | 3;
  isThreeLine: boolean;
  promptId: PromptId;
  packId: PackId;
  promptText: string;
  backupAnswers: [string, string];
  threeLineBackupAnswers?: [[string, string, string], [string, string, string]];
  leftPlayerId: PlayerId;
  rightPlayerId: PlayerId;
  leftEntry: QuipEntry | null;
  rightEntry: QuipEntry | null;
  votes: Record<string, MatchupSide>;
  audienceVotes: Record<string, MatchupSide>;
  result: MatchupResultSummary | null;
}

export interface RankedFinaleEntry {
  playerId: PlayerId;
  text: string;
  usedBackupAnswer: boolean;
  timedOut: boolean;
  goldCount: number;
  silverCount: number;
  bronzeCount: number;
  pointsEarned: number;
  isWinner: boolean;
}

export interface RankedFinaleState {
  promptId: PromptId;
  packId: PackId;
  kind: "acronym" | "prompt";
  acronym?: string;
  promptText: string;
  backupAnswers: [string, string];
  entries: Record<string, RankedFinaleEntry>;
  displayOrder: PlayerId[];
  ballots: Record<string, { gold: PlayerId; silver?: PlayerId; bronze?: PlayerId }>;
  audienceBallots: Record<string, { gold: PlayerId; silver?: PlayerId; bronze?: PlayerId }>;
}

export interface AwardItem {
  id: string;
  title: string;
  subtitle: string;
  winnerId: PlayerId;
  winnerName: string;
  winnerAvatar: AvatarId;
  statLabel: string;
}

export interface QuipHighlight {
  id: string;
  promptText: string;
  quipText: string;
  authorName: string;
  authorAvatar: AvatarId;
  points: number;
  wasSweep: boolean;
}

export type GamePhase =
  | { kind: "lobby" }
  | {
      kind: "round_intro";
      round: RoundNumber;
      label: string;
      multiplierLabel: string;
      subtitle: string;
      endsAt: number;
    }
  | {
      kind: "writing";
      round: 1 | 2 | 3;
      isThreeLine: boolean;
      matchups: HeadToHeadMatchup[];
      endsAt: number;
    }
  | {
      kind: "matchup_reveal";
      round: 1 | 2 | 3;
      isThreeLine: boolean;
      matchups: HeadToHeadMatchup[];
      activeIndex: number;
      endsAt: number;
    }
  | {
      kind: "voting";
      round: 1 | 2 | 3;
      isThreeLine: boolean;
      matchups: HeadToHeadMatchup[];
      activeIndex: number;
      endsAt: number;
    }
  | {
      kind: "matchup_result";
      round: 1 | 2 | 3;
      isThreeLine: boolean;
      matchups: HeadToHeadMatchup[];
      activeIndex: number;
      endsAt: number;
    }
  | {
      kind: "scoreboard";
      completedRound: 1 | 2;
      endsAt: number;
    }
  | {
      kind: "ranked_finale_writing";
      rankedFinale: RankedFinaleState;
      endsAt: number;
    }
  | {
      kind: "ranked_finale_voting";
      rankedFinale: RankedFinaleState;
      endsAt: number;
    }
  | {
      kind: "ranked_finale_result";
      rankedFinale: RankedFinaleState;
      endsAt: number;
    }
  | {
      kind: "game_over";
      awards: AwardItem[];
      highlights: QuipHighlight[];
    };

export interface RoomState {
  code: RoomCode;
  hostToken: string;
  settings: RoomSettings;
  players: PlayerRecord[];
  audience: AudienceRecord[];
  usedPromptIds: string[];
  round1Pairs: Array<[PlayerId, PlayerId]>;
  drafts: Record<string, PlayerDraft>;
  highlights: QuipHighlight[];
  phase: GamePhase;
  occurrenceCounter: number;
  phaseOccurrenceId: string;
  phaseStartedAt: number;
  phaseRevealAt: number | null;
  showState: ShowDirectorState;
  musicLevel: MusicLevel;
  paused: boolean;
  pauseRemainingMs: number | null;
  pauseRevealRemainingMs: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface PackSummary {
  id: string;
  name: string;
  subtitle: string;
  author: string;
  standardCount: number;
  rankedFinaleCount: number;
  threeLineCount: number;
}

export interface PublicPlayer {
  id: PlayerId;
  name: string;
  avatar: AvatarId;
  isVip: boolean;
  isBot: boolean;
  connected: boolean;
  score: number;
  roundDelta: number;
  sweepCount: number;
  rank?: number;
}

export interface NetworkJoinInfo {
  joinUrl: string;
  lanUrl: string;
  publicUrl: string | null;
  publicBaseConfigured: boolean;
  canToggleTunnel: boolean;
  tunnelStatus: "off" | "starting" | "active" | "error";
  tunnelError: string | null;
  qrUrl: string;
  roomCode: RoomCode;
}

export interface HostMatchupPublic {
  id: MatchupId;
  promptText: string;
  packName: string;
  isThreeLine: boolean;
  leftText: string | null;
  leftParts?: [string, string, string];
  rightText: string | null;
  rightParts?: [string, string, string];
  leftUsedBackup: boolean;
  rightUsedBackup: boolean;
  leftTimedOut: boolean;
  rightTimedOut: boolean;
  revealedAuthors: boolean;
  leftAuthor: PublicPlayer | null;
  rightAuthor: PublicPlayer | null;
  totalEligibleVoters: number;
  votesCast: number;
  audienceVotesCast: number;
  result: MatchupResultSummary | null;
}

export type HostPhaseView =
  | { kind: "lobby" }
  | {
      kind: "round_intro";
      round: RoundNumber;
      label: string;
      multiplierLabel: string;
      subtitle: string;
      endsAt: number;
    }
  | {
      kind: "writing";
      round: 1 | 2 | 3;
      isThreeLine: boolean;
      endsAt: number;
      progress: Array<{
        playerId: PlayerId;
        doneCount: number;
        totalCount: number;
      }>;
    }
  | {
      kind: "matchup_reveal";
      round: 1 | 2 | 3;
      matchupIndex: number;
      matchupTotal: number;
      matchup: HostMatchupPublic;
      endsAt: number;
    }
  | {
      kind: "voting";
      round: 1 | 2 | 3;
      matchupIndex: number;
      matchupTotal: number;
      matchup: HostMatchupPublic;
      endsAt: number;
    }
  | {
      kind: "matchup_result";
      round: 1 | 2 | 3;
      matchupIndex: number;
      matchupTotal: number;
      matchup: HostMatchupPublic;
      endsAt: number;
    }
  | {
      kind: "scoreboard";
      completedRound: 1 | 2;
      endsAt: number;
    }
  | {
      kind: "ranked_finale_writing";
      kindTag: "acronym" | "prompt";
      acronym?: string;
      promptText: string;
      packName: string;
      endsAt: number;
      submittedPlayerIds: PlayerId[];
    }
  | {
      kind: "ranked_finale_voting";
      kindTag: "acronym" | "prompt";
      acronym?: string;
      promptText: string;
      packName: string;
      endsAt: number;
      entries: Array<{
        entryKey: PlayerId;
        text: string;
      }>;
      votedCount: number;
      totalEligibleVoters: number;
    }
  | {
      kind: "ranked_finale_result";
      kindTag: "acronym" | "prompt";
      acronym?: string;
      promptText: string;
      packName: string;
      endsAt: number;
      entries: Array<{
        player: PublicPlayer;
        text: string;
        usedBackupAnswer: boolean;
        timedOut: boolean;
        goldCount: number;
        silverCount: number;
        bronzeCount: number;
        pointsEarned: number;
        isWinner: boolean;
      }>;
    }
  | {
      kind: "game_over";
      awards: AwardItem[];
      highlights: QuipHighlight[];
    };

export interface HostStateSnapshot {
  serverNow: number;
  roomCode: RoomCode;
  hostToken: string;
  isWatchOnly?: boolean;
  occurrenceId: string;
  phaseStartedAt: number;
  revealAt: number | null;
  episodeMood: EpisodeMood;
  hostRemark: HostRemark | null;
  crewGag: CrewGag | null;
  pendingReclaims: PendingReclaimRequest[];
  settings: RoomSettings;
  packs: PackSummary[];
  players: PublicPlayer[];
  audienceCount: number;
  musicLevel: MusicLevel;
  paused: boolean;
  pauseRemainingMs: number | null;
  network: NetworkJoinInfo;
  phase: HostPhaseView;
}

export interface PlayerPromptTask {
  matchupId: MatchupId;
  promptText: string;
  isThreeLine: boolean;
  backupAnswerPreview: string;
  threeLineBackupPreview?: [string, string, string];
  savedDraft?: string;
  savedParts?: [string, string, string];
}

export type PlayerPhaseView =
  | {
      kind: "lobby";
      canStart: boolean;
      minPlayers: number;
      playerCount: number;
      takenAvatars: AvatarId[];
    }
  | { kind: "round_intro"; round: RoundNumber; label: string; subtitle: string }
  | {
      kind: "writing";
      round: 1 | 2 | 3;
      isThreeLine: boolean;
      endsAt: number;
      pendingTasks: PlayerPromptTask[];
      completedCount: number;
      totalCount: number;
    }
  | {
      kind: "matchup_watch";
      role: "author" | "reveal_wait" | "result_wait";
      promptText: string;
      headline: string;
      subline: string;
      postRevealHeadline?: string;
      postRevealSubline?: string;
      didVote?: boolean;
    }
  | {
      kind: "voting";
      matchupId: MatchupId;
      promptText: string;
      isThreeLine: boolean;
      leftText: string;
      leftParts?: [string, string, string];
      rightText: string;
      rightParts?: [string, string, string];
      endsAt: number;
      votedSide: MatchupSide | null;
    }
  | { kind: "scoreboard"; completedRound: 1 | 2; rank: number; score: number }
  | {
      kind: "ranked_finale_writing";
      kindTag: "acronym" | "prompt";
      acronym?: string;
      promptText: string;
      backupAnswerPreview: string;
      savedDraft?: string;
      submitted: boolean;
      endsAt: number;
    }
  | {
      kind: "ranked_finale_voting";
      promptText: string;
      endsAt: number;
      medalsRequired: number;
      options: Array<{
        entryKey: PlayerId;
        text: string;
      }>;
      submittedPicks: Partial<Record<MedalRank, PlayerId>> | null;
    }
  | {
      kind: "ranked_finale_result";
      headline: string;
      postRevealHeadline?: string;
      pointsEarned: number;
      revealAt: number | null;
      didVote?: boolean;
    }
  | {
      kind: "game_over";
      rank: number;
      score: number;
      winnerName: string;
    };

export interface PlayerStateSnapshot {
  serverNow: number;
  roomCode: RoomCode;
  occurrenceId: string;
  phaseStartedAt: number;
  revealAt: number | null;
  canSkipBit: boolean;
  self: {
    id: PlayerId;
    name: string;
    avatar: AvatarId;
    isVip: boolean;
    isAudience: boolean;
    score: number;
    reconnectToken: ReconnectToken;
  };
  finalRoundMode: FinalRoundMode;
  timerPreset: "standard" | "relaxed" | "quick";
  musicLevel: MusicLevel;
  paused: boolean;
  pauseRemainingMs: number | null;
  phase: PlayerPhaseView;
}

export type ServerMessage =
  | { type: "host:state"; state: HostStateSnapshot }
  | { type: "player:state"; state: PlayerStateSnapshot }
  | {
      type: "host:reaction";
      reaction: ReactionKind;
      senderName: string;
      senderAvatar: AvatarId;
      id: string;
    }
  | { type: "reclaim:pending"; requestId: string; confirmCode: string; playerName: string }
  | { type: "reclaim:denied"; reason: string }
  | { type: "error"; code: string; message: string }
  | { type: "kicked"; reason: string }
  | { type: "pong"; serverNow: number; clientSentAt?: number };
