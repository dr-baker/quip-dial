import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GAME_CONFIG } from "../../generated/config.js";
import type {
  AvatarId,
  CharacterMood,
  ClientMessage,
  ContentFilter,
  FinalRoundMode,
  MusicLevel,
  ReactionKind,
  TimerPreset
} from "../../shared/schemas.js";
import type {
  CrewGag,
  HostRemark,
  HostStateSnapshot,
  PublicPlayer,
  ServerMessage
} from "../../shared/types.js";
import { AvatarBadge } from "../components/AvatarBadge.js";
import { ConfettiBurst } from "../components/ConfettiBurst.js";
import {
  CrewStageCutout,
  CrewVignetteChip,
  HostRemarkBanner,
  OnAirLamp
} from "../components/CrewOverlay.js";
import {
  BotIcon,
  CastIcon,
  CheckIcon,
  CloseIcon,
  CrownIcon,
  FullscreenIcon,
  GlobeIcon,
  MicIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ReactionIcon,
  SkipIcon,
  TrophyIcon,
  VolumeIcon
} from "../components/Icons.js";
import { RollingNumber } from "../components/RollingNumber.js";
import { StageBackdrop, type StageRevealOutcome } from "../components/StageBackdrop.js";
import { TimerBar } from "../components/TimerBar.js";
import { soundEngine, type MusicCueRequest } from "../lib/sound.js";
import { usePartySocket } from "../lib/ws-client.js";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const HOST_SESSION_KEY = "quip_dial_host_session";

interface StoredHostSession {
  roomCode: string;
  hostToken: string;
}

interface FloatingReaction {
  id: string;
  reaction: ReactionKind;
  senderName: string;
  senderAvatar: AvatarId;
  offsetX: number;
}

function loadHostSession(): StoredHostSession | null {
  try {
    const raw = sessionStorage.getItem(HOST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredHostSession>;
    if (typeof parsed.roomCode === "string" && typeof parsed.hostToken === "string") {
      return { roomCode: parsed.roomCode, hostToken: parsed.hostToken };
    }
    return null;
  } catch {
    return null;
  }
}

function saveHostSession(session: StoredHostSession | null): void {
  try {
    if (!session) sessionStorage.removeItem(HOST_SESSION_KEY);
    else sessionStorage.setItem(HOST_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors.
  }
}

function getPhaseTotalDurationMs(state: HostStateSnapshot): number {
  const schedule = GAME_CONFIG.timers[state.settings.timerPreset];
  switch (state.phase.kind) {
    case "round_intro":
      return schedule.roundIntroMs;
    case "writing":
      return state.phase.isThreeLine ? schedule.writingFinalMs : schedule.writingStandardMs;
    case "matchup_reveal":
      return schedule.matchupRevealMs;
    case "voting":
      return schedule.votingStandardMs;
    case "matchup_result": {
      const res = state.phase.matchup.result;
      if (res?.isJinx) return schedule.jinxResultMs;
      if (res?.sweepSide || state.crewGag?.kind === "pip_underdog") {
        return schedule.specialResultMs;
      }
      return schedule.matchupResultMs;
    }
    case "scoreboard":
      return schedule.scoreboardMs;
    case "ranked_finale_writing":
      return schedule.writingFinalMs;
    case "ranked_finale_voting":
      return schedule.votingFinalMs;
    case "ranked_finale_result":
      return schedule.rankedFinaleResultMs;
    default:
      return 10000;
  }
}

function resolveMusicCue(
  state: HostStateSnapshot,
  prevPhaseKind: HostStateSnapshot["phase"]["kind"] | null,
  isUrgent: boolean,
  isResultRevealed: boolean
): MusicCueRequest {
  if (state.paused) {
    return { track: "none", energy: "calm" };
  }
  const kind = state.phase.kind;
  switch (kind) {
    case "lobby":
      return {
        track: "lobby",
        energy: "calm",
        transition: prevPhaseKind === "game_over" ? "masked" : "quantized",
        maskStinger: "swoosh"
      };
    case "round_intro":
      return {
        track: "result",
        energy: "lively",
        transition: prevPhaseKind === "lobby" ? "masked" : "quantized",
        maskStinger: "none"
      };
    case "writing":
      return {
        track: "writing",
        energy: isUrgent ? "tense" : "lively",
        urgent: isUrgent,
        transition: prevPhaseKind === "writing" ? "layer" : "quantized"
      };
    case "matchup_reveal":
      return {
        track: "voting",
        energy: "calm",
        transition: prevPhaseKind === "matchup_result" ? "quantized" : "masked",
        maskStinger: "swoosh"
      };
    case "voting":
      return {
        track: "voting",
        energy: isUrgent ? "tense" : "lively",
        urgent: isUrgent,
        transition:
          prevPhaseKind === "matchup_reveal" || prevPhaseKind === "voting" ? "layer" : "quantized"
      };
    case "matchup_result": {
      if (!isResultRevealed) {
        // Keep the current voting groove through the 850ms ON AIR hold while playDrumroll ducks -6 dB
        return {
          track: "voting",
          energy: "lively",
          transition: "layer"
        };
      }
      const res = state.phase.matchup.result;
      const isSweep = Boolean(res?.sweepSide);
      return {
        track: "result",
        energy: isSweep ? "climax" : "cooldown",
        transition: "masked",
        maskStinger: "none"
      };
    }
    case "scoreboard":
      return {
        track: "result",
        energy: "cooldown",
        transition: prevPhaseKind === "matchup_result" ? "layer" : "quantized"
      };
    case "ranked_finale_writing":
      return {
        track: "ranked_finale",
        energy: isUrgent ? "tense" : "lively",
        urgent: isUrgent,
        transition: prevPhaseKind === "ranked_finale_writing" ? "layer" : "quantized"
      };
    case "ranked_finale_voting":
      return {
        track: "ranked_finale",
        energy: isUrgent ? "tense" : "lively",
        urgent: isUrgent,
        transition:
          prevPhaseKind === "ranked_finale_writing" || prevPhaseKind === "ranked_finale_voting"
            ? "layer"
            : "quantized"
      };
    case "ranked_finale_result":
      if (!isResultRevealed) {
        return {
          track: "ranked_finale",
          energy: "lively",
          transition: "layer"
        };
      }
      return {
        track: "result",
        energy: "cooldown",
        transition: "masked",
        maskStinger: "none"
      };
    case "game_over":
      return {
        track: "podium",
        energy: "climax",
        transition: "masked",
        maskStinger: "none"
      };
  }
}

function ScoreboardStage({
  occurrenceId,
  completedRound,
  players,
  crewGag,
  hostRemark,
  endsAt,
  totalMs,
  serverOffsetMs,
  paused,
  pauseRemainingMs
}: {
  occurrenceId: string;
  completedRound: number;
  players: PublicPlayer[];
  crewGag: CrewGag | null;
  hostRemark: HostRemark | null;
  endsAt: number;
  totalMs: number;
  serverOffsetMs: number;
  paused: boolean;
  pauseRemainingMs: number | null;
}) {
  const hasPreRoundScores = useMemo(
    () => players.some((p) => p.score - p.roundDelta > 0),
    [players]
  );

  const preRoundOrder = useMemo(
    () =>
      [...players].sort(
        (a, b) => b.score - b.roundDelta - (a.score - a.roundDelta) || b.score - a.score
      ),
    [players]
  );

  const [settledOccId, setSettledOccId] = useState<string | null>(() =>
    !hasPreRoundScores || prefersReducedMotion() ? occurrenceId : null
  );
  const isSettled = !hasPreRoundScores || prefersReducedMotion() || settledOccId === occurrenceId;

  const rowElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());

  useEffect(() => {
    if (!hasPreRoundScores || prefersReducedMotion()) {
      setSettledOccId(occurrenceId);
      return;
    }
    setSettledOccId(null);
    const timer = setTimeout(() => {
      const rects = new Map<string, DOMRect>();
      for (const [id, el] of rowElsRef.current.entries()) {
        rects.set(id, el.getBoundingClientRect());
      }
      prevRectsRef.current = rects;
      setSettledOccId(occurrenceId);
    }, 680);
    return () => clearTimeout(timer);
  }, [occurrenceId, hasPreRoundScores]);

  useLayoutEffect(() => {
    if (!isSettled || prevRectsRef.current.size === 0) return;
    const prevRects = prevRectsRef.current;
    prevRectsRef.current = new Map();

    const moved: HTMLDivElement[] = [];
    for (const [id, el] of rowElsRef.current.entries()) {
      const prev = prevRects.get(id);
      if (!prev) continue;
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        el.style.transition = "none";
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        moved.push(el);
      }
    }

    if (moved.length === 0) return;
    const raf = requestAnimationFrame(() => {
      for (const el of moved) {
        el.style.transition = "transform 250ms cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.transform = "translate3d(0, 0, 0)";
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isSettled, occurrenceId]);

  const orderedPlayers = isSettled ? players : preRoundOrder;
  const leaderScore = Math.max(1, players[0]?.score ?? 1);
  const tickPlayerId = players[0]?.id ?? null;

  return (
    <div className="max-w-5xl w-full mx-auto space-y-4 animate-deal">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl xl:text-5xl font-extrabold">
            Standings after Round {completedRound}
          </h1>
          <span className="text-base font-bold text-[var(--ink-secondary)]">
            Up next: {completedRound === 1 ? "Round 2 (2×)" : "Final Round"}
          </span>
        </div>
        <CrewVignetteChip gag={crewGag} />
      </div>

      <div
        className={
          orderedPlayers.length > 5 ? "grid grid-cols-1 md:grid-cols-2 gap-3" : "space-y-3"
        }
      >
        {orderedPlayers.map((player, index) => {
          const finalRank = player.rank ?? index + 1;
          const displayRank = isSettled ? finalRank : index + 1;
          const isCrownLeader = isSettled && finalRank === 1;
          const widthPct = Math.max(8, Math.round((player.score / leaderScore) * 100));
          return (
            <div
              key={player.id}
              ref={(el) => {
                if (el) rowElsRef.current.set(player.id, el);
                else rowElsRef.current.delete(player.id);
              }}
              className={`paper-card px-5 py-3.5 flex items-center gap-4 relative ${
                isCrownLeader ? "border-[var(--accent-gold)]" : ""
              }`}
            >
              <span className="font-code text-xl font-extrabold text-[var(--ink-muted)] w-8 shrink-0 tabular-nums">
                #{displayRank}
              </span>
              <div className="relative shrink-0">
                <AvatarBadge
                  avatar={player.avatar}
                  mood={isCrownLeader ? "happy" : "idle"}
                  size={orderedPlayers.length > 5 ? 46 : 52}
                  animated={isCrownLeader}
                />
                {isCrownLeader && (
                  <span
                    className="animate-score-pop absolute -top-2 -right-2 w-6 h-6 rounded-full bg-[var(--accent-gold)] text-[#1A1816] border border-[#1A1816] flex items-center justify-center shadow-xs"
                    aria-label="Current leader"
                  >
                    <CrownIcon className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-display text-xl xl:text-2xl font-extrabold truncate">
                    {player.name}
                  </span>
                  <div className="flex items-baseline gap-2.5 shrink-0">
                    {player.roundDelta > 0 && (
                      <span className="animate-score-pop font-code text-sm font-extrabold px-2.5 py-0.5 rounded-full bg-[var(--accent-mint-soft)] text-[var(--accent-mint)] tabular-nums">
                        +{player.roundDelta.toLocaleString()}
                      </span>
                    )}
                    <RollingNumber
                      from={Math.max(0, player.score - player.roundDelta)}
                      value={player.score}
                      durationMs={650}
                      playTicks={player.id === tickPlayerId}
                      className="font-code text-2xl xl:text-3xl font-extrabold tabular-nums min-w-[5ch] text-right"
                    />
                  </div>
                </div>
                <div className="mt-2 h-2.5 rounded-full bg-[var(--bg-surface-muted)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-[width] duration-500 ease-out"
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: isCrownLeader
                        ? "var(--accent-gold)"
                        : "var(--ink-primary)"
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {hostRemark && (
        <div className="flex justify-center">
          <HostRemarkBanner remark={hostRemark} />
        </div>
      )}

      <div className="flex justify-center pt-1">
        <TimerBar
          endsAt={endsAt}
          totalMs={totalMs}
          serverOffsetMs={serverOffsetMs}
          paused={paused}
          pauseRemainingMs={pauseRemainingMs}
          occurrenceKey={occurrenceId}
          tvLarge
        />
      </div>
    </div>
  );
}

const NEXT_MUSIC_LEVEL: Record<MusicLevel, MusicLevel> = {
  on: "low",
  low: "off",
  off: "on"
};

export function TvHostView({
  onSwitchToPhone,
  watchRoomCode,
  demoSnapshot,
  onDemoCommand,
  demoForceUrgent
}: {
  onSwitchToPhone: () => void;
  watchRoomCode?: string;
  demoSnapshot?: HostStateSnapshot;
  onDemoCommand?: (msg: ClientMessage) => void;
  demoForceUrgent?: boolean;
}) {
  const isDemoMode = Boolean(demoSnapshot);
  const [liveSnapshot, setLiveSnapshot] = useState<HostStateSnapshot | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(() => soundEngine.isUnlocked());
  const [isTimerUrgent, setIsTimerUrgent] = useState(false);
  const [showHostMenu, setShowHostMenu] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedWatchUrl, setCopiedWatchUrl] = useState(false);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [podiumTab, setPodiumTab] = useState<"podium" | "highlights">("podium");
  const [revealState, setRevealState] = useState<{ occId: string; step: 0 | 1 | 2 | 3 }>({
    occId: "",
    step: 0
  });
  const [podiumBeat, setPodiumBeat] = useState<{ occId: string; step: 0 | 1 | 2 | 3 | 4 | 5 }>({
    occId: "",
    step: 0
  });

  const snapshot = demoSnapshot ?? liveSnapshot;
  const isWatchOnly = Boolean(watchRoomCode || snapshot?.isWatchOnly);
  const effectiveUrgent = demoForceUrgent ?? isTimerUrgent;
  const reducedMotion = prefersReducedMotion();
  const needsRevealHold = Boolean(
    snapshot &&
      (snapshot.phase.kind === "matchup_result" || snapshot.phase.kind === "ranked_finale_result") &&
      snapshot.revealAt !== null
  );
  const currentRevealStep: 0 | 1 | 2 | 3 = !snapshot
    ? 0
    : !needsRevealHold
      ? 3
      : revealState.occId === snapshot.occurrenceId
        ? revealState.step
        : 0;
  // Derived atomically from currentRevealStep so lamp, backdrop, author tab, and stamp flip in ONE commit
  const isResultRevealed = !needsRevealHold || currentRevealStep >= 1;
  const currentPodiumStep: 0 | 1 | 2 | 3 | 4 | 5 =
    snapshot?.phase.kind === "game_over"
      ? reducedMotion
        ? 5
        : podiumBeat.occId === snapshot.occurrenceId
          ? podiumBeat.step
          : 0
      : 0;

  const prevPlayerCountRef = useRef<number>(0);
  const prevOccurrenceRef = useRef<string>("");
  const prevMusicKeyRef = useRef<string>("");
  const prevMusicPhaseRef = useRef<HostStateSnapshot["phase"]["kind"] | null>(null);
  const prevVotesRef = useRef<number>(0);
  const prevSubmissionsRef = useRef<number>(0);
  const playedRevealForOccRef = useRef<string>("");
  const ceremonyDoneOccRef = useRef<string>("");
  const speechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const podiumSpeechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendRef = useRef<(msg: ClientMessage) => void>(() => {});
  const snapshotRef = useRef<HostStateSnapshot | null>(null);
  const seedServerNowRef = useRef<(serverNow: number) => void>(() => {});
  snapshotRef.current = snapshot;

  const cancelPendingSpeech = useCallback(() => {
    if (speechTimerRef.current) {
      clearTimeout(speechTimerRef.current);
      speechTimerRef.current = null;
    }
    soundEngine.cancelSpeech();
  }, []);

  const scheduleSpeech = useCallback((text: string, delayMs: number) => {
    if (speechTimerRef.current) {
      clearTimeout(speechTimerRef.current);
      speechTimerRef.current = null;
    }
    if (snapshotRef.current?.paused) return;
    if (delayMs <= 0) {
      soundEngine.speak(text);
      return;
    }
    speechTimerRef.current = setTimeout(() => {
      speechTimerRef.current = null;
      if (snapshotRef.current?.paused) return;
      soundEngine.speak(text);
    }, delayMs);
  }, []);

  useEffect(() => {
    return () => {
      if (speechTimerRef.current) {
        clearTimeout(speechTimerRef.current);
        speechTimerRef.current = null;
      }
      if (podiumSpeechTimerRef.current) {
        clearTimeout(podiumSpeechTimerRef.current);
        podiumSpeechTimerRef.current = null;
      }
      soundEngine.cancelDrumroll();
      soundEngine.cancelSpeech();
    };
  }, []);

  // Immediately cancel drumroll and scheduled/active speech when pausing
  useEffect(() => {
    if (snapshot?.paused) {
      soundEngine.cancelDrumroll();
      cancelPendingSpeech();
      if (podiumSpeechTimerRef.current) {
        clearTimeout(podiumSpeechTimerRef.current);
        podiumSpeechTimerRef.current = null;
      }
    }
  }, [snapshot?.paused, cancelPendingSpeech]);

  useEffect(() => {
    return soundEngine.onUnlockChange(() => {
      setAudioUnlocked(soundEngine.isUnlocked());
    });
  }, []);

  const handleMessage = useCallback(
    (msg: ServerMessage) => {
      if (msg.type === "host:state") {
        seedServerNowRef.current(msg.state.serverNow);
        setLiveSnapshot(msg.state);
        setErrorBanner(null);
        if (!watchRoomCode && !msg.state.isWatchOnly && msg.state.hostToken) {
          saveHostSession({ roomCode: msg.state.roomCode, hostToken: msg.state.hostToken });
        }
        return;
      }
      if (msg.type === "host:reaction") {
        soundEngine.playReaction(msg.reaction);
        const next: FloatingReaction = {
          id: msg.id,
          reaction: msg.reaction,
          senderName: msg.senderName,
          senderAvatar: msg.senderAvatar,
          offsetX: Math.round((Math.random() - 0.5) * 90)
        };
        setReactions((prev) => [...prev.slice(-10), next]);
        setTimeout(() => {
          setReactions((prev) => prev.filter((item) => item.id !== msg.id));
        }, 2700);
        return;
      }
      if (msg.type === "error") {
        if (msg.code === "ROOM_NOT_FOUND" && !watchRoomCode) {
          saveHostSession(null);
          sendRef.current({ type: "host:create_room" });
          return;
        }
        setErrorBanner(msg.message);
      }
    },
    [watchRoomCode]
  );

  const handleOpen = useCallback(
    (wsSend: (msg: ClientMessage) => boolean) => {
      if (watchRoomCode) {
        wsSend({ type: "watch:join", roomCode: watchRoomCode });
        return;
      }
      const existing = loadHostSession();
      if (existing) {
        wsSend({
          type: "host:attach_room",
          roomCode: existing.roomCode,
          hostToken: existing.hostToken
        });
      } else {
        wsSend({ type: "host:create_room" });
      }
    },
    [watchRoomCode]
  );

  const { status, send: wsSend, serverOffsetMs, seedServerNow } = usePartySocket({
    onMessage: handleMessage,
    onOpen: handleOpen,
    enabled: !isDemoMode
  });
  seedServerNowRef.current = seedServerNow;

  const send = useCallback(
    (msg: ClientMessage) => {
      if (isWatchOnly) return;
      if (isDemoMode) {
        onDemoCommand?.(msg);
      } else {
        wsSend(msg);
      }
    },
    [isDemoMode, isWatchOnly, onDemoCommand, wsSend]
  );
  sendRef.current = send;

  // Reset podium tab & run one-time staged podium ceremony per game_over occurrence (owns its own speech timer)
  useEffect(() => {
    if (!snapshot || snapshot.phase.kind !== "game_over") return;
    const occId = snapshot.occurrenceId;
    setPodiumTab("podium");

    if (ceremonyDoneOccRef.current === occId) {
      setPodiumBeat({ occId, step: 5 });
      return;
    }

    const schedulePodiumVoice = (delayMs: number) => {
      if (podiumSpeechTimerRef.current) {
        clearTimeout(podiumSpeechTimerRef.current);
        podiumSpeechTimerRef.current = null;
      }
      podiumSpeechTimerRef.current = setTimeout(() => {
        podiumSpeechTimerRef.current = null;
        const cur = snapshotRef.current;
        if (cur && cur.occurrenceId === occId && !cur.paused && cur.hostRemark?.speak) {
          soundEngine.speak(cur.hostRemark.text);
        }
      }, delayMs);
    };

    if (prefersReducedMotion()) {
      ceremonyDoneOccRef.current = occId;
      setPodiumBeat({ occId, step: 5 });
      soundEngine.playFanfare();
      if (snapshot.hostRemark?.speak) {
        schedulePodiumVoice(1100);
      }
      return () => {
        if (podiumSpeechTimerRef.current) {
          clearTimeout(podiumSpeechTimerRef.current);
          podiumSpeechTimerRef.current = null;
        }
      };
    }

    setPodiumBeat({ occId, step: 1 });
    const t2 = setTimeout(() => setPodiumBeat({ occId, step: 2 }), 300);
    const t3 = setTimeout(() => {
      setPodiumBeat({ occId, step: 3 });
      soundEngine.playFanfare();
      if (snapshotRef.current?.occurrenceId === occId && snapshotRef.current.hostRemark?.speak) {
        schedulePodiumVoice(1100);
      }
    }, 700);
    const t4 = setTimeout(() => setPodiumBeat({ occId, step: 4 }), 850);
    const t5 = setTimeout(() => {
      ceremonyDoneOccRef.current = occId;
      setPodiumBeat({ occId, step: 5 });
    }, 1200);

    return () => {
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
      clearTimeout(t5);
      if (podiumSpeechTimerRef.current) {
        clearTimeout(podiumSpeechTimerRef.current);
        podiumSpeechTimerRef.current = null;
      }
    };
  }, [snapshot?.occurrenceId, snapshot?.phase.kind]);

  // Unified elapsed-time reveal controller for matchup_result & ranked_finale_result:
  // - Cancels & releases Web Audio drumroll immediately on pause, skip, or phase change
  // - Derives step directly from elapsed server time so late-joining TVs never replay settled results
  // - Flips lamp, backdrop, author tab, and ink stamp atomically in ONE React commit
  useEffect(() => {
    if (!snapshot || !needsRevealHold || snapshot.revealAt === null) {
      return;
    }
    const occId = snapshot.occurrenceId;
    if (snapshot.paused) {
      soundEngine.cancelDrumroll();
      return;
    }

    const waitMs = snapshot.revealAt - (Date.now() + serverOffsetMs);
    const elapsedMs = -waitMs;

    if (prefersReducedMotion()) {
      if (elapsedMs > 150) {
        playedRevealForOccRef.current = occId;
      }
      setRevealState({ occId, step: 3 });
      return;
    }

    // Late joiner after all reveal beats already finished: jump straight to settled state silently
    if (elapsedMs >= 650) {
      playedRevealForOccRef.current = occId;
      setRevealState({ occId, step: 3 });
      return;
    }

    // Already at or past revealAt, mid-choreography
    if (waitMs <= 40) {
      if (elapsedMs > 150) {
        playedRevealForOccRef.current = occId;
      }
      const initialStep: 1 | 2 = elapsedMs >= 200 ? 2 : 1;
      setRevealState({ occId, step: initialStep });
      const timers: ReturnType<typeof setTimeout>[] = [];
      if (initialStep < 2) {
        timers.push(setTimeout(() => setRevealState({ occId, step: 2 }), Math.max(0, 200 - elapsedMs)));
      }
      timers.push(setTimeout(() => setRevealState({ occId, step: 3 }), Math.max(0, 650 - elapsedMs)));
      return () => {
        for (const t of timers) clearTimeout(t);
      };
    }

    // Active 850ms ON AIR hold (or resumed hold after pause): schedule cancellable drumroll + beats
    const quietTailMs = snapshot.settings.timerPreset === "quick" ? 35 : 70;
    const cancelRoll = soundEngine.playDrumroll(Math.min(850, waitMs), quietTailMs);
    const t1 = setTimeout(() => setRevealState({ occId, step: 1 }), waitMs);
    const t2 = setTimeout(() => setRevealState({ occId, step: 2 }), waitMs + 200);
    const t3 = setTimeout(() => setRevealState({ occId, step: 3 }), waitMs + 650);

    return () => {
      cancelRoll();
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [
    snapshot?.occurrenceId,
    snapshot?.revealAt,
    snapshot?.paused,
    snapshot?.settings.timerPreset,
    needsRevealHold,
    serverOffsetMs
  ]);

  // Deduplicated music cueing: includes isResultRevealed so groove stays planted through the 850ms hold
  const musicCueKey = snapshot
    ? `${snapshot.occurrenceId}|${snapshot.phase.kind}|${isResultRevealed}|${snapshot.musicLevel}|${snapshot.paused}|${effectiveUrgent}`
    : "none";

  useEffect(() => {
    if (!snapshot) {
      prevMusicKeyRef.current = "none";
      prevMusicPhaseRef.current = null;
      soundEngine.cueMusic({ track: "none", energy: "calm" });
      return;
    }
    if (musicCueKey === prevMusicKeyRef.current) return;
    prevMusicKeyRef.current = musicCueKey;
    soundEngine.setMusicLevel(snapshot.musicLevel);
    const cue = resolveMusicCue(snapshot, prevMusicPhaseRef.current, effectiveUrgent, isResultRevealed);
    prevMusicPhaseRef.current = snapshot.phase.kind;
    soundEngine.cueMusic(cue);
  }, [musicCueKey, snapshot, effectiveUrgent, isResultRevealed]);

  useEffect(() => {
    return () => {
      soundEngine.cueMusic({ track: "none", energy: "calm" });
    };
  }, []);

  // Audio SFX & delayed voiceover cues tied to occurrence changes & reveal flip
  useEffect(() => {
    if (!snapshot) return;
    const count = snapshot.players.length;
    if (snapshot.phase.kind === "lobby" && count > prevPlayerCountRef.current) {
      soundEngine.playJoin();
    }
    prevPlayerCountRef.current = count;

    const phase = snapshot.phase;
    if (snapshot.occurrenceId !== prevOccurrenceRef.current) {
      prevOccurrenceRef.current = snapshot.occurrenceId;
      prevVotesRef.current = 0;
      prevSubmissionsRef.current = 0;
      setIsTimerUrgent(false);
      // Cancel any pending or active speech from the previous phase so cues never bleed across transitions
      cancelPendingSpeech();

      if (phase.kind === "round_intro") {
        soundEngine.playRoundIntro();
        const line = snapshot.hostRemark?.speak
          ? snapshot.hostRemark.text
          : `${phase.label}. ${phase.subtitle}`;
        scheduleSpeech(line, 450);
      } else if (phase.kind === "matchup_reveal") {
        soundEngine.playReveal();
        scheduleSpeech(phase.matchup.promptText, 180);
      } else if (phase.kind === "scoreboard") {
        soundEngine.playScoreboardStinger();
      } else if (phase.kind === "ranked_finale_writing") {
        soundEngine.playRoundIntro();
        scheduleSpeech(phase.promptText, 450);
      }
    }

    // Play result stinger right when the ON AIR gold turn-over completes (never for late-joined settled results)
    if (
      isResultRevealed &&
      !snapshot.paused &&
      (phase.kind === "matchup_result" || phase.kind === "ranked_finale_result") &&
      playedRevealForOccRef.current !== snapshot.occurrenceId
    ) {
      playedRevealForOccRef.current = snapshot.occurrenceId;
      if (phase.kind === "matchup_result") {
        const res = phase.matchup.result;
        if (res?.isJinx) {
          soundEngine.playJinx();
          if (snapshot.hostRemark?.speak) {
            scheduleSpeech(snapshot.hostRemark.text, 500);
          }
        } else if (res?.sweepSide) {
          soundEngine.playSweep();
          if (snapshot.hostRemark?.speak) {
            scheduleSpeech(snapshot.hostRemark.text, 1100);
          }
        } else if (res && !res.noContest && res.leftPoints !== res.rightPoints) {
          soundEngine.playWinStinger();
          if (snapshot.hostRemark?.speak) {
            scheduleSpeech(snapshot.hostRemark.text, 500);
          }
        } else if (res && !res.noContest && res.leftPoints === res.rightPoints) {
          soundEngine.playRevealImpact();
          if (snapshot.hostRemark?.speak) {
            scheduleSpeech(snapshot.hostRemark.text, 500);
          }
        } else {
          soundEngine.playReveal();
          if (snapshot.hostRemark?.speak) {
            scheduleSpeech(snapshot.hostRemark.text, 400);
          }
        }
      } else if (phase.kind === "ranked_finale_result") {
        const hasWinner = phase.entries.some((e) => e.isWinner);
        if (hasWinner) soundEngine.playWinStinger();
        else soundEngine.playReveal();
        if (snapshot.hostRemark?.speak) {
          // Wait 750ms so Ranked Finale speech starts cleanly after the 650ms winner score roll finishes
          scheduleSpeech(snapshot.hostRemark.text, 750);
        }
      }
    }

    if (phase.kind === "writing") {
      const doneTotal = phase.progress.reduce((sum, r) => sum + r.doneCount, 0);
      if (doneTotal > prevSubmissionsRef.current) {
        soundEngine.playSubmit();
      }
      prevSubmissionsRef.current = doneTotal;
    } else if (phase.kind === "ranked_finale_writing") {
      const doneTotal = phase.submittedPlayerIds.length;
      if (doneTotal > prevSubmissionsRef.current) {
        soundEngine.playSubmit();
      }
      prevSubmissionsRef.current = doneTotal;
    }

    if (phase.kind === "voting") {
      const totalVotes = phase.matchup.votesCast + phase.matchup.audienceVotesCast;
      if (totalVotes > prevVotesRef.current) {
        soundEngine.playVotePop(totalVotes);
      }
      prevVotesRef.current = totalVotes;
    } else if (phase.kind === "ranked_finale_voting") {
      if (phase.votedCount > prevVotesRef.current) {
        soundEngine.playVotePop(phase.votedCount);
      }
      prevVotesRef.current = phase.votedCount;
    }
  }, [snapshot, isResultRevealed, scheduleSpeech, cancelPendingSpeech]);

  const toggleFullscreen = useCallback(() => {
    soundEngine.unlock();
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  }, []);

  const cycleMusic = useCallback(() => {
    soundEngine.unlock();
    const current = snapshotRef.current?.musicLevel ?? "on";
    const next = NEXT_MUSIC_LEVEL[current];
    soundEngine.setMusicLevel(next);
    if (!isWatchOnly) {
      sendRef.current({ type: "host:set_music_level", level: next });
    }
  }, [isWatchOnly]);

  // Keyboard shortcuts for living-room control
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      soundEngine.unlock();
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const cur = snapshotRef.current;
      const active = Boolean(cur && cur.phase.kind !== "lobby" && cur.phase.kind !== "game_over");

      if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      } else if (e.key === "m" || e.key === "M") {
        setSfxEnabled((prev) => {
          soundEngine.setSfxEnabled(!prev);
          return !prev;
        });
      } else if (e.key === "b" || e.key === "B") {
        cycleMusic();
      } else if (!isWatchOnly && e.key === " " && active) {
        e.preventDefault();
        sendRef.current({ type: "host:toggle_pause" });
      } else if (!isWatchOnly && e.key === "ArrowRight" && active) {
        sendRef.current({ type: "host:advance_phase" });
      } else if (!isWatchOnly && (e.key === "+" || e.key === "=") && active) {
        sendRef.current({ type: "host:extend_timer", extraMs: 15000 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleFullscreen, cycleMusic, isWatchOnly]);

  const toggleSfx = () => {
    const next = !sfxEnabled;
    setSfxEnabled(next);
    soundEngine.setSfxEnabled(next);
  };

  const toggleVoice = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    soundEngine.setVoiceEnabled(next);
    if (next) soundEngine.speak("Voiceover enabled.");
  };

  const handleCreateNewRoom = () => {
    if (isWatchOnly) return;
    soundEngine.unlock();
    saveHostSession(null);
    send({ type: "host:create_room" });
  };

  const handleCopyUrl = (url: string) => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 1800);
      })
      .catch(() => {});
  };

  const buildRemoteWatchUrl = (joinUrl: string, roomCode: string): string => {
    try {
      const parsed = new URL(joinUrl);
      return `${parsed.origin}/watch/${roomCode}`;
    } catch {
      return `${window.location.origin}/watch/${roomCode}`;
    }
  };

  const handleCopyWatchUrl = (joinUrl: string, roomCode: string) => {
    if (!navigator.clipboard?.writeText) return;
    const watchUrl = buildRemoteWatchUrl(joinUrl, roomCode);
    void navigator.clipboard
      .writeText(watchUrl)
      .then(() => {
        setCopiedWatchUrl(true);
        setTimeout(() => setCopiedWatchUrl(false), 1800);
      })
      .catch(() => {});
  };

  const sortedPlayers = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.players].sort((a, b) => b.score - a.score);
  }, [snapshot]);

  if (!snapshot) {
    return (
      <div className="tv-stage items-center justify-center">
        <div className="surface-card px-10 py-8 text-center max-w-md animate-deal space-y-3">
          <h1 className="font-display text-3xl font-extrabold tracking-tight">Quip Dial</h1>
          <p className="text-[var(--ink-secondary)]">
            {errorBanner
              ? errorBanner
              : watchRoomCode
                ? `Connecting to room ${watchRoomCode}...`
                : status === "reconnecting"
                  ? "Reconnecting to game server..."
                  : "Setting up your TV room..."}
          </p>
          {watchRoomCode && (
            <button
              type="button"
              onClick={onSwitchToPhone}
              className="px-4 py-2 rounded-full text-xs font-bold bg-[var(--ink-primary)] text-[var(--bg-surface)] cursor-pointer"
            >
              Join as a Player Instead
            </button>
          )}
        </div>
      </div>
    );
  }

  const phase = snapshot.phase;
  const musicLevel = snapshot.musicLevel;
  const inActiveGame = phase.kind !== "lobby" && phase.kind !== "game_over";
  const playerMap = new Map<string, PublicPlayer>(snapshot.players.map((p) => [p.id, p]));

  const onAirGold =
    (phase.kind === "matchup_result" || phase.kind === "ranked_finale_result") && !isResultRevealed;

  let winnerSide: "left" | "right" | null = null;
  let revealOutcome: StageRevealOutcome = null;
  if (phase.kind === "matchup_result") {
    if (!isResultRevealed) {
      revealOutcome = "hold";
    } else if (phase.matchup.result) {
      const res = phase.matchup.result;
      if (res.isJinx) {
        revealOutcome = "jinx";
      } else if (res.sweepSide) {
        revealOutcome = "sweep";
        winnerSide = res.sweepSide;
      } else if (!res.noContest && res.leftPoints !== res.rightPoints) {
        revealOutcome = "win";
        winnerSide = res.leftPoints > res.rightPoints ? "left" : "right";
      } else if (!res.noContest) {
        revealOutcome = "tie";
      }
    }
  } else if (phase.kind === "ranked_finale_result") {
    revealOutcome = isResultRevealed ? "win" : "hold";
  }

  const isCelebrating =
    (phase.kind === "game_over" && currentPodiumStep >= 3) ||
    (phase.kind === "ranked_finale_result" &&
      isResultRevealed &&
      phase.entries.some((e) => e.isWinner)) ||
    (phase.kind === "matchup_result" &&
      isResultRevealed &&
      (revealOutcome === "win" || revealOutcome === "sweep"));

  // Outer-wing paper confetti on Sweep, standard wins, Ranked Finale wins, and Podium arrival (+850ms)
  const confettiSpec: { key: string; intensity: "normal" | "mega" } | null =
    phase.kind === "game_over" && currentPodiumStep >= 4
      ? { key: `podium_${snapshot.occurrenceId}`, intensity: "mega" }
      : phase.kind === "ranked_finale_result" &&
          isResultRevealed &&
          phase.entries.some((e) => e.isWinner)
        ? { key: `ll_${snapshot.occurrenceId}`, intensity: "normal" }
        : phase.kind === "matchup_result" &&
            isResultRevealed &&
            phase.matchup.result &&
            !phase.matchup.result.isJinx &&
            !phase.matchup.result.noContest &&
            phase.matchup.result.leftPoints !== phase.matchup.result.rightPoints
          ? {
              key: `res_${snapshot.occurrenceId}`,
              intensity: phase.matchup.result.sweepSide ? "mega" : "normal"
            }
          : null;

  const togglePack = (packId: string) => {
    if (isWatchOnly) return;
    soundEngine.unlock();
    const current = snapshot.settings.enabledPackIds;
    const isEnabled = current.includes(packId);
    if (isEnabled && current.length === 1) return;
    const next = isEnabled ? current.filter((id) => id !== packId) : [...current, packId];
    send({
      type: "host:update_settings",
      settings: { ...snapshot.settings, enabledPackIds: next }
    });
  };

  const setFinalMode = (finalRoundMode: FinalRoundMode) => {
    if (isWatchOnly) return;
    soundEngine.unlock();
    send({
      type: "host:update_settings",
      settings: { ...snapshot.settings, finalRoundMode }
    });
  };

  const setTimerPreset = (timerPreset: TimerPreset) => {
    if (isWatchOnly) return;
    soundEngine.unlock();
    send({
      type: "host:update_settings",
      settings: { ...snapshot.settings, timerPreset }
    });
  };

  const setContentFilter = (contentFilter: ContentFilter) => {
    if (isWatchOnly) return;
    soundEngine.unlock();
    send({
      type: "host:update_settings",
      settings: { ...snapshot.settings, contentFilter }
    });
  };

  const toggleAudienceVoting = () => {
    if (isWatchOnly) return;
    soundEngine.unlock();
    send({
      type: "host:update_settings",
      settings: { ...snapshot.settings, audienceVoting: !snapshot.settings.audienceVoting }
    });
  };

  const totalEnabledStandard = snapshot.packs
    .filter((p) => snapshot.settings.enabledPackIds.includes(p.id))
    .reduce((sum, p) => sum + p.standardCount, 0);

  return (
    <div className="tv-stage relative overflow-hidden" onClick={() => soundEngine.unlock()}>
      <StageBackdrop
        phaseKind={phase.kind}
        isUrgent={effectiveUrgent}
        celebrating={isCelebrating}
        revealOutcome={revealOutcome}
        winnerSide={winnerSide}
      />
      {confettiSpec && (
        <ConfettiBurst burstKey={confettiSpec.key} intensity={confettiSpec.intensity} />
      )}
      {phase.kind === "matchup_result" && currentRevealStep >= 1 && (
        <CrewStageCutout gag={snapshot.crewGag} winnerSide={winnerSide} />
      )}

      {/* Clean Top TV Control Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-3 pb-3 shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-display text-2xl font-extrabold tracking-tight text-[var(--ink-primary)]">
            Quip Dial
          </span>
          <OnAirLamp gold={onAirGold} />
          {phase.kind !== "lobby" && (
            <span className="font-code text-sm font-extrabold px-3 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] tracking-widest">
              ROOM {snapshot.roomCode}
            </span>
          )}
          {isWatchOnly && (
            <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-[var(--bg-surface-muted)] text-[var(--ink-secondary)]">
              Watch Mirror
            </span>
          )}
          {snapshot.audienceCount > 0 && (
            <span className="text-sm font-semibold px-3 py-1 rounded-full bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)]">
              {snapshot.audienceCount} in audience
            </span>
          )}
          {!audioUnlocked && (musicLevel !== "off" || sfxEnabled) && (
            <button
              type="button"
              onClick={() => soundEngine.unlock()}
              className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-[var(--accent-gold-soft)] text-[#8A5A00] cursor-pointer hover:brightness-95 transition"
            >
              <MusicIcon className="w-3.5 h-3.5" />
              <span>Click for music &amp; sound</span>
            </button>
          )}
          {status === "reconnecting" && (
            <span className="text-xs font-bold px-3 py-1 rounded-full bg-[var(--accent-coral-soft)] text-[var(--accent-coral)]">
              Reconnecting...
            </span>
          )}
        </div>

        {/* Live Game Host Controls */}
        {inActiveGame && !isWatchOnly && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => send({ type: "host:toggle_pause" })}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--ink-primary)] transition cursor-pointer"
              aria-label={snapshot.paused ? "Resume timer" : "Pause timer"}
              title="Pause / Resume (Space)"
            >
              {snapshot.paused ? <PlayIcon /> : <PauseIcon />}
              <span>{snapshot.paused ? "Resume" : "Pause"}</span>
            </button>
            <button
              type="button"
              onClick={() => send({ type: "host:extend_timer", extraMs: 15000 })}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-sm font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--ink-primary)] transition cursor-pointer"
              title="Add 15 seconds (+)"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              <span>15s</span>
            </button>
            <button
              type="button"
              onClick={() => send({ type: "host:advance_phase" })}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--ink-primary)] transition cursor-pointer"
              title="Skip ahead (Right Arrow)"
            >
              <SkipIcon />
              <span>Next</span>
            </button>
          </div>
        )}

        {/* Essential Audio + Collapsed Host Menu */}
        <div className="flex items-center gap-2 relative">
          <button
            type="button"
            onClick={cycleMusic}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
              musicLevel === "on"
                ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--ink-primary)]"
                : musicLevel === "low"
                  ? "bg-[var(--accent-gold-soft)] text-[#8A5A00] border-transparent"
                  : "bg-[var(--bg-surface-muted)] text-[var(--ink-muted)] border-transparent"
            }`}
            aria-label="Cycle background music volume"
            title="Cycle music: On / Low / Off (B)"
          >
            <MusicIcon off={musicLevel === "off"} className="w-3.5 h-3.5" />
            <span>
              {musicLevel === "on" ? "Music" : musicLevel === "low" ? "Low" : "Off"}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleSfx}
            className={`p-2 rounded-full border transition cursor-pointer ${
              sfxEnabled
                ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-subtle)]"
                : "bg-[var(--bg-surface-muted)] text-[var(--ink-muted)] border-transparent"
            }`}
            aria-label={sfxEnabled ? "Mute sound effects" : "Enable sound effects"}
            title="Sound effects (M)"
          >
            <VolumeIcon muted={!sfxEnabled} />
          </button>

          <button
            type="button"
            onClick={() => setShowHostMenu((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-[var(--bg-surface)] text-[var(--ink-primary)] border border-[var(--border-subtle)] hover:border-[var(--ink-primary)] transition cursor-pointer"
          >
            <CastIcon className="w-3.5 h-3.5" />
            <span>TV setup</span>
          </button>

          {showHostMenu && (
            <div className="absolute right-0 top-12 z-40 w-84 surface-card p-5 border border-[var(--border-subtle)] animate-deal space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base">TV setup &amp; audio</h3>
                <button
                  type="button"
                  onClick={() => setShowHostMenu(false)}
                  className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                  aria-label="Close TV setup menu"
                >
                  <CloseIcon />
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={toggleVoice}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                    voiceEnabled
                      ? "bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)] border-[var(--accent-cobalt)]"
                      : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] border-[var(--border-subtle)]"
                  }`}
                >
                  <MicIcon className="w-3.5 h-3.5" />
                  <span>Voiceover: {voiceEnabled ? "On" : "Off"}</span>
                </button>

                {!isWatchOnly && snapshot.network.canToggleTunnel && (
                  <button
                    type="button"
                    onClick={() =>
                      send({
                        type: "host:toggle_tunnel",
                        enabled:
                          snapshot.network.tunnelStatus === "off" ||
                          snapshot.network.tunnelStatus === "error"
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                      snapshot.network.tunnelStatus === "active"
                        ? "bg-[var(--accent-mint-soft)] text-[var(--accent-mint)] border-[var(--accent-mint)]"
                        : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] border-[var(--border-subtle)]"
                    }`}
                  >
                    <GlobeIcon className="w-3.5 h-3.5" />
                    <span>
                      {snapshot.network.tunnelStatus === "active"
                        ? "Public Link On"
                        : snapshot.network.tunnelStatus === "starting"
                          ? "Linking..."
                          : "Enable Public Link"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowHostMenu(false);
                    toggleFullscreen();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-[var(--ink-primary)] text-[var(--bg-surface)] cursor-pointer"
                >
                  <FullscreenIcon className="w-3.5 h-3.5" />
                  <span>Fullscreen (F)</span>
                </button>
              </div>

              <ul className="space-y-2 text-xs text-[var(--ink-secondary)]">
                <li>
                  <strong className="text-[var(--ink-primary)]">AirPlay (Mac):</strong> Control Center →
                  Screen Mirroring → select TV, then press <kbd className="font-code px-1 rounded bg-[var(--bg-surface-muted)]">F</kbd>.
                </li>
                <li>
                  <strong className="text-[var(--ink-primary)]">Chromecast:</strong> Chrome menu → Cast tab.
                </li>
                <li>
                  <strong className="text-[var(--ink-primary)]">Shortcuts:</strong>{" "}
                  <kbd className="font-code px-1 rounded bg-[var(--bg-surface-muted)]">Space</kbd> Pause ·{" "}
                  <kbd className="font-code px-1 rounded bg-[var(--bg-surface-muted)]">→</kbd> Next ·{" "}
                  <kbd className="font-code px-1 rounded bg-[var(--bg-surface-muted)]">+</kbd> +15s ·{" "}
                  <kbd className="font-code px-1 rounded bg-[var(--bg-surface-muted)]">B</kbd> Music ·{" "}
                  <kbd className="font-code px-1 rounded bg-[var(--bg-surface-muted)]">M</kbd> SFX
                </li>
              </ul>

              <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyWatchUrl(snapshot.network.joinUrl, snapshot.roomCode)}
                  className="text-xs font-bold text-[var(--accent-cobalt)] hover:underline cursor-pointer"
                >
                  {copiedWatchUrl ? "Watch link copied!" : "Copy Remote Watch Link"}
                </button>
                <span className="font-code text-[11px] text-[var(--ink-muted)] truncate max-w-[160px]">
                  {buildRemoteWatchUrl(snapshot.network.joinUrl, snapshot.roomCode).replace(/^https?:\/\//, "")}
                </span>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Host-Approved Seat Reclaim Toasts */}
      {!isWatchOnly && snapshot.pendingReclaims.length > 0 && (
        <div className="relative z-30 flex flex-col items-center gap-2 mb-3">
          {snapshot.pendingReclaims.map((req) => (
            <div
              key={req.requestId}
              className="surface-card px-5 py-3 border-2 border-[var(--accent-gold)] flex flex-wrap items-center gap-3 animate-deal"
            >
              <AvatarBadge avatar={req.playerAvatar} size={34} mood="idle" />
              <span className="text-sm font-bold text-[var(--ink-primary)]">
                <strong>{req.playerName}</strong> wants to reclaim their seat
              </span>
              <span className="font-code text-xs font-extrabold tracking-widest px-2.5 py-1 rounded-lg bg-[var(--accent-gold-soft)] text-[#8A5A00]">
                CODE {req.confirmCode}
              </span>
              <div className="flex items-center gap-2 ml-2">
                <button
                  type="button"
                  onClick={() =>
                    send({ type: "host:approve_reclaim", requestId: req.requestId })
                  }
                  className="px-3.5 py-1.5 rounded-full text-xs font-extrabold bg-[var(--accent-mint)] text-[#FAF7F0] cursor-pointer"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() =>
                    send({ type: "host:deny_reclaim", requestId: req.requestId })
                  }
                  className="px-3 py-1.5 rounded-full text-xs font-bold bg-[var(--bg-surface-muted)] text-[var(--ink-secondary)] cursor-pointer"
                >
                  Deny
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {errorBanner && (
        <div className="mb-3 px-4 py-2.5 rounded-xl bg-[var(--accent-coral-soft)] text-[var(--accent-coral)] text-sm font-semibold flex items-center justify-between">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="p-1 cursor-pointer"
            aria-label="Dismiss error"
          >
            <CloseIcon />
          </button>
        </div>
      )}

      {snapshot.network.tunnelError && (
        <div className="mb-3 px-4 py-2 rounded-xl bg-[var(--accent-gold-soft)] text-[var(--ink-primary)] text-xs font-medium">
          {snapshot.network.tunnelError}
        </div>
      )}

      {/* Main Stage Content */}
      <main className="relative z-10 flex-1 flex flex-col justify-center min-h-0">
        {phase.kind === "lobby" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-stretch max-w-[1480px] w-full mx-auto animate-deal">
            {/* Left: Roster & Setup */}
            <section className="lg:col-span-8 flex flex-col justify-between gap-5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h1 className="font-display text-4xl xl:text-5xl font-extrabold leading-[1.08] text-[var(--ink-primary)]">
                    Scan the code. Write something funny.
                  </h1>
                  <CrewVignetteChip gag={snapshot.crewGag} />
                </div>
                <p className="mt-2 text-base xl:text-lg text-[var(--ink-secondary)] max-w-2xl">
                  3 to 8 players face off head-to-head on prompts. Everyone else joins the audience to vote and react.
                </p>

                {/* Couch-readable Player Grid */}
                <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                  {snapshot.players.map((player) => (
                    <div
                      key={player.id}
                      className="surface-card px-4 py-3.5 flex items-center gap-3 relative group animate-deal"
                    >
                      <AvatarBadge avatar={player.avatar} mood="idle" size={56} animated />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-display font-extrabold text-lg xl:text-xl truncate">
                            {player.name}
                          </span>
                          {player.isVip && (
                            <span
                              className="inline-flex items-center text-[var(--accent-gold)] shrink-0"
                              title="VIP controls timers from their phone"
                            >
                              <CrownIcon className="w-4 h-4" />
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-[var(--ink-muted)]">
                          {player.isBot ? "Bot" : player.connected ? "Ready" : "Offline"}
                        </div>
                      </div>
                      {!isWatchOnly && (
                        <button
                          type="button"
                          onClick={() =>
                            send(
                              player.isBot
                                ? { type: "host:remove_bot", playerId: player.id }
                                : { type: "host:kick_player", playerId: player.id }
                            )
                          }
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-full text-[var(--ink-muted)] hover:text-[var(--accent-coral)] transition cursor-pointer"
                          aria-label={`Remove ${player.name}`}
                        >
                          <CloseIcon className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}

                  {Array.from({
                    length: Math.max(0, GAME_CONFIG.players.maxPlayers - snapshot.players.length)
                  }).map((_, idx) => (
                    <div
                      key={`empty-${idx}`}
                      className="rounded-2xl border border-dashed border-[var(--border-subtle)] px-4 py-3.5 flex items-center justify-center text-sm font-semibold text-[var(--ink-muted)] min-h-[84px]"
                    >
                      {snapshot.players.length + idx < GAME_CONFIG.players.minPlayers
                        ? `Player ${snapshot.players.length + idx + 1} needed`
                        : "Open seat"}
                    </div>
                  ))}
                </div>
              </div>

              {/* Game Options Strip */}
              <div className="surface-outlined p-4 xl:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[var(--ink-primary)]">
                    Prompt packs ({totalEnabledStandard} prompts active)
                  </span>
                  <span className="text-xs text-[var(--ink-muted)]">
                    Mix packs or test one model set solo
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {snapshot.packs.map((pack) => {
                    const active = snapshot.settings.enabledPackIds.includes(pack.id);
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        disabled={isWatchOnly}
                        onClick={() => togglePack(pack.id)}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-bold transition cursor-pointer border disabled:cursor-default ${
                          active
                            ? "bg-[var(--ink-primary)] text-[var(--bg-surface)] border-[var(--ink-primary)]"
                            : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--ink-primary)]"
                        }`}
                      >
                        {active && <CheckIcon className="w-3.5 h-3.5" />}
                        <span>{pack.name}</span>
                        <span
                          className={`font-code text-xs ${active ? "opacity-75" : "text-[var(--ink-muted)]"}`}
                        >
                          {pack.standardCount}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[var(--ink-secondary)]">Final round</span>
                    <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-0.5">
                      {(
                        [
                          ["ranked_finale", "Ranked Finale"],
                          ["three_line", "Three-Line Duel"]
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={isWatchOnly}
                          onClick={() => setFinalMode(mode)}
                          className={`px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                            snapshot.settings.finalRoundMode === mode
                              ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                              : "text-[var(--ink-secondary)]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[var(--ink-secondary)]">Pace</span>
                    <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-0.5">
                      {(
                        [
                          ["quick", "Quick"],
                          ["standard", "Standard"],
                          ["relaxed", "Relaxed"]
                        ] as const
                      ).map(([preset, label]) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={isWatchOnly}
                          onClick={() => setTimerPreset(preset)}
                          className={`px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                            snapshot.settings.timerPreset === preset
                              ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                              : "text-[var(--ink-secondary)]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[var(--ink-secondary)]">Filter</span>
                    <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-0.5">
                      {(
                        [
                          ["all", "All"],
                          ["pg13", "PG-13"]
                        ] as const
                      ).map(([filter, label]) => (
                        <button
                          key={filter}
                          type="button"
                          disabled={isWatchOnly}
                          onClick={() => setContentFilter(filter)}
                          className={`px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                            (snapshot.settings.contentFilter ?? "all") === filter
                              ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                              : "text-[var(--ink-secondary)]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isWatchOnly}
                    onClick={toggleAudienceVoting}
                    className={`px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer border ${
                      snapshot.settings.audienceVoting
                        ? "bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)] border-transparent"
                        : "bg-transparent text-[var(--ink-muted)] border-[var(--border-subtle)]"
                    }`}
                  >
                    Audience voting: {snapshot.settings.audienceVoting ? "On" : "Off"}
                  </button>
                </div>
              </div>

              {/* Start Bar */}
              {!isWatchOnly && (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={snapshot.players.length < GAME_CONFIG.players.minPlayers}
                    onClick={() => send({ type: "host:start_game" })}
                    className="px-8 py-4 rounded-2xl font-display text-xl font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] shadow-[var(--shadow-card)] hover:brightness-105 active:translate-y-0.5 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    {snapshot.players.length < GAME_CONFIG.players.minPlayers
                      ? `Waiting for ${GAME_CONFIG.players.minPlayers - snapshot.players.length} more player${
                          GAME_CONFIG.players.minPlayers - snapshot.players.length === 1 ? "" : "s"
                        }`
                      : "Start Game"}
                  </button>

                  {snapshot.players.length < GAME_CONFIG.players.maxPlayers && (
                    <button
                      type="button"
                      onClick={() => send({ type: "host:add_bot" })}
                      className="inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl text-sm font-bold bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition cursor-pointer"
                    >
                      <BotIcon />
                      <span>Add Bot</span>
                    </button>
                  )}

                  <span className="text-xs text-[var(--ink-muted)] ml-auto hidden sm:inline">
                    First player gets VIP couch remote on their phone
                  </span>
                </div>
              )}
            </section>

            {/* Right: Giant Scannable QR Code Card (or Demo Room Badge) */}
            <aside className="lg:col-span-4 flex">
              <div className="surface-card p-6 xl:p-8 flex flex-col items-center justify-between text-center w-full">
                <div className="w-full">
                  <div className="text-sm font-bold text-[var(--ink-secondary)]">Room code</div>
                  <div className="font-code text-5xl xl:text-6xl font-extrabold tracking-[0.18em] text-[var(--ink-primary)] mt-1">
                    {snapshot.roomCode}
                  </div>
                </div>

                {snapshot.network.qrUrl ? (
                  <div className="my-5 w-full max-w-[260px] aspect-square rounded-2xl overflow-hidden border border-[var(--border-subtle)] bg-[#FAF7F0] p-2.5 flex items-center justify-center">
                    <img
                      src={snapshot.network.qrUrl}
                      alt={`QR code to join room ${snapshot.roomCode}`}
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="my-5 w-full max-w-[260px] aspect-square rounded-2xl border-2 border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-6 flex flex-col items-center justify-center gap-3">
                    <AvatarBadge avatar="boba" mood="happy" size={88} animated />
                    <div className="font-display text-xl font-extrabold">Demo Room</div>
                    <p className="text-xs font-semibold text-[var(--ink-secondary)]">
                      Previewing stage layout &amp; adaptive music. Start a Live Game for a real QR code.
                    </p>
                  </div>
                )}

                <div className="w-full space-y-2">
                  <p className="text-sm font-semibold text-[var(--ink-secondary)]">
                    Point your phone camera at the screen
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopyUrl(snapshot.network.joinUrl)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--ink-primary)] transition cursor-pointer"
                    title="Click to copy join link"
                  >
                    <span className="font-code text-xs xl:text-sm font-bold text-[var(--ink-primary)] break-all">
                      {copiedUrl
                        ? "Copied link to clipboard!"
                        : snapshot.network.joinUrl.replace(/^https?:\/\//, "")}
                    </span>
                  </button>
                  <p className="text-xs text-[var(--ink-muted)]">
                    {snapshot.network.publicUrl
                      ? "Public link active: works on Wi-Fi or cellular"
                      : "Same Wi-Fi network — or enable Public Link in TV setup"}
                  </p>
                </div>
              </div>
            </aside>
          </div>
        )}

        {phase.kind === "round_intro" && (
          <div className="max-w-4xl mx-auto text-center py-10 space-y-6 animate-deal flex flex-col items-center">
            <div className="inline-block px-5 py-2 rounded-full font-display text-lg font-extrabold bg-[var(--accent-gold-soft)] text-[#8A5A00]">
              {phase.multiplierLabel}
            </div>
            <h1 className="font-display text-6xl xl:text-8xl font-extrabold tracking-tight text-[var(--ink-primary)]">
              {phase.label}
            </h1>
            <p className="text-2xl xl:text-3xl text-[var(--ink-secondary)] font-medium">
              {phase.subtitle}
            </p>
            <HostRemarkBanner remark={snapshot.hostRemark} />
          </div>
        )}

        {phase.kind === "writing" && (
          <div className="max-w-5xl w-full mx-auto flex flex-col items-center gap-7 animate-deal">
            <div className="text-center space-y-2">
              <h1 className="font-display text-4xl xl:text-6xl font-extrabold text-[var(--ink-primary)]">
                {phase.isThreeLine ? "Write your three-line quip" : `Round ${phase.round}: Check your phones`}
              </h1>
              <p className="text-lg xl:text-xl text-[var(--ink-secondary)]">
                {phase.isThreeLine
                  ? "Setup, build, and punchline. Worth triple points."
                  : "Answer both prompts before time runs out."}
              </p>
            </div>

            <TimerBar
              endsAt={phase.endsAt}
              totalMs={getPhaseTotalDurationMs(snapshot)}
              serverOffsetMs={serverOffsetMs}
              paused={snapshot.paused}
              pauseRemainingMs={snapshot.pauseRemainingMs}
              occurrenceKey={snapshot.occurrenceId}
              playTicks
              tvLarge
              showCallouts
              urgentHint="Drafts auto-save at the buzzer!"
              onUrgentChange={setIsTimerUrgent}
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 w-full">
              {phase.progress.map((row) => {
                const player = playerMap.get(row.playerId);
                if (!player) return null;
                const finished = row.doneCount >= row.totalCount && row.totalCount > 0;
                const mood: CharacterMood = finished ? "happy" : effectiveUrgent ? "shocked" : "thinking";
                return (
                  <div
                    key={row.playerId}
                    className={`rounded-2xl p-4 flex items-center gap-3.5 transition-all duration-300 ${
                      finished
                        ? "bg-[var(--accent-mint-soft)] border border-[var(--accent-mint)]"
                        : "surface-card"
                    }`}
                  >
                    <AvatarBadge avatar={player.avatar} mood={mood} size={58} animated={finished} />
                    <div className="min-w-0 flex-1">
                      <div className="font-display font-extrabold text-lg xl:text-xl truncate">
                        {player.name}
                      </div>
                      <div
                        className={`text-sm font-bold mt-0.5 flex items-center gap-1 ${
                          finished ? "text-[var(--accent-mint)]" : "text-[var(--ink-muted)]"
                        }`}
                      >
                        {finished ? (
                          <>
                            <CheckIcon className="w-4 h-4" />
                            <span>Locked in</span>
                          </>
                        ) : (
                          <span className="font-code">
                            {row.doneCount}/{row.totalCount} done
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <CrewVignetteChip gag={snapshot.crewGag} />
          </div>
        )}

        {(phase.kind === "matchup_reveal" ||
          phase.kind === "voting" ||
          phase.kind === "matchup_result") && (
          <div className="max-w-6xl w-full mx-auto flex flex-col items-center gap-4">
            {/* Header & Prompt (fixed visual hierarchy: prompt 36–40px, short punchlines 48px) */}
            <div className="text-center max-w-4xl">
              <div className="text-sm font-bold text-[var(--ink-muted)] mb-1">
                Round {phase.round} · Showdown {phase.matchupIndex + 1} of {phase.matchupTotal} ·{" "}
                {phase.matchup.packName}
              </div>
              <h1 className="font-display text-2xl sm:text-3xl xl:text-4xl font-extrabold leading-tight text-[var(--ink-primary)] text-balance quip-text">
                {phase.matchup.promptText}
              </h1>
            </div>

            {/* Side-by-Side Paper Quip Cards (strict fixed height across reveal -> voting -> hold -> result) */}
            <div className="relative grid grid-cols-1 md:grid-cols-2 gap-6 w-full pt-2">
              {/* Single shared Jinx or Dead Heat stamp centered over the card pair */}
              {phase.kind === "matchup_result" &&
                currentRevealStep >= 1 &&
                phase.matchup.result &&
                (phase.matchup.result.isJinx ? (
                  <div className="animate-stamp ink-stamp absolute -top-3 left-1/2 -translate-x-1/2 z-20 px-5 py-1.5 rounded-xl bg-[var(--accent-coral)] text-[#FAF7F0] font-display text-lg font-extrabold -rotate-2 whitespace-nowrap">
                    JINX! 0 PTS
                  </div>
                ) : !phase.matchup.result.noContest &&
                  phase.matchup.result.leftPoints === phase.matchup.result.rightPoints ? (
                  <div className="animate-stamp ink-stamp absolute -top-3 left-1/2 -translate-x-1/2 z-20 px-5 py-1.5 rounded-xl bg-[#1A1816] text-[#FAF7F0] font-display text-base font-extrabold -rotate-2 whitespace-nowrap">
                    DEAD HEAT
                  </div>
                ) : null)}

              {(["left", "right"] as const).map((side) => {
                const isLeft = side === "left";
                const text = isLeft ? phase.matchup.leftText : phase.matchup.rightText;
                const parts = isLeft ? phase.matchup.leftParts : phase.matchup.rightParts;
                const timedOut = isLeft ? phase.matchup.leftTimedOut : phase.matchup.rightTimedOut;
                const usedBackup = isLeft ? phase.matchup.leftUsedBackup : phase.matchup.rightUsedBackup;
                const author = isLeft ? phase.matchup.leftAuthor : phase.matchup.rightAuthor;
                const result =
                  phase.kind === "matchup_result" && currentRevealStep >= 1
                    ? phase.matchup.result
                    : null;
                const points = result ? (isLeft ? result.leftPoints : result.rightPoints) : 0;
                const otherPoints = result ? (isLeft ? result.rightPoints : result.leftPoints) : 0;
                const share = result ? (isLeft ? result.leftShare : result.rightShare) : 0;
                const voters = result ? (isLeft ? result.leftVoters : result.rightVoters) : [];
                const audienceVotes = result
                  ? isLeft
                    ? result.leftAudienceVotes
                    : result.rightAudienceVotes
                  : 0;
                const isSweep = result?.sweepSide === side;
                const isWinner = Boolean(
                  result && !result.isJinx && !result.noContest && points > otherPoints
                );
                const isLoser = Boolean(
                  result && !result.isJinx && !result.noContest && points < otherPoints
                );
                const isShockedLoser = Boolean(
                  result && (result.isJinx || timedOut || (result.sweepSide && !isSweep))
                );
                const authorMood: CharacterMood = isWinner
                  ? "happy"
                  : isShockedLoser
                    ? "shocked"
                    : "idle";

                const accentColor = isLeft ? "var(--accent-coral)" : "var(--accent-cobalt)";
                const accentSoft = isLeft ? "var(--accent-coral-soft)" : "var(--accent-cobalt-soft)";
                const textLen = text?.length ?? 0;
                const answerSizeClass =
                  textLen <= 42
                    ? "text-4xl xl:text-5xl line-clamp-3"
                    : textLen <= 74
                      ? "text-3xl xl:text-4xl line-clamp-3"
                      : "text-2xl xl:text-3xl line-clamp-4";

                const cardToneClass = result
                  ? result.isJinx
                    ? "paper-card border-[var(--accent-coral)]"
                    : isWinner
                      ? "paper-card paper-card-winner"
                      : isLoser
                        ? "paper-card paper-card-muted"
                        : "paper-card"
                  : "paper-card";

                return (
                  <div
                    key={`${phase.matchup.id}_${side}`}
                    className={`${cardToneClass} ${isLeft ? "animate-deal-left" : "animate-deal-right"} p-5 xl:p-6 flex flex-col justify-between h-[396px] xl:h-[424px] relative`}
                  >
                    {/* Single angled ink stamp on the winning card */}
                    {result && (
                      <>
                        {isSweep ? (
                          <div className="animate-stamp ink-stamp absolute -top-4 right-5 px-5 py-1.5 rounded-xl bg-[var(--accent-gold)] text-[#1A1816] font-display text-lg xl:text-xl font-extrabold -rotate-2 inline-flex items-center gap-1.5">
                            <CrownIcon className="w-5 h-5" />
                            <span>
                              SWEEP! +{result.sweepBonusAwarded.toLocaleString()}
                            </span>
                          </div>
                        ) : isWinner ? (
                          <div className="animate-stamp ink-stamp absolute -top-4 right-5 px-4 py-1.5 rounded-xl bg-[var(--accent-gold)] text-[#1A1816] font-display text-base font-extrabold -rotate-2 inline-flex items-center gap-1.5">
                            <CrownIcon className="w-4 h-4" />
                            <span>WINNER</span>
                          </div>
                        ) : null}
                      </>
                    )}

                    {/* Top Tag Strip */}
                    <div className="flex items-center justify-between gap-2 shrink-0">
                      <span
                        className="inline-flex items-center px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wider"
                        style={{ backgroundColor: accentSoft, color: accentColor }}
                      >
                        {isLeft ? "Quip A" : "Quip B"}
                      </span>
                      {result && usedBackup && (
                        <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[var(--bg-surface-muted)] text-[var(--ink-secondary)]">
                          Backup Answer ½×
                        </span>
                      )}
                    </div>

                    {/* Hero Punchline Area (bounded inside remaining card height) */}
                    <div className="flex-1 min-h-0 flex items-center justify-center py-2 overflow-hidden">
                      {timedOut || !text ? (
                        <p className="text-xl italic text-[var(--ink-muted)]">No answer submitted</p>
                      ) : parts ? (
                        <ol className="w-full space-y-1.5 text-left quip-text">
                          {parts.map((line, i) => (
                            <li
                              key={i}
                              className="flex items-baseline gap-3 font-display text-xl xl:text-2xl font-bold leading-snug"
                            >
                              <span
                                className="font-code text-base font-extrabold shrink-0"
                                style={{ color: accentColor }}
                              >
                                {i + 1}.
                              </span>
                              <span className="line-clamp-2">{line}</span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p
                          className={`font-display font-extrabold text-center leading-snug text-balance quip-text ${answerSizeClass}`}
                        >
                          {text}
                        </p>
                      )}
                    </div>

                    {/* Fixed-Height Author Tab + Bar + Bounded 3-Col 2-Row Voter Tray (1080p-safe for 8 players) */}
                    <div className="pt-3 mt-2 border-t border-[var(--border-subtle)] h-[174px] xl:h-[184px] shrink-0 flex flex-col justify-between gap-2">
                      {!result ? (
                        <div className="flex-1 flex flex-col justify-end">
                          <div
                            className={`rounded-xl border border-dashed px-4 py-2.5 flex items-center justify-between transition-colors duration-150 ${
                              onAirGold
                                ? "border-[var(--accent-gold)] bg-[var(--accent-gold-soft)]/70 text-[#8A5A00]"
                                : "border-[#d8cebc] bg-[var(--bg-canvas)]/70 text-[var(--ink-muted)]"
                            }`}
                          >
                            <span className="font-code text-xs font-extrabold uppercase tracking-widest">
                              {onAirGold ? "Opening author tab..." : "Author tab sealed"}
                            </span>
                            <span className="w-12 h-1.5 rounded-full bg-current opacity-25" />
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Beat 1 (0ms): Author tab unfolds; Beat 3 (+650ms): Single point roll + % + audience */}
                          <div className="flex items-center justify-between gap-3 h-[58px] shrink-0">
                            {author ? (
                              <div className="animate-author-tab flex items-center gap-2.5 min-w-0">
                                <div className={isWinner ? "animate-winner-hop shrink-0" : "shrink-0"}>
                                  <AvatarBadge
                                    avatar={author.avatar}
                                    mood={authorMood}
                                    size={56}
                                    animated={isWinner}
                                  />
                                </div>
                                <span className="font-display font-extrabold text-xl xl:text-2xl truncate">
                                  {author.name}
                                </span>
                              </div>
                            ) : (
                              <div />
                            )}

                            {!result.isJinx && !result.noContest && (
                              <div className="text-right shrink-0 flex flex-col justify-center">
                                {currentRevealStep >= 3 && (
                                  <RollingNumber
                                    value={points}
                                    prefix="+"
                                    suffix=" pts"
                                    playTicks={isWinner}
                                    durationMs={650}
                                    className={`font-code text-2xl xl:text-3xl font-extrabold tabular-nums min-w-[6ch] leading-none ${
                                      isWinner
                                        ? "text-[var(--accent-coral)]"
                                        : "text-[var(--ink-primary)]"
                                    }`}
                                  />
                                )}
                                <div className="flex items-center justify-end gap-2 mt-1">
                                  {currentRevealStep >= 2 && audienceVotes > 0 && (
                                    <span className="animate-voter-ticket px-2 py-0.5 rounded-full bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)] text-xs font-extrabold whitespace-nowrap">
                                      +{audienceVotes} aud
                                    </span>
                                  )}
                                  {currentRevealStep >= 3 && (
                                    <span className="font-code text-xs xl:text-sm font-extrabold text-[var(--ink-secondary)] tabular-nums whitespace-nowrap">
                                      {Math.round(share * 100)}% of vote
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Beat 2 (+200ms): Vote bar grows smoothly over 250ms */}
                          {!result.isJinx && !result.noContest && (
                            <div className="h-2.5 rounded-full bg-[var(--bg-surface-muted)] overflow-hidden shrink-0">
                              <div
                                className="h-full rounded-full motion-safe:transition-[width] motion-safe:duration-250 ease-out"
                                style={{
                                  width: currentRevealStep >= 2 ? `${Math.round(share * 100)}%` : "0%",
                                  backgroundColor: accentColor
                                }}
                              />
                            </div>
                          )}

                          {/* Beat 2 (+200ms): Strict 2-row × 3-column bounded voter tray (never overflows 1080p) */}
                          <div className="h-[78px] overflow-hidden grid grid-cols-3 gap-1.5 content-start w-full shrink-0">
                            {currentRevealStep >= 2 &&
                              voters.slice(0, 6).map((vid, idx) => {
                                const voter = playerMap.get(vid);
                                if (!voter) return null;
                                return (
                                  <span
                                    key={vid}
                                    style={{ animationDelay: `${idx * 60}ms` }}
                                    className="animate-voter-ticket min-w-0 inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm xl:text-base font-extrabold"
                                  >
                                    <span className="shrink-0">
                                      <AvatarBadge avatar={voter.avatar} mood="happy" size={26} />
                                    </span>
                                    <span className="truncate">{voter.name}</span>
                                  </span>
                                );
                              })}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Reserved Bottom Cue / Host Remark Slot + TimerBar */}
            <div className="w-full flex flex-col items-center gap-2.5 shrink-0">
              <div className="min-h-[54px] flex items-center justify-center">
                {phase.kind === "matchup_reveal" && (
                  <div className="text-base font-bold text-[var(--ink-secondary)]">
                    Read both quips...
                  </div>
                )}
                {phase.kind === "voting" && (
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <div className="text-lg font-bold text-[var(--ink-secondary)]">
                      Vote on your phones!{" "}
                      <span className="font-code text-[var(--ink-primary)]">
                        {phase.matchup.votesCast}/{phase.matchup.totalEligibleVoters}
                      </span>{" "}
                      player votes in
                      {phase.matchup.audienceVotesCast > 0 &&
                        ` · ${phase.matchup.audienceVotesCast} audience`}
                    </div>
                    <CrewVignetteChip gag={snapshot.crewGag} />
                  </div>
                )}
                {phase.kind === "matchup_result" && !isResultRevealed && (
                  <CrewVignetteChip gag={null} drumrollActive />
                )}
                {phase.kind === "matchup_result" && currentRevealStep >= 1 && (
                  snapshot.hostRemark ? (
                    <HostRemarkBanner remark={snapshot.hostRemark} />
                  ) : phase.matchup.result?.noContest ? (
                    <div className="px-5 py-2 rounded-2xl bg-[var(--bg-surface-muted)] text-[var(--ink-secondary)] font-display text-lg font-extrabold">
                      No contest — 0 points
                    </div>
                  ) : null
                )}
              </div>

              <TimerBar
                endsAt={phase.endsAt}
                totalMs={getPhaseTotalDurationMs(snapshot)}
                serverOffsetMs={serverOffsetMs}
                paused={snapshot.paused}
                pauseRemainingMs={snapshot.pauseRemainingMs}
                occurrenceKey={snapshot.occurrenceId}
                playTicks={phase.kind === "voting"}
                tvLarge
                showCallouts={phase.kind === "voting"}
                warningHint="Pick a quip"
                urgentHint="Cast your vote!"
                onUrgentChange={phase.kind === "voting" ? setIsTimerUrgent : undefined}
              />
            </div>
          </div>
        )}

        {phase.kind === "scoreboard" && (
          <ScoreboardStage
            occurrenceId={snapshot.occurrenceId}
            completedRound={phase.completedRound}
            players={sortedPlayers}
            crewGag={snapshot.crewGag}
            hostRemark={snapshot.hostRemark}
            endsAt={phase.endsAt}
            totalMs={getPhaseTotalDurationMs(snapshot)}
            serverOffsetMs={serverOffsetMs}
            paused={snapshot.paused}
            pauseRemainingMs={snapshot.pauseRemainingMs}
          />
        )}

        {phase.kind === "ranked_finale_writing" && (
          <div className="max-w-5xl w-full mx-auto flex flex-col items-center gap-6 animate-deal">
            <div className="text-center max-w-4xl">
              {phase.acronym && (
                <div className="inline-block font-code text-5xl xl:text-7xl font-extrabold tracking-[0.22em] px-8 py-3 rounded-2xl bg-[var(--ink-primary)] text-[var(--bg-surface)] mb-4">
                  {phase.acronym}
                </div>
              )}
              <h1 className="font-display text-3xl sm:text-4xl xl:text-5xl font-extrabold text-balance quip-text">
                {phase.promptText}
              </h1>
              <p className="mt-2 text-lg text-[var(--ink-secondary)]">
                Everyone answers the same prompt. Write your finisher on your phone.
              </p>
            </div>

            <TimerBar
              endsAt={phase.endsAt}
              totalMs={getPhaseTotalDurationMs(snapshot)}
              serverOffsetMs={serverOffsetMs}
              paused={snapshot.paused}
              pauseRemainingMs={snapshot.pauseRemainingMs}
              occurrenceKey={snapshot.occurrenceId}
              playTicks
              tvLarge
              showCallouts
              urgentHint="Lock in your final quip!"
              onUrgentChange={setIsTimerUrgent}
            />

            <div className="flex flex-wrap justify-center gap-3 w-full">
              {snapshot.players.map((player) => {
                const done = phase.submittedPlayerIds.includes(player.id);
                const mood: CharacterMood = done ? "happy" : effectiveUrgent ? "shocked" : "thinking";
                return (
                  <div
                    key={player.id}
                    className={`px-4 py-3 rounded-2xl flex items-center gap-3 transition ${
                      done
                        ? "bg-[var(--accent-mint-soft)] border border-[var(--accent-mint)]"
                        : "surface-card"
                    }`}
                  >
                    <AvatarBadge avatar={player.avatar} mood={mood} size={50} animated={done} />
                    <span className="font-display font-extrabold text-lg">{player.name}</span>
                    {done && <CheckIcon className="w-5 h-5 text-[var(--accent-mint)]" />}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 1080p-Safe 8-Entry Ranked Finale Voting */}
        {phase.kind === "ranked_finale_voting" && (
          <div className="max-w-6xl w-full mx-auto flex flex-col items-center gap-4 animate-deal">
            <div className="text-center max-w-4xl">
              <div className="text-sm font-bold text-[var(--ink-muted)] mb-1">
                Ranked Finale · Award Gold (600), Silver (400), and Bronze (200)
              </div>
              <h1 className="font-display text-2xl sm:text-3xl xl:text-4xl font-extrabold text-balance quip-text">
                {phase.promptText}
              </h1>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
              {phase.entries.map((entry, idx) => (
                <div
                  key={entry.entryKey}
                  className="surface-card px-5 py-3.5 flex items-center gap-3.5"
                >
                  <span className="font-code text-base font-extrabold w-8 h-8 rounded-full bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <p className="font-display text-xl xl:text-2xl font-bold leading-snug quip-text line-clamp-2">
                    {entry.text}
                  </p>
                </div>
              ))}
            </div>

            <div className="w-full flex flex-col items-center gap-2 shrink-0 pt-1">
              <div className="text-base font-bold text-[var(--ink-secondary)]">
                <span className="font-code text-[var(--ink-primary)]">
                  {phase.votedCount}/{phase.totalEligibleVoters}
                </span>{" "}
                ballots locked in
              </div>
              <TimerBar
                endsAt={phase.endsAt}
                totalMs={getPhaseTotalDurationMs(snapshot)}
                serverOffsetMs={serverOffsetMs}
                paused={snapshot.paused}
                pauseRemainingMs={snapshot.pauseRemainingMs}
                occurrenceKey={snapshot.occurrenceId}
                playTicks
                tvLarge
                showCallouts
                warningHint="Submit medals"
                urgentHint="Lock in your medals!"
                onUrgentChange={setIsTimerUrgent}
              />
            </div>
          </div>
        )}

        {/* 1080p-Safe 8-Entry Ranked Finale Results: Winner Spotlight + Compact 2-Col Medal Grid */}
        {phase.kind === "ranked_finale_result" && (() => {
          const winners = phase.entries.filter((e) => e.isWinner);
          const rest = phase.entries.filter((e) => !e.isWinner);

          return (
            <div className="max-w-6xl w-full mx-auto flex flex-col items-center gap-4 animate-deal">
              <div className="text-center max-w-4xl">
                <h1 className="font-display text-3xl xl:text-4xl font-extrabold">
                  Ranked Finale Results
                </h1>
                <p className="text-base text-[var(--ink-secondary)] mt-0.5 quip-text">
                  {phase.promptText}
                </p>
              </div>

              {!isResultRevealed ? (
                <div className="py-12">
                  <CrewVignetteChip gag={null} drumrollActive />
                </div>
              ) : (
                <>
                  {/* Winner Spotlight Row (or No-Winner Banner) */}
                  {winners.length > 0 ? (
                    <div
                      className={`w-full grid gap-3 ${
                        winners.length > 1 ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
                      }`}
                    >
                      {winners.map((entry, idx) => (
                        <div
                          key={entry.player.id}
                          className="paper-card paper-card-winner px-6 py-4 flex flex-wrap items-center justify-between gap-4 relative"
                        >
                          <div className="flex items-center gap-4 min-w-0 flex-1">
                            <div className="animate-winner-hop shrink-0">
                              <AvatarBadge
                                avatar={entry.player.avatar}
                                mood="happy"
                                size={68}
                                animated
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-display font-extrabold text-xl">
                                  {entry.player.name}
                                </span>
                                <span className="ink-stamp px-2.5 py-0.5 rounded-lg bg-[var(--accent-gold)] text-[#1A1816] text-xs font-extrabold">
                                  Crowd Favorite
                                </span>
                                {entry.usedBackupAnswer && (
                                  <span className="px-2 py-0.5 rounded-full bg-[var(--bg-surface-muted)] text-[var(--ink-secondary)] text-xs font-bold">
                                    Backup ½×
                                  </span>
                                )}
                              </div>
                              <p className="font-display text-2xl xl:text-3xl font-extrabold leading-snug mt-0.5 quip-text">
                                {entry.timedOut ? "No answer submitted" : entry.text}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {entry.goldCount > 0 && (
                              <span className="font-code text-xs font-extrabold px-2.5 py-1 rounded-full bg-[#FDF2D6] text-[#8A5A00]">
                                {entry.goldCount}G
                              </span>
                            )}
                            {entry.silverCount > 0 && (
                              <span className="font-code text-xs font-extrabold px-2.5 py-1 rounded-full bg-[#EAECEF] text-[#454D59]">
                                {entry.silverCount}S
                              </span>
                            )}
                            {entry.bronzeCount > 0 && (
                              <span className="font-code text-xs font-extrabold px-2.5 py-1 rounded-full bg-[#F7E4D4] text-[#8C4A19]">
                                {entry.bronzeCount}B
                              </span>
                            )}
                            <RollingNumber
                              value={entry.pointsEarned}
                              prefix="+"
                              playTicks={idx === 0}
                              durationMs={650}
                              className="font-code text-3xl xl:text-4xl font-extrabold text-[var(--accent-coral)] tabular-nums ml-2 min-w-[5ch] text-right"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-6 py-2.5 rounded-2xl bg-[var(--bg-surface-muted)] text-[var(--ink-secondary)] font-display text-xl font-extrabold">
                      No crowd favorite this round — 0 medals awarded
                    </div>
                  )}

                  {/* Compact 2-Column Medal Recap Grid (fits up to 7 runners-up in 1080p) */}
                  {rest.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 w-full">
                      {rest.map((entry, idx) => (
                        <div
                          key={entry.player.id}
                          style={{ animationDelay: `${idx * 45}ms` }}
                          className="paper-card animate-voter-ticket px-4 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <AvatarBadge
                              avatar={entry.player.avatar}
                              mood={entry.timedOut ? "shocked" : "idle"}
                              size={42}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-sm text-[var(--ink-secondary)] truncate">
                                  {entry.player.name}
                                </span>
                                {entry.usedBackupAnswer && (
                                  <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface-muted)] text-[10px] font-bold text-[var(--ink-secondary)]">
                                    ½×
                                  </span>
                                )}
                              </div>
                              <p className="font-display text-base xl:text-lg font-bold leading-snug quip-text line-clamp-2">
                                {entry.timedOut ? "No answer submitted" : entry.text}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {entry.goldCount > 0 && (
                              <span className="font-code text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-[#FDF2D6] text-[#8A5A00]">
                                {entry.goldCount}G
                              </span>
                            )}
                            {entry.silverCount > 0 && (
                              <span className="font-code text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-[#EAECEF] text-[#454D59]">
                                {entry.silverCount}S
                              </span>
                            )}
                            {entry.bronzeCount > 0 && (
                              <span className="font-code text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-[#F7E4D4] text-[#8C4A19]">
                                {entry.bronzeCount}B
                              </span>
                            )}
                            <span className="font-code text-lg xl:text-xl font-extrabold tabular-nums ml-1 min-w-[4.5ch] text-right">
                              +{entry.pointsEarned.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {snapshot.hostRemark && <HostRemarkBanner remark={snapshot.hostRemark} />}
                </>
              )}

              {/* Reserved Timer Row */}
              <div className="w-full flex justify-center pt-1 shrink-0">
                <TimerBar
                  endsAt={phase.endsAt}
                  totalMs={getPhaseTotalDurationMs(snapshot)}
                  serverOffsetMs={serverOffsetMs}
                  paused={snapshot.paused}
                  pauseRemainingMs={snapshot.pauseRemainingMs}
                  occurrenceKey={snapshot.occurrenceId}
                  tvLarge
                />
              </div>
            </div>
          );
        })()}

        {/* 1080p-Safe Final Podium with One-Time Staged Ceremony & Mounted Curtain-Call Tabs */}
        {phase.kind === "game_over" && (() => {
          const topScore = sortedPlayers[0]?.score ?? 0;
          const coChamps = sortedPlayers.filter((p) => p.score === topScore);
          const nonChamps = sortedPlayers.filter((p) => p.score < topScore);
          const headline =
            coChamps.length > 1
              ? `${coChamps.map((c) => c.name).join(" & ")} share the crown!`
              : `${sortedPlayers[0]?.name ?? "Winner"} takes the crown!`;
          const manyCoChamps = coChamps.length >= 3;
          const restStripPlayers = manyCoChamps ? nonChamps : sortedPlayers.slice(3);

          return (
            <div className="max-w-6xl w-full mx-auto flex flex-col items-center gap-4 animate-deal">
              <div className="text-center space-y-1.5">
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[var(--accent-gold-soft)] text-[#8A5A00] font-bold text-sm">
                  <TrophyIcon className="w-4 h-4" />
                  <span>Final Podium</span>
                </div>
                <h1
                  className={`font-display text-4xl xl:text-6xl font-extrabold motion-safe:transition-opacity motion-safe:duration-300 ${
                    currentPodiumStep >= 3 ? "opacity-100" : "opacity-0"
                  }`}
                >
                  {headline}
                </h1>

                {phase.highlights.length > 0 && (
                  <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-1 mt-1">
                    <button
                      type="button"
                      onClick={() => setPodiumTab("podium")}
                      className={`px-4 py-1.5 rounded-full text-sm font-extrabold transition cursor-pointer ${
                        podiumTab === "podium"
                          ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                          : "text-[var(--ink-secondary)]"
                      }`}
                    >
                      Podium &amp; Awards
                    </button>
                    <button
                      type="button"
                      onClick={() => setPodiumTab("highlights")}
                      className={`px-4 py-1.5 rounded-full text-sm font-extrabold transition cursor-pointer ${
                        podiumTab === "highlights"
                          ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                          : "text-[var(--ink-secondary)]"
                      }`}
                    >
                      Best Quips ({phase.highlights.length})
                    </button>
                  </div>
                )}
              </div>

              {/* Keep Podium & Awards mounted across tab toggles so scores & champion hop never replay */}
              <div className={podiumTab === "podium" ? "w-full space-y-4" : "hidden"}>
                {manyCoChamps ? (
                  /* 3+ tied champions: render every rank-one player equally crowned & sized */
                  <div className="flex flex-wrap justify-center gap-3.5 max-w-5xl mx-auto">
                    {coChamps.map((player, idx) => {
                      const visible = currentPodiumStep >= 3;
                      const portraitSize = coChamps.length <= 4 ? 76 : 60;
                      return (
                        <div
                          key={player.id}
                          className={`paper-card paper-card-winner px-5 py-5 text-center flex flex-col items-center gap-2 min-w-[168px] flex-1 max-w-[230px] motion-safe:transition-all motion-safe:duration-300 ease-out ${
                            visible
                              ? "opacity-100 translate-y-0"
                              : "opacity-0 motion-safe:translate-y-6 pointer-events-none"
                          }`}
                        >
                          <span className="font-code text-base font-extrabold text-[var(--ink-muted)] inline-flex items-center gap-1">
                            <CrownIcon className="w-4 h-4 text-[var(--accent-gold)]" />
                            <span>#1</span>
                          </span>
                          <div className={visible ? "animate-winner-hop" : ""}>
                            <AvatarBadge
                              avatar={player.avatar}
                              mood="happy"
                              size={portraitSize}
                              animated
                            />
                          </div>
                          <div className="font-display text-xl font-extrabold truncate max-w-full">
                            {player.name}
                          </div>
                          {visible ? (
                            <RollingNumber
                              value={player.score}
                              durationMs={650}
                              playTicks={idx === 0}
                              className="font-code text-2xl font-extrabold text-[var(--accent-coral)] tabular-nums"
                            />
                          ) : (
                            <span className="font-code text-2xl font-extrabold opacity-0">0</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* Staged Podium Top 3: 3rd (0ms) -> 2nd (300ms) -> 1st / 2-way co-champs (700ms) */
                  <div className="grid grid-cols-3 gap-4 items-end max-w-3xl mx-auto">
                    {[sortedPlayers[1], sortedPlayers[0], sortedPlayers[2]].map((player, slotIdx) => {
                      if (!player) return <div key={slotIdx} />;
                      const visualPlace = slotIdx === 1 ? 1 : slotIdx === 0 ? 2 : 3;
                      const actualRank = player.rank ?? visualPlace;
                      const isChampion = actualRank === 1;
                      const revealAtStep = isChampion ? 3 : visualPlace === 2 ? 2 : 1;
                      const visible = currentPodiumStep >= revealAtStep;
                      const heightClass = isChampion
                        ? "py-6"
                        : visualPlace === 2
                          ? "py-4"
                          : "py-3.5";
                      return (
                        <div
                          key={player.id}
                          className={`paper-card px-4 ${heightClass} text-center flex flex-col items-center gap-2 motion-safe:transition-all motion-safe:duration-300 ease-out ${
                            isChampion ? "paper-card-winner" : ""
                          } ${
                            visible
                              ? "opacity-100 translate-y-0"
                              : "opacity-0 motion-safe:translate-y-6 pointer-events-none"
                          }`}
                        >
                          <span className="font-code text-base font-extrabold text-[var(--ink-muted)] inline-flex items-center gap-1">
                            {isChampion && <CrownIcon className="w-4 h-4 text-[var(--accent-gold)]" />}
                            <span>#{actualRank}</span>
                          </span>
                          <div className={visible && isChampion ? "animate-winner-hop" : ""}>
                            <AvatarBadge
                              avatar={player.avatar}
                              mood={isChampion ? "happy" : "idle"}
                              size={isChampion ? 86 : 64}
                              animated={isChampion}
                            />
                          </div>
                          <div className="font-display text-xl xl:text-2xl font-extrabold truncate max-w-full">
                            {player.name}
                          </div>
                          {visible ? (
                            <RollingNumber
                              value={player.score}
                              durationMs={650}
                              playTicks={visualPlace === 1}
                              className="font-code text-2xl xl:text-3xl font-extrabold text-[var(--accent-coral)] tabular-nums"
                            />
                          ) : (
                            <span className="font-code text-2xl xl:text-3xl font-extrabold opacity-0">
                              0
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Remaining Players */}
                {restStripPlayers.length > 0 && (
                  <div
                    className={`flex flex-wrap justify-center gap-2.5 motion-safe:transition-opacity motion-safe:duration-300 ${
                      currentPodiumStep >= 3 ? "opacity-100" : "opacity-0"
                    }`}
                  >
                    {restStripPlayers.map((player, idx) => (
                      <div
                        key={player.id}
                        className="surface-outlined px-4 py-2 flex items-center gap-2.5"
                      >
                        <span className="font-code text-xs font-bold text-[var(--ink-muted)]">
                          #{player.rank ?? idx + 4}
                        </span>
                        <AvatarBadge avatar={player.avatar} mood="idle" size={32} />
                        <span className="font-bold text-base">{player.name}</span>
                        <span className="font-code text-base font-extrabold tabular-nums">
                          {player.score.toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Awards Strip (lands at +1200ms; zero translate transition under reduced motion) */}
                {phase.awards.length > 0 && (
                  <div
                    className={`grid grid-cols-1 sm:grid-cols-3 gap-3.5 max-w-5xl mx-auto motion-safe:transition-all motion-safe:duration-300 ${
                      currentPodiumStep >= 5
                        ? "opacity-100 translate-y-0"
                        : "opacity-0 motion-safe:translate-y-3 pointer-events-none"
                    }`}
                  >
                    {phase.awards.map((award) => (
                      <div
                        key={award.id}
                        className="surface-outlined p-3.5 flex items-center gap-3"
                      >
                        <AvatarBadge avatar={award.winnerAvatar} mood="happy" size={48} />
                        <div className="min-w-0">
                          <div className="font-display font-extrabold text-base">
                            {award.title}
                          </div>
                          <div className="text-sm font-semibold text-[var(--ink-secondary)] truncate">
                            {award.winnerName} · {award.statLabel}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {podiumTab === "highlights" && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5 w-full max-w-5xl animate-deal">
                  {phase.highlights.map((item) => (
                    <div
                      key={item.id}
                      className="paper-card p-6 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <p className="text-sm font-semibold text-[var(--ink-muted)] quip-text">
                          {item.promptText}
                        </p>
                        <p className="font-display text-2xl font-extrabold mt-2.5 leading-snug quip-text">
                          &ldquo;{item.quipText}&rdquo;
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AvatarBadge avatar={item.authorAvatar} mood="happy" size={38} />
                          <span className="text-base font-bold truncate">{item.authorName}</span>
                        </div>
                        <span className="font-code text-sm font-extrabold text-[var(--accent-coral)] shrink-0">
                          {item.wasSweep ? "SWEEP · " : ""}+{item.points.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {snapshot.hostRemark && currentPodiumStep >= 3 && (
                <HostRemarkBanner remark={snapshot.hostRemark} />
              )}

              {/* Reserved Replay Row */}
              {!isWatchOnly && (
                <div className="flex flex-wrap justify-center gap-3 pt-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => send({ type: "host:play_again" })}
                    className="px-8 py-3.5 rounded-2xl font-display text-xl font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] shadow-[var(--shadow-card)] hover:brightness-105 transition cursor-pointer"
                  >
                    Play Again (Same Crew)
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateNewRoom}
                    className="px-6 py-3.5 rounded-2xl font-display text-lg font-bold bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--ink-primary)] transition cursor-pointer"
                  >
                    New Room
                  </button>
                </div>
              )}
            </div>
          );
        })()}
      </main>

      {/* Corner Mini QR during mid-game for late Audience joins */}
      {inActiveGame && snapshot.network.qrUrl && (
        <div className="fixed bottom-4 left-4 hidden xl:flex items-center gap-2.5 surface-outlined px-3 py-2 opacity-85 hover:opacity-100 transition">
          <img
            src={snapshot.network.qrUrl}
            alt={`Join room ${snapshot.roomCode}`}
            className="w-11 h-11 rounded-md object-contain bg-[#FAF7F0]"
          />
          <div className="leading-tight">
            <div className="text-[11px] font-bold text-[var(--ink-secondary)]">Join Audience</div>
            <div className="font-code text-sm font-extrabold tracking-wider">
              {snapshot.roomCode}
            </div>
          </div>
        </div>
      )}

      {/* Floating Live Reactions from Phones */}
      <div className="pointer-events-none fixed bottom-8 right-10 z-30 flex flex-col items-end">
        {reactions.map((item) => (
          <div
            key={item.id}
            style={{ transform: `translateX(${item.offsetX}px)` }}
            className="animate-reaction surface-card px-3.5 py-2 flex items-center gap-2 mb-2"
          >
            <AvatarBadge avatar={item.senderAvatar} mood="happy" size={28} />
            <ReactionIcon kind={item.reaction} className="w-5 h-5 text-[var(--accent-coral)]" />
            <span className="text-xs font-bold">{item.senderName}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
