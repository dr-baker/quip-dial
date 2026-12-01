import { z } from "zod";

export const TimerPresetSchema = z.enum(["standard", "relaxed", "quick"]);
export type TimerPreset = z.infer<typeof TimerPresetSchema>;

export const FinalRoundModeSchema = z.enum(["ranked_finale", "three_line"]);
export type FinalRoundMode = z.infer<typeof FinalRoundModeSchema>;

export const ContentFilterSchema = z.enum(["all", "pg13"]);
export type ContentFilter = z.infer<typeof ContentFilterSchema>;

export const EpisodeMoodSchema = z.enum(["deadpan", "sports_desk", "public_access"]);
export type EpisodeMood = z.infer<typeof EpisodeMoodSchema>;

export const CrewGagKindSchema = z.enum([
  "boba_booth",
  "writers_gag",
  "crisp_gasp",
  "clank_jinx",
  "pip_underdog",
  "marmalade_sponsor"
]);
export type CrewGagKind = z.infer<typeof CrewGagKindSchema>;

export const AvatarIdSchema = z.enum([
  "pip",
  "barnaby",
  "marmalade",
  "wisp",
  "prickles",
  "crisp",
  "zorp",
  "noodle",
  "clank",
  "boba"
]);
export type AvatarId = z.infer<typeof AvatarIdSchema>;

export const CharacterMoodSchema = z.enum(["idle", "happy", "thinking", "shocked"]);
export type CharacterMood = z.infer<typeof CharacterMoodSchema>;

export const TimerScheduleSchema = z.object({
  roundIntroMs: z.number().int().positive(),
  writingStandardMs: z.number().int().positive(),
  writingFinalMs: z.number().int().positive(),
  matchupRevealMs: z.number().int().positive(),
  votingStandardMs: z.number().int().positive(),
  votingFinalMs: z.number().int().positive(),
  matchupResultMs: z.number().int().positive(),
  specialResultMs: z.number().int().positive(),
  jinxResultMs: z.number().int().positive(),
  scoreboardMs: z.number().int().positive(),
  rankedFinaleResultMs: z.number().int().positive(),
  resultRevealDelayMs: z.number().int().nonnegative()
});

export const AvatarDefinitionSchema = z.object({
  id: AvatarIdSchema,
  label: z.string().min(1),
  tagline: z.string().min(1),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/)
});

export const GameConfigSchema = z.object({
  server: z.object({
    defaultPort: z.number().int().min(1024).max(65535),
    roomCodeLength: z.literal(4),
    roomCodeAlphabet: z.string().min(10),
    blockedRoomCodes: z.array(z.string().length(4)),
    maxRooms: z.number().int().positive(),
    idleRoomTtlMs: z.number().int().positive(),
    wsHeartbeatMs: z.number().int().positive(),
    wsLivenessIntervalMs: z.number().int().positive(),
    maxWsPayloadBytes: z.number().int().positive(),
    reclaimRequestTtlMs: z.number().int().positive()
  }),
  show: z.object({
    audienceVoteGraceMs: z.number().int().positive(),
    disconnectedWriteGraceMs: z.number().int().positive(),
    buzzerSaveThresholdMs: z.number().int().positive(),
    speedDemonThresholdMs: z.number().int().positive(),
    maxHostRemarksPerGame: z.number().int().nonnegative()
  }),
  players: z.object({
    minPlayers: z.number().int().min(3),
    maxPlayers: z.number().int().max(12),
    maxAudience: z.number().int().positive(),
    maxNameLength: z.number().int().min(4).max(32),
    maxAnswerLength: z.number().int().min(20).max(200),
    maxThreeLinePartLength: z.number().int().min(12).max(100)
  }),
  scoring: z.object({
    round1Pool: z.number().int().positive(),
    round2Pool: z.number().int().positive(),
    threeLinePool: z.number().int().positive(),
    round1SweepBonus: z.number().int().nonnegative(),
    round2SweepBonus: z.number().int().nonnegative(),
    threeLineSweepBonus: z.number().int().nonnegative(),
    minVotersForSweep: z.number().int().min(1),
    backupAnswerMultiplier: z.number().gt(0).lte(1),
    audienceVoteWeight: z.number().positive(),
    rankedFinaleMedalPoints: z.object({
      gold: z.number().int().positive(),
      silver: z.number().int().positive(),
      bronze: z.number().int().positive()
    }),
    rankedFinaleWinnerBonus: z.number().int().nonnegative()
  }),
  timers: z.object({
    standard: TimerScheduleSchema,
    relaxed: TimerScheduleSchema,
    quick: TimerScheduleSchema
  }),
  avatars: z.array(AvatarDefinitionSchema).min(8),
  bots: z.object({
    names: z.array(z.string().min(1)).min(4),
    writeDelayMinMs: z.number().int().positive(),
    writeDelayMaxMs: z.number().int().positive(),
    voteDelayMinMs: z.number().int().positive(),
    voteDelayMaxMs: z.number().int().positive()
  })
});

export type GameConfig = z.infer<typeof GameConfigSchema>;

export const StandardPromptSchema = z.object({
  id: z.string().min(2).max(64),
  text: z.string().min(6).max(160),
  spicy: z.boolean().optional(),
  backupAnswers: z.tuple([z.string().min(1).max(90), z.string().min(1).max(90)])
});

export const RankedFinalePromptSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string().min(2).max(64),
    kind: z.literal("acronym"),
    acronym: z.string().min(3).max(12),
    text: z.string().min(6).max(160),
    spicy: z.boolean().optional(),
    backupAnswers: z.tuple([z.string().min(1).max(90), z.string().min(1).max(90)])
  }),
  z.object({
    id: z.string().min(2).max(64),
    kind: z.literal("prompt"),
    text: z.string().min(6).max(160),
    spicy: z.boolean().optional(),
    backupAnswers: z.tuple([z.string().min(1).max(90), z.string().min(1).max(90)])
  })
]);

export const ThreeLinePromptSchema = z.object({
  id: z.string().min(2).max(64),
  text: z.string().min(6).max(160),
  spicy: z.boolean().optional(),
  backupAnswers: z.tuple([
    z.tuple([z.string().min(1).max(60), z.string().min(1).max(60), z.string().min(1).max(60)]),
    z.tuple([z.string().min(1).max(60), z.string().min(1).max(60), z.string().min(1).max(60)])
  ])
});

export const PromptPackSchema = z.object({
  id: z.string().min(2).max(48),
  name: z.string().min(2).max(64),
  subtitle: z.string().min(2).max(140),
  author: z.string().min(2).max(64),
  standard: z.array(StandardPromptSchema).min(16),
  rankedFinale: z.array(RankedFinalePromptSchema).min(4),
  threeLine: z.array(ThreeLinePromptSchema).min(4)
});

export type StandardPrompt = z.infer<typeof StandardPromptSchema>;
export type RankedFinalePrompt = z.infer<typeof RankedFinalePromptSchema>;
export type ThreeLinePrompt = z.infer<typeof ThreeLinePromptSchema>;
export type PromptPack = z.infer<typeof PromptPackSchema>;

export const RoomSettingsSchema = z.object({
  enabledPackIds: z.array(z.string().min(2)).min(1),
  finalRoundMode: FinalRoundModeSchema,
  timerPreset: TimerPresetSchema,
  audienceVoting: z.boolean(),
  contentFilter: ContentFilterSchema.default("all")
});
export type RoomSettings = z.infer<typeof RoomSettingsSchema>;

export const MedalRankSchema = z.enum(["gold", "silver", "bronze"]);
export type MedalRank = z.infer<typeof MedalRankSchema>;

export const ReactionKindSchema = z.enum(["laugh", "fire", "clap", "gasp"]);
export type ReactionKind = z.infer<typeof ReactionKindSchema>;

export const MusicLevelSchema = z.enum(["on", "low", "off"]);
export type MusicLevel = z.infer<typeof MusicLevelSchema>;

export const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("host:create_room"),
    settings: RoomSettingsSchema.optional()
  }),
  z.object({
    type: z.literal("host:attach_room"),
    roomCode: z.string(),
    hostToken: z.string()
  }),
  z.object({
    type: z.literal("host:update_settings"),
    settings: RoomSettingsSchema
  }),
  z.object({
    type: z.literal("host:start_game")
  }),
  z.object({
    type: z.literal("host:advance_phase")
  }),
  z.object({
    type: z.literal("host:toggle_pause")
  }),
  z.object({
    type: z.literal("host:extend_timer"),
    extraMs: z.number().int().min(5000).max(60000)
  }),
  z.object({
    type: z.literal("host:kick_player"),
    playerId: z.string()
  }),
  z.object({
    type: z.literal("host:add_bot")
  }),
  z.object({
    type: z.literal("host:remove_bot"),
    playerId: z.string()
  }),
  z.object({
    type: z.literal("host:play_again")
  }),
  z.object({
    type: z.literal("host:toggle_tunnel"),
    enabled: z.boolean()
  }),
  z.object({
    type: z.literal("host:set_music_level"),
    level: MusicLevelSchema
  }),
  z.object({
    type: z.literal("host:transfer_vip"),
    playerId: z.string()
  }),
  z.object({
    type: z.literal("host:approve_reclaim"),
    requestId: z.string()
  }),
  z.object({
    type: z.literal("host:deny_reclaim"),
    requestId: z.string()
  }),
  z.object({
    type: z.literal("watch:join"),
    roomCode: z.string()
  }),
  z.object({
    type: z.literal("player:join"),
    roomCode: z.string(),
    name: z.string().min(1).max(32),
    avatar: AvatarIdSchema,
    asAudience: z.boolean().optional()
  }),
  z.object({
    type: z.literal("player:reconnect"),
    roomCode: z.string(),
    playerId: z.string(),
    reconnectToken: z.string()
  }),
  z.object({
    type: z.literal("player:request_reclaim"),
    roomCode: z.string(),
    name: z.string().min(1).max(32)
  }),
  z.object({
    type: z.literal("player:cancel_reclaim"),
    requestId: z.string().min(1).max(64)
  }),
  z.object({
    type: z.literal("player:leave")
  }),
  z.object({
    type: z.literal("player:update_profile"),
    name: z.string().min(1).max(32).optional(),
    avatar: AvatarIdSchema.optional()
  }),
  z.object({
    type: z.literal("player:start_game")
  }),
  z.object({
    type: z.literal("player:advance_phase")
  }),
  z.object({
    type: z.literal("player:skip_bit"),
    occurrenceId: z.string().min(1).max(64)
  }),
  z.object({
    type: z.literal("player:toggle_pause")
  }),
  z.object({
    type: z.literal("player:extend_timer"),
    extraMs: z.number().int().min(5000).max(60000)
  }),
  z.object({
    type: z.literal("player:set_music_level"),
    level: MusicLevelSchema
  }),
  z.object({
    type: z.literal("player:play_again")
  }),
  z.object({
    type: z.literal("player:save_draft"),
    kind: z.enum(["standard", "three_line", "ranked_finale"]),
    matchupId: z.string().optional(),
    text: z.string().max(120).optional(),
    parts: z.tuple([z.string().max(60), z.string().max(60), z.string().max(60)]).optional()
  }),
  z.object({
    type: z.literal("player:submit_quip"),
    matchupId: z.string(),
    text: z.string().max(120),
    usedBackupAnswer: z.boolean().optional()
  }),
  z.object({
    type: z.literal("player:submit_three_line"),
    matchupId: z.string(),
    parts: z.tuple([z.string().max(60), z.string().max(60), z.string().max(60)]),
    usedBackupAnswer: z.boolean().optional()
  }),
  z.object({
    type: z.literal("player:submit_ranked_finale"),
    text: z.string().max(120),
    usedBackupAnswer: z.boolean().optional()
  }),
  z.object({
    type: z.literal("player:cast_vote"),
    matchupId: z.string(),
    side: z.enum(["left", "right"])
  }),
  z.object({
    type: z.literal("player:cast_ranked_finale_votes"),
    picks: z.object({
      gold: z.string(),
      silver: z.string().optional(),
      bronze: z.string().optional()
    })
  }),
  z.object({
    type: z.literal("player:react"),
    reaction: ReactionKindSchema
  }),
  z.object({
    type: z.literal("ping"),
    clientSentAt: z.number().optional()
  })
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;
