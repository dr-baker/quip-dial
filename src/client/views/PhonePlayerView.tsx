import { useCallback, useEffect, useRef, useState } from "react";
import { GAME_CONFIG } from "../../generated/config.js";
import type { AvatarId, ClientMessage, MedalRank, ReactionKind } from "../../shared/schemas.js";
import type { PlayerStateSnapshot, ServerMessage } from "../../shared/types.js";
import { AvatarBadge } from "../components/AvatarBadge.js";
import { OnAirLamp } from "../components/CrewOverlay.js";
import {
  CheckIcon,
  CloseIcon,
  CrownIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ReactionIcon,
  ShieldIcon,
  SkipIcon,
  TrophyIcon
} from "../components/Icons.js";
import { TimerBar, type TimerMilestone } from "../components/TimerBar.js";
import { usePartySocket } from "../lib/ws-client.js";

const PLAYER_SESSION_KEY = "quip_dial_player_session";
const DRAFT_STORAGE_PREFIX = "quip_dial_drafts_";

interface StoredPlayerSession {
  roomCode: string;
  playerId: string;
  reconnectToken: string;
}

interface RoomPreviewInfo {
  exists: boolean;
  playerCount: number;
  maxPlayers: number;
  inLobby: boolean;
  takenAvatars: AvatarId[];
  hasDisconnectedPlayers: boolean;
}

interface DraftStore {
  standard: Record<string, string>;
  threeLine: Record<string, [string, string, string]>;
  rankedFinaleByOcc: Record<string, string>;
}

const EMPTY_DRAFTS: DraftStore = {
  standard: {},
  threeLine: {},
  rankedFinaleByOcc: {}
};

function loadPlayerSession(): StoredPlayerSession | null {
  try {
    const raw = localStorage.getItem(PLAYER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPlayerSession>;
    if (
      typeof parsed.roomCode === "string" &&
      typeof parsed.playerId === "string" &&
      typeof parsed.reconnectToken === "string"
    ) {
      return {
        roomCode: parsed.roomCode,
        playerId: parsed.playerId,
        reconnectToken: parsed.reconnectToken
      };
    }
    return null;
  } catch {
    return null;
  }
}

function savePlayerSession(session: StoredPlayerSession | null): void {
  try {
    if (!session) localStorage.removeItem(PLAYER_SESSION_KEY);
    else localStorage.setItem(PLAYER_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors.
  }
}

function draftStorageKey(roomCode: string, playerId: string): string {
  return `${DRAFT_STORAGE_PREFIX}${roomCode}_${playerId}`;
}

function loadLocalDrafts(roomCode: string, playerId: string): DraftStore {
  try {
    const raw = localStorage.getItem(draftStorageKey(roomCode, playerId));
    if (!raw) return { standard: {}, threeLine: {}, rankedFinaleByOcc: {} };
    const parsed = JSON.parse(raw) as Partial<DraftStore>;
    return {
      standard: parsed.standard ?? {},
      threeLine: parsed.threeLine ?? {},
      rankedFinaleByOcc: parsed.rankedFinaleByOcc ?? {}
    };
  } catch {
    return { standard: {}, threeLine: {}, rankedFinaleByOcc: {} };
  }
}

function saveLocalDrafts(roomCode: string, playerId: string, drafts: DraftStore): void {
  try {
    localStorage.setItem(draftStorageKey(roomCode, playerId), JSON.stringify(drafts));
  } catch {
    // Ignore storage errors.
  }
}

function buzz(pattern: number | number[] = 14): void {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    navigator.vibrate(pattern);
  }
}

function getRandomAvatar(exclude: readonly AvatarId[] = []): AvatarId {
  const taken = new Set(exclude);
  const available = GAME_CONFIG.avatars.filter((a) => !taken.has(a.id as AvatarId));
  const pool = available.length > 0 ? available : GAME_CONFIG.avatars;
  return pool[Math.floor(Math.random() * pool.length)]!.id as AvatarId;
}

export function PhonePlayerView({
  initialRoomCode,
  onSwitchToTv
}: {
  initialRoomCode: string;
  onSwitchToTv: () => void;
}) {
  const [snapshot, setSnapshot] = useState<PlayerStateSnapshot | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);

  // Join form state
  const normalizedInitialCode = initialRoomCode.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
  const [roomCodeInput, setRoomCodeInput] = useState(() => normalizedInitialCode);
  const [editingRoomCode, setEditingRoomCode] = useState(() => normalizedInitialCode.length !== 4);
  const [roomPreview, setRoomPreview] = useState<RoomPreviewInfo | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [avatarInput, setAvatarInput] = useState<AvatarId>(() => getRandomAvatar());
  const [joining, setJoining] = useState(false);

  // Host-approved seat reclaim state
  const [showReclaimForm, setShowReclaimForm] = useState(false);
  const [reclaimNameInput, setReclaimNameInput] = useState("");
  const [reclaimPending, setReclaimPending] = useState<{
    requestId: string;
    confirmCode: string;
    playerName: string;
  } | null>(null);

  // Multi-prompt drafts & writing UI
  const [drafts, setDrafts] = useState<DraftStore>(EMPTY_DRAFTS);
  const [selectedTaskId, setSelectedTaskId] = useState<string>("");
  const [showBackupConfirm, setShowBackupConfirm] = useState(false);

  // Ranked Finale medal voting state (compact tap-order array + explicit swap target at capacity)
  const [medalOrder, setMedalOrder] = useState<string[]>([]);
  const [swapSlotIdx, setSwapSlotIdx] = useState<number | null>(null);
  const lastMedalOccRef = useRef<string>("");

  // Per-control pending states & tactile reaction feedback
  const [pendingVoteSide, setPendingVoteSide] = useState<"left" | "right" | null>(null);
  const [reactionPulseSeq, setReactionPulseSeq] = useState<Record<ReactionKind, number>>({
    laugh: 0,
    fire: 0,
    clap: 0,
    gasp: 0
  });
  const reactionTimesRef = useRef<number[]>([]);
  const pendingActionRef = useRef<string | null>(null);
  pendingActionRef.current = pendingAction;
  const confirmedQuipToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmedToast, setConfirmedToast] = useState<string | null>(null);

  // VIP Remote drawer + guarded end-phase confirmation
  const [vipOpen, setVipOpen] = useState(false);
  const [confirmEndPhase, setConfirmEndPhase] = useState(false);

  // Occurrence-keyed spoiler-free reveal gate + deferred header score
  const [revealedOccId, setRevealedOccId] = useState<string | null>(null);
  const [displayedScore, setDisplayedScore] = useState<number>(0);

  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const loadedDraftKeyRef = useRef<string>("");
  const draftSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const threeLineInputRefs = useRef<Array<HTMLInputElement | null>>([null, null, null]);
  const seedServerNowRef = useRef<(serverNow: number) => void>(() => {});

  const beginPending = useCallback((label: string) => {
    setPendingAction(label);
    if (pendingClearTimerRef.current) clearTimeout(pendingClearTimerRef.current);
    pendingClearTimerRef.current = setTimeout(() => {
      setPendingAction(null);
      setPendingVoteSide(null);
      pendingClearTimerRef.current = null;
    }, 4000);
  }, []);

  const clearPending = useCallback(() => {
    setPendingAction(null);
    setPendingVoteSide(null);
    if (pendingClearTimerRef.current) {
      clearTimeout(pendingClearTimerRef.current);
      pendingClearTimerRef.current = null;
    }
  }, []);

  const flashConfirmed = useCallback((label: string) => {
    buzz(18);
    setConfirmedToast(label);
    if (confirmedQuipToastTimerRef.current) clearTimeout(confirmedQuipToastTimerRef.current);
    confirmedQuipToastTimerRef.current = setTimeout(() => setConfirmedToast(null), 1600);
  }, []);

  const handleMessage = useCallback(
    (msg: ServerMessage) => {
      if (msg.type === "player:state") {
        seedServerNowRef.current(msg.state.serverNow);
        setReclaimPending(null);
        setShowReclaimForm(false);
        setSnapshot((prev) => {
          if (
            prev &&
            (prev.self.id !== msg.state.self.id || prev.roomCode !== msg.state.roomCode)
          ) {
            reactionTimesRef.current = [];
          }
          if (prev) {
            const hadPendingSend = pendingActionRef.current !== null;
            // Confirm ONLY genuine server-accepted ballots & submissions with one clean 18ms pulse
            if (prev.phase.kind === "voting" && msg.state.phase.kind === "voting") {
              if (!prev.phase.votedSide && msg.state.phase.votedSide) {
                clearPending();
                buzz(18);
              }
            } else if (prev.phase.kind === "voting" && msg.state.phase.kind !== "voting") {
              clearPending();
              if (
                !prev.phase.votedSide &&
                msg.state.phase.kind === "matchup_watch" &&
                msg.state.phase.role === "result_wait" &&
                msg.state.phase.didVote === true
              ) {
                buzz(18);
              }
            } else if (prev.phase.kind === "writing" && msg.state.phase.kind === "writing") {
              if (msg.state.phase.completedCount > prev.phase.completedCount) {
                clearPending();
                flashConfirmed("Quip in.");
              }
            } else if (prev.phase.kind === "writing" && msg.state.phase.kind !== "writing") {
              clearPending();
              if (hadPendingSend && prev.phase.pendingTasks.length > 0) {
                flashConfirmed("Quip in.");
              }
            } else if (
              prev.phase.kind === "ranked_finale_writing" &&
              msg.state.phase.kind === "ranked_finale_writing"
            ) {
              if (!prev.phase.submitted && msg.state.phase.submitted) {
                clearPending();
                flashConfirmed("Quip in.");
              }
            } else if (
              prev.phase.kind === "ranked_finale_writing" &&
              msg.state.phase.kind !== "ranked_finale_writing"
            ) {
              clearPending();
              if (hadPendingSend && !prev.phase.submitted) {
                flashConfirmed("Quip in.");
              }
            } else if (
              prev.phase.kind === "ranked_finale_voting" &&
              msg.state.phase.kind === "ranked_finale_voting"
            ) {
              if (!prev.phase.submittedPicks && msg.state.phase.submittedPicks) {
                clearPending();
                buzz(18);
              }
            } else if (
              prev.phase.kind === "ranked_finale_voting" &&
              msg.state.phase.kind !== "ranked_finale_voting"
            ) {
              clearPending();
              if (
                !prev.phase.submittedPicks &&
                msg.state.phase.kind === "ranked_finale_result" &&
                msg.state.phase.didVote === true
              ) {
                buzz(18);
              }
            } else if (prev.phase.kind !== msg.state.phase.kind) {
              clearPending();
            }

            // Gentle phone buzz whenever a new interactive turn opens
            if (prev.phase.kind !== msg.state.phase.kind) {
              if (
                msg.state.phase.kind === "writing" ||
                msg.state.phase.kind === "voting" ||
                msg.state.phase.kind === "ranked_finale_writing" ||
                msg.state.phase.kind === "ranked_finale_voting"
              ) {
                buzz([22, 36, 22]);
              }
            }
          } else {
            clearPending();
          }
          return msg.state;
        });
        setJoining(false);
        setErrorMsg(null);
        savePlayerSession({
          roomCode: msg.state.roomCode,
          playerId: msg.state.self.id,
          reconnectToken: msg.state.self.reconnectToken
        });
        return;
      }
      if (msg.type === "reclaim:pending") {
        setJoining(false);
        setReclaimPending({
          requestId: msg.requestId,
          confirmCode: msg.confirmCode,
          playerName: msg.playerName
        });
        setErrorMsg(null);
        return;
      }
      if (msg.type === "reclaim:denied") {
        setJoining(false);
        setReclaimPending(null);
        setErrorMsg(msg.reason);
        return;
      }
      if (msg.type === "kicked") {
        savePlayerSession(null);
        setSnapshot(null);
        setJoining(false);
        clearPending();
        setErrorMsg(msg.reason);
        return;
      }
      if (msg.type === "error") {
        setJoining(false);
        clearPending();
        setReclaimPending(null);
        if (msg.code === "SESSION_EXPIRED" || msg.code === "ROOM_NOT_FOUND") {
          savePlayerSession(null);
          setSnapshot(null);
        }
        setErrorMsg(msg.message);
      }
    },
    [clearPending]
  );

  const handleOpen = useCallback(
    (wsSend: (msg: ClientMessage) => boolean) => {
      const saved = loadPlayerSession();
      if (saved && (!normalizedInitialCode || saved.roomCode === normalizedInitialCode)) {
        wsSend({
          type: "player:reconnect",
          roomCode: saved.roomCode,
          playerId: saved.playerId,
          reconnectToken: saved.reconnectToken
        });
      }
    },
    [normalizedInitialCode]
  );

  const { status, send, serverOffsetMs, seedServerNow, reconnectNow } = usePartySocket({
    onMessage: handleMessage,
    onOpen: handleOpen
  });
  seedServerNowRef.current = seedServerNow;

  // Live room preview when entering or scanning a 4-letter code
  useEffect(() => {
    if (snapshot) return;
    if (roomCodeInput.length !== 4) {
      setRoomPreview(null);
      return;
    }
    let cancelled = false;
    void fetch(`/api/rooms/${roomCodeInput}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: RoomPreviewInfo | null) => {
        if (cancelled || !data) return;
        setRoomPreview(data);
        if (data.takenAvatars.includes(avatarInput)) {
          setAvatarInput(getRandomAvatar(data.takenAvatars));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [roomCodeInput, snapshot]);

  // Hydrate saved drafts from localStorage + server snapshot when entering a room or writing phase
  useEffect(() => {
    if (!snapshot) return;
    const storeId = `${snapshot.roomCode}:${snapshot.self.id}`;
    if (loadedDraftKeyRef.current !== storeId) {
      loadedDraftKeyRef.current = storeId;
      setDrafts(loadLocalDrafts(snapshot.roomCode, snapshot.self.id));
    }

    if (snapshot.phase.kind === "lobby") {
      // Clear previous game drafts when returning to lobby (Play Again).
      const cleared: DraftStore = { standard: {}, threeLine: {}, rankedFinaleByOcc: {} };
      setDrafts(cleared);
      saveLocalDrafts(snapshot.roomCode, snapshot.self.id, cleared);
      setMedalOrder([]);
      setSwapSlotIdx(null);
      lastMedalOccRef.current = "";
      setShowBackupConfirm(false);
      setConfirmEndPhase(false);
      return;
    }

    if (snapshot.phase.kind === "writing") {
      const tasks = snapshot.phase.pendingTasks;
      setDrafts((prev) => {
        let changed = false;
        const nextStandard = { ...prev.standard };
        const nextThreeLine = { ...prev.threeLine };
        for (const task of tasks) {
          if (!task.isThreeLine && task.savedDraft && !nextStandard[task.matchupId]) {
            nextStandard[task.matchupId] = task.savedDraft;
            changed = true;
          }
          if (task.isThreeLine && task.savedParts && !nextThreeLine[task.matchupId]) {
            nextThreeLine[task.matchupId] = [...task.savedParts];
            changed = true;
          }
        }
        return changed ? { ...prev, standard: nextStandard, threeLine: nextThreeLine } : prev;
      });
      if (tasks.length > 0 && !tasks.some((t) => t.matchupId === selectedTaskId)) {
        setSelectedTaskId(tasks[0]!.matchupId);
        setShowBackupConfirm(false);
      }
    } else if (snapshot.phase.kind === "ranked_finale_writing") {
      if (snapshot.phase.savedDraft) {
        const savedText = snapshot.phase.savedDraft;
        const occ = snapshot.occurrenceId;
        setDrafts((prev) =>
          prev.rankedFinaleByOcc[occ]
            ? prev
            : { ...prev, rankedFinaleByOcc: { ...prev.rankedFinaleByOcc, [occ]: savedText } }
        );
      }
    } else if (snapshot.phase.kind === "ranked_finale_voting") {
      if (lastMedalOccRef.current !== snapshot.occurrenceId) {
        lastMedalOccRef.current = snapshot.occurrenceId;
        setMedalOrder([]);
        setSwapSlotIdx(null);
      } else {
        const validKeys = new Set<string>(snapshot.phase.options.map((o) => o.entryKey));
        setMedalOrder((prev) => prev.filter((id) => validKeys.has(id)));
      }
    } else {
      setShowBackupConfirm(false);
      setConfirmEndPhase(false);
    }
  }, [snapshot, selectedTaskId]);

  const needsRevealHold = Boolean(
    snapshot &&
      snapshot.revealAt !== null &&
      ((snapshot.phase.kind === "matchup_watch" && snapshot.phase.role === "result_wait") ||
        snapshot.phase.kind === "ranked_finale_result")
  );
  const isResultRevealed = !needsRevealHold || revealedOccId === snapshot?.occurrenceId;

  // Occurrence-keyed spoiler-free reveal timer (zero frame-0 flash!)
  useEffect(() => {
    if (!snapshot || !needsRevealHold || snapshot.revealAt === null) return;
    if (revealedOccId === snapshot.occurrenceId) return;
    if (snapshot.paused) return;
    const waitMs = snapshot.revealAt - (Date.now() + serverOffsetMs);
    if (waitMs <= 0) {
      setRevealedOccId(snapshot.occurrenceId);
      return;
    }
    const occId = snapshot.occurrenceId;
    const timer = setTimeout(() => setRevealedOccId(occId), waitMs);
    return () => clearTimeout(timer);
  }, [snapshot?.occurrenceId, snapshot?.revealAt, snapshot?.paused, needsRevealHold, revealedOccId, serverOffsetMs]);

  // Defer header score jump until the ON AIR reveal flips; give short pulse on Sweep or Ranked Finale win
  useEffect(() => {
    if (!snapshot) return;
    if (isResultRevealed) {
      setDisplayedScore((prev) => {
        if (snapshot.self.score > prev) {
          const isBigWin =
            (snapshot.phase.kind === "matchup_watch" &&
              snapshot.phase.postRevealHeadline?.includes("SWEEP")) ||
            (snapshot.phase.kind === "ranked_finale_result" &&
              snapshot.phase.postRevealHeadline?.includes("won"));
          if (isBigWin) buzz(22);
        }
        return snapshot.self.score;
      });
    }
  }, [snapshot?.self.score, isResultRevealed, snapshot]);

  // Per-prompt debounce timers so editing Prompt B never cancels Prompt A's save
  const syncDraftToServer = useCallback(
    (payload: Extract<ClientMessage, { type: "player:save_draft" }>) => {
      const key = `${payload.kind}:${payload.matchupId ?? "ranked_finale"}`;
      const existing = draftSyncTimersRef.current.get(key);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        draftSyncTimersRef.current.delete(key);
        send(payload);
      }, 450);
      draftSyncTimersRef.current.set(key, timer);
    },
    [send]
  );

  // Clean up any pending draft debounce timers on unmount
  useEffect(() => {
    return () => {
      for (const t of draftSyncTimersRef.current.values()) clearTimeout(t);
      draftSyncTimersRef.current.clear();
    };
  }, []);

  // Flush active drafts immediately when the phone backgrounds/switches apps
  useEffect(() => {
    if (!snapshot) return;
    const flushAll = () => {
      if (snapshot.phase.kind === "writing") {
        for (const task of snapshot.phase.pendingTasks) {
          if (task.isThreeLine) {
            const parts = draftsRef.current.threeLine[task.matchupId];
            if (parts) {
              send({ type: "player:save_draft", kind: "three_line", matchupId: task.matchupId, parts });
            }
          } else {
            const text = draftsRef.current.standard[task.matchupId];
            if (typeof text === "string") {
              send({ type: "player:save_draft", kind: "standard", matchupId: task.matchupId, text });
            }
          }
        }
      } else if (snapshot.phase.kind === "ranked_finale_writing" && !snapshot.phase.submitted) {
        const text = draftsRef.current.rankedFinaleByOcc[snapshot.occurrenceId] ?? "";
        send({ type: "player:save_draft", kind: "ranked_finale", text });
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushAll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [snapshot, send]);

  const updateStandardDraft = (matchupId: string, text: string) => {
    if (!snapshot) return;
    const next: DraftStore = {
      ...draftsRef.current,
      standard: { ...draftsRef.current.standard, [matchupId]: text }
    };
    draftsRef.current = next;
    setDrafts(next);
    saveLocalDrafts(snapshot.roomCode, snapshot.self.id, next);
    syncDraftToServer({ type: "player:save_draft", kind: "standard", matchupId, text });
  };

  const updateThreeLineDraft = (matchupId: string, idx: 0 | 1 | 2, value: string) => {
    if (!snapshot) return;
    const existing = draftsRef.current.threeLine[matchupId] ?? ["", "", ""];
    const nextParts: [string, string, string] = [existing[0], existing[1], existing[2]];
    nextParts[idx] = value;
    const next: DraftStore = {
      ...draftsRef.current,
      threeLine: { ...draftsRef.current.threeLine, [matchupId]: nextParts }
    };
    draftsRef.current = next;
    setDrafts(next);
    saveLocalDrafts(snapshot.roomCode, snapshot.self.id, next);
    syncDraftToServer({ type: "player:save_draft", kind: "three_line", matchupId, parts: nextParts });
  };

  const updateRankedFinaleDraft = (text: string) => {
    if (!snapshot) return;
    const occ = snapshot.occurrenceId;
    const next: DraftStore = {
      ...draftsRef.current,
      rankedFinaleByOcc: { ...draftsRef.current.rankedFinaleByOcc, [occ]: text }
    };
    draftsRef.current = next;
    setDrafts(next);
    saveLocalDrafts(snapshot.roomCode, snapshot.self.id, next);
    syncDraftToServer({ type: "player:save_draft", kind: "ranked_finale", text });
  };

  const handleJoin = (asAudience = false) => {
    const code = roomCodeInput.trim().toUpperCase();
    const name = nameInput.trim();
    if (code.length !== 4) {
      setErrorMsg("Enter the 4-letter room code from the TV.");
      return;
    }
    if (!name) {
      setErrorMsg("Enter your name so friends recognize you.");
      return;
    }
    setErrorMsg(null);
    setJoining(true);
    buzz(14);
    const sent = send({
      type: "player:join",
      roomCode: code,
      name,
      avatar: avatarInput,
      asAudience
    });
    if (!sent) {
      setJoining(false);
      setErrorMsg("Connection lost. Wait a second and try again.");
    }
  };

  const handleRequestReclaim = () => {
    const code = roomCodeInput.trim().toUpperCase();
    const name = reclaimNameInput.trim();
    if (code.length !== 4 || !name) {
      setErrorMsg("Enter your exact player name to request your seat.");
      return;
    }
    setErrorMsg(null);
    setJoining(true);
    buzz(14);
    const sent = send({
      type: "player:request_reclaim",
      roomCode: code,
      name
    });
    if (!sent) {
      setJoining(false);
      setErrorMsg("Not connected yet. Try again in a moment.");
    }
  };

  const handleLeaveRoom = () => {
    send({ type: "player:leave" });
    savePlayerSession(null);
    reactionTimesRef.current = [];
    setSnapshot(null);
    setErrorMsg(null);
    clearPending();
  };

  const sendReaction = (reaction: ReactionKind) => {
    const now = Date.now();
    const recent = reactionTimesRef.current.filter((t) => now - t < 5000);
    if (recent.length >= 6) return; // Mirror server 6-per-5s throttle per participant
    if (send({ type: "player:react", reaction })) {
      recent.push(now);
      reactionTimesRef.current = recent;
      setReactionPulseSeq((prev) => ({ ...prev, [reaction]: prev[reaction] + 1 }));
    }
  };

  // Timer notifications + auto-submit ALL valid pending drafts at 1s left (backed up by server draft rescue)
  const handleTimerMilestone = useCallback(
    (sec: TimerMilestone) => {
      const isVotingPhase =
        snapshot?.phase.kind === "voting" || snapshot?.phase.kind === "ranked_finale_voting";
      if (sec === 15 && !isVotingPhase) {
        buzz([30, 50, 30]);
      } else if (sec === 5) {
        buzz(isVotingPhase ? 35 : [50, 40, 60]);
      } else if (sec === 1 && snapshot) {
        const phase = snapshot.phase;
        if (phase.kind === "writing") {
          for (const task of phase.pendingTasks) {
            if (task.isThreeLine) {
              const parts = draftsRef.current.threeLine[task.matchupId];
              if (parts && parts.every((p) => p.trim().length > 0)) {
                send({
                  type: "player:submit_three_line",
                  matchupId: task.matchupId,
                  parts,
                  usedBackupAnswer: false
                });
              }
            } else {
              const text = draftsRef.current.standard[task.matchupId] ?? "";
              if (text.trim().length > 0) {
                send({
                  type: "player:submit_quip",
                  matchupId: task.matchupId,
                  text,
                  usedBackupAnswer: false
                });
              }
            }
          }
        } else if (phase.kind === "ranked_finale_writing" && !phase.submitted) {
          const text = draftsRef.current.rankedFinaleByOcc[snapshot.occurrenceId] ?? "";
          if (text.trim().length > 0) {
            send({
              type: "player:submit_ranked_finale",
              text,
              usedBackupAnswer: false
            });
          }
        }
      }
    },
    [snapshot, send]
  );

  // --- SESSION REPLACED IN ANOTHER TAB ---
  if (status === "replaced") {
    return (
      <div className="phone-shell justify-center">
        <div className="surface-card p-6 text-center space-y-4 animate-deal">
          <h1 className="font-display text-2xl font-extrabold">Opened in another tab</h1>
          <p className="text-sm text-[var(--ink-secondary)]">
            Your seat moved to a newer browser tab so both tabs do not collide.
          </p>
          <button
            type="button"
            onClick={reconnectNow}
            className="w-full py-3.5 rounded-2xl font-display text-lg font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] cursor-pointer"
          >
            Use this tab instead
          </button>
        </div>
      </div>
    );
  }

  // --- JOIN SCREEN ---
  if (!snapshot) {
    const takenSet = new Set(roomPreview?.takenAvatars ?? []);
    const roomFullOrStarted = Boolean(
      roomPreview?.exists &&
        (!roomPreview.inLobby || roomPreview.playerCount >= roomPreview.maxPlayers)
    );

    return (
      <div className="phone-shell justify-between">
        <div>
          <header className="flex items-center justify-between pb-4">
            <span className="font-display text-2xl font-extrabold tracking-tight">Quip Dial</span>
            <button
              type="button"
              onClick={onSwitchToTv}
              className="text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              Host on TV
            </button>
          </header>

          {/* Host-approved seat reclaim flow */}
          {reclaimPending && (
            <div className="surface-card p-5 mb-4 space-y-2 text-center animate-deal border-2 border-[var(--accent-gold)]">
              <div className="font-display text-xl font-extrabold">
                Waiting for TV host approval...
              </div>
              <div className="inline-block font-code text-2xl font-extrabold tracking-[0.2em] px-4 py-1 rounded-xl bg-[var(--accent-gold-soft)] text-[#8A5A00]">
                CODE {reclaimPending.confirmCode}
              </div>
              <p className="text-sm text-[var(--ink-secondary)]">
                Ask the host to approve <strong>{reclaimPending.playerName}</strong> with matching code{" "}
                <strong className="font-code">{reclaimPending.confirmCode}</strong> on the TV.
              </p>
              <button
                type="button"
                onClick={() => {
                  send({ type: "player:cancel_reclaim", requestId: reclaimPending.requestId });
                  setReclaimPending(null);
                }}
                className="text-xs font-bold text-[var(--ink-muted)] underline cursor-pointer pt-1"
              >
                Cancel request
              </button>
            </div>
          )}

          {!reclaimPending && roomPreview?.hasDisconnectedPlayers && (
            <div className="surface-outlined p-3.5 mb-4 space-y-2.5 animate-deal">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[var(--ink-secondary)]">
                  Accidentally closed your tab?
                </span>
                <button
                  type="button"
                  onClick={() => setShowReclaimForm((v) => !v)}
                  className="text-xs font-extrabold text-[var(--accent-cobalt)] cursor-pointer"
                >
                  {showReclaimForm ? "Hide" : "Reclaim seat"}
                </button>
              </div>
              {showReclaimForm && (
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={reclaimNameInput}
                    onChange={(e) => setReclaimNameInput(e.target.value)}
                    placeholder="Your exact name"
                    maxLength={GAME_CONFIG.players.maxNameLength}
                    className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm font-bold"
                  />
                  <button
                    type="button"
                    disabled={joining || status !== "open" || !reclaimNameInput.trim()}
                    onClick={handleRequestReclaim}
                    className="px-4 py-2 rounded-xl bg-[var(--ink-primary)] text-[var(--bg-surface)] text-xs font-extrabold disabled:opacity-40 cursor-pointer"
                  >
                    Ask Host
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="surface-card p-5 space-y-5 animate-deal">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-extrabold">Join the room</h1>
                <p className="text-sm text-[var(--ink-secondary)] mt-0.5">
                  {roomFullOrStarted
                    ? "Seats are full or game started — join the Audience to vote."
                    : "Pick your name and character."}
                </p>
              </div>

              {!editingRoomCode && roomCodeInput.length === 4 && (
                <button
                  type="button"
                  onClick={() => setEditingRoomCode(true)}
                  className="px-3 py-1.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold shrink-0 cursor-pointer"
                >
                  <span className="font-code font-extrabold tracking-widest mr-1">
                    {roomCodeInput}
                  </span>
                  <span className="text-[var(--accent-cobalt)]">Change</span>
                </button>
              )}
            </div>

            {confirmedToast && (
        <div className="px-3.5 py-2 rounded-xl bg-[var(--accent-mint-soft)] text-[var(--accent-mint)] text-xs font-extrabold flex items-center justify-center gap-1.5 animate-medal-pop">
          <CheckIcon className="w-4 h-4" />
          <span>{confirmedToast}</span>
        </div>
      )}

      {errorMsg && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[var(--accent-coral-soft)] text-[var(--accent-coral)] text-sm font-semibold flex items-center justify-between gap-2">
                <span>{errorMsg}</span>
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="p-0.5 cursor-pointer"
                  aria-label="Dismiss error"
                >
                  <CloseIcon className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="space-y-4">
              {editingRoomCode && (
                <div>
                  <label
                    htmlFor="room-code"
                    className="block text-xs font-bold text-[var(--ink-secondary)] mb-1.5"
                  >
                    Room code
                  </label>
                  <input
                    id="room-code"
                    type="text"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoComplete="off"
                    maxLength={4}
                    value={roomCodeInput}
                    onChange={(e) =>
                      setRoomCodeInput(
                        e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4)
                      )
                    }
                    placeholder="ABCD"
                    className="w-full px-4 py-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--ink-primary)] font-code text-2xl font-extrabold tracking-[0.25em] uppercase text-center"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="player-name"
                  className="block text-xs font-bold text-[var(--ink-secondary)] mb-1.5"
                >
                  Your name
                </label>
                <input
                  id="player-name"
                  type="text"
                  autoComplete="nickname"
                  enterKeyHint="go"
                  maxLength={GAME_CONFIG.players.maxNameLength}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleJoin(roomFullOrStarted);
                  }}
                  placeholder="Alex"
                  className="w-full px-4 py-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--ink-primary)] text-base font-bold"
                />
              </div>

              <div>
                <span className="block text-xs font-bold text-[var(--ink-secondary)] mb-2">
                  Pick your character
                </span>
                <div className="grid grid-cols-5 gap-2">
                  {GAME_CONFIG.avatars.map((av) => {
                    const id = av.id as AvatarId;
                    const selected = avatarInput === id;
                    const taken = takenSet.has(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          buzz(8);
                          setAvatarInput(id);
                        }}
                        className={`p-1.5 rounded-xl flex flex-col items-center gap-1 border transition cursor-pointer relative ${
                          selected
                            ? "bg-[var(--bg-canvas)] border-[var(--ink-primary)] ring-2 ring-[var(--ink-primary)]"
                            : taken
                              ? "bg-transparent border-[var(--border-subtle)] opacity-55"
                              : "bg-transparent border-[var(--border-subtle)]"
                        }`}
                        aria-label={`Select ${av.label} (${av.tagline})`}
                        aria-pressed={selected}
                      >
                        <AvatarBadge avatar={id} mood={selected ? "happy" : "idle"} size={42} />
                        <span className="text-[10px] font-bold text-[var(--ink-primary)] leading-tight truncate max-w-full">
                          {av.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={joining || status !== "open"}
                onClick={() => handleJoin(roomFullOrStarted)}
                className="w-full py-4 rounded-2xl font-display text-xl font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] shadow-[var(--shadow-card)] active:scale-[0.99] disabled:opacity-50 transition cursor-pointer"
              >
                {joining
                  ? "Joining..."
                  : status !== "open"
                    ? "Connecting..."
                    : roomFullOrStarted
                      ? "Join Audience"
                      : "Join Game"}
              </button>

              {!roomFullOrStarted && (
                <button
                  type="button"
                  disabled={joining || status !== "open"}
                  onClick={() => handleJoin(true)}
                  className="w-full py-2.5 rounded-xl text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition cursor-pointer"
                >
                  Just watching? Join as Audience
                </button>
              )}
            </div>
          </div>
        </div>

        <footer className="text-center text-xs text-[var(--ink-muted)] pt-4">
          Drafts save automatically so you never lose a joke at the buzzer.
        </footer>
      </div>
    );
  }

  // --- CONNECTED PLAYER CONTROLLER ---
  const phase = snapshot.phase;
  const self = snapshot.self;
  const schedule = GAME_CONFIG.timers[snapshot.timerPreset];
  const inActiveGame = phase.kind !== "lobby" && phase.kind !== "game_over";
  const socketReady = status === "open";
  const actionDisabled = !socketReady || Boolean(pendingAction);

  const toggleMedalPick = (entryKey: string, maxMedals: number) => {
    setMedalOrder((prev) => {
      const existingIdx = prev.indexOf(entryKey);
      if (swapSlotIdx !== null && swapSlotIdx < prev.length) {
        setSwapSlotIdx(null);
        if (existingIdx === swapSlotIdx) {
          return prev;
        }
        const next = [...prev];
        if (existingIdx !== -1) {
          // Direct swap between two already-ranked answers
          const displaced = next[swapSlotIdx]!;
          next[swapSlotIdx] = entryKey;
          next[existingIdx] = displaced;
        } else {
          next[swapSlotIdx] = entryKey;
        }
        return next;
      }
      if (existingIdx !== -1) {
        // Removing compacts ranks cleanly so Gold is never left empty
        return prev.filter((id) => id !== entryKey);
      }
      if (prev.length >= maxMedals) {
        // At capacity: do not silently overwrite; prompt explicit rank tap to swap
        return prev;
      }
      return [...prev, entryKey];
    });
  };

  const getMedalForKey = (entryKey: string): MedalRank | null => {
    const idx = medalOrder.indexOf(entryKey);
    if (idx === 0) return "gold";
    if (idx === 1) return "silver";
    if (idx === 2) return "bronze";
    return null;
  };

  const selectedMedalCount = medalOrder.length;

  const selfHeaderMood =
    phase.kind === "writing" && phase.pendingTasks.length > 0
      ? "thinking"
      : phase.kind === "writing" || phase.kind === "game_over"
        ? "happy"
        : "idle";

  return (
    <div className="phone-shell justify-between gap-3">
      {/* Compact Phone Header */}
      <header className="space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <AvatarBadge avatar={self.avatar} mood={selfHeaderMood} size={38} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-sm truncate">{self.name}</span>
                {self.isVip && <CrownIcon className="w-3.5 h-3.5 text-[var(--accent-gold)] shrink-0" />}
                {self.isAudience && (
                  <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)]">
                    Audience
                  </span>
                )}
              </div>
              <div className="font-code text-xs text-[var(--ink-muted)] tabular-nums">
                {snapshot.roomCode}
                {!self.isAudience && ` · ${displayedScore.toLocaleString()} pts`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {self.isVip && (
              <button
                type="button"
                onClick={() => {
                  setVipOpen((v) => !v);
                  setConfirmEndPhase(false);
                }}
                className={`px-2.5 py-1 rounded-full text-xs font-extrabold border cursor-pointer transition ${
                  vipOpen
                    ? "bg-[var(--ink-primary)] text-[var(--bg-surface)] border-[var(--ink-primary)]"
                    : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-subtle)]"
                }`}
              >
                VIP Remote
              </button>
            )}

            {status === "reconnecting" ? (
              <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[var(--accent-coral-soft)] text-[var(--accent-coral)]">
                Reconnecting
              </span>
            ) : (
              <button
                type="button"
                onClick={handleLeaveRoom}
                className="text-xs font-bold text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                Leave
              </button>
            )}
          </div>
        </div>

        {/* Collapsible VIP Couch Remote Drawer */}
        {self.isVip && vipOpen && (
          <div className="p-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5 animate-deal">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                disabled={!socketReady}
                onClick={() => {
                  buzz(10);
                  send({
                    type: "player:set_music_level",
                    level: snapshot.musicLevel === "off" ? "on" : "off"
                  });
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer disabled:opacity-40 ${
                  snapshot.musicLevel === "off"
                    ? "bg-[var(--bg-surface-muted)] text-[var(--ink-muted)] border-transparent"
                    : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] border-[var(--border-subtle)]"
                }`}
              >
                <MusicIcon off={snapshot.musicLevel === "off"} className="w-3.5 h-3.5" />
                <span>{snapshot.musicLevel === "off" ? "Music Off" : "Music On"}</span>
              </button>

              {inActiveGame && (
                <>
                  <button
                    type="button"
                    disabled={!socketReady}
                    onClick={() => {
                      buzz(10);
                      send({ type: "player:toggle_pause" });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold bg-[var(--bg-canvas)] border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40"
                  >
                    {snapshot.paused ? <PlayIcon className="w-3.5 h-3.5" /> : <PauseIcon className="w-3.5 h-3.5" />}
                    <span>{snapshot.paused ? "Resume" : "Pause"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!socketReady}
                    onClick={() => {
                      buzz(10);
                      send({ type: "player:extend_timer", extraMs: 15000 });
                    }}
                    className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-full text-xs font-bold bg-[var(--bg-canvas)] border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40"
                  >
                    <PlusIcon className="w-3.5 h-3.5" />
                    <span>15s</span>
                  </button>

                  {snapshot.canSkipBit && (
                    <button
                      type="button"
                      disabled={!socketReady}
                      onClick={() => {
                        buzz(10);
                        send({
                          type: "player:skip_bit",
                          occurrenceId: snapshot.occurrenceId
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold bg-[var(--accent-gold-soft)] text-[#8A5A00] border border-[var(--accent-gold)] cursor-pointer disabled:opacity-40"
                    >
                      <SkipIcon className="w-3.5 h-3.5" />
                      <span>Skip Bit</span>
                    </button>
                  )}

                  {!snapshot.canSkipBit && (
                    <button
                      type="button"
                      disabled={!socketReady}
                      onClick={() => {
                        if (!confirmEndPhase) {
                          setConfirmEndPhase(true);
                          return;
                        }
                        buzz(14);
                        setConfirmEndPhase(false);
                        send({ type: "player:advance_phase" });
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer disabled:opacity-40 ${
                        confirmEndPhase
                          ? "bg-[var(--accent-coral)] text-[#FAF7F0] border-[var(--accent-coral)]"
                          : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] border-[var(--border-subtle)]"
                      }`}
                    >
                      <SkipIcon className="w-3.5 h-3.5" />
                      <span>{confirmEndPhase ? "Tap again to end phase" : "End phase early"}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </header>

      {!socketReady && (
        <div className="px-3.5 py-2 rounded-xl bg-[var(--accent-gold-soft)] text-[#8A5A00] text-xs font-bold text-center">
          Reconnecting to the room... Your drafts are safe.
        </div>
      )}

      {confirmedToast && (
        <div className="px-3.5 py-2 rounded-xl bg-[var(--accent-mint-soft)] text-[var(--accent-mint)] text-xs font-extrabold flex items-center justify-center gap-1.5 animate-medal-pop">
          <CheckIcon className="w-4 h-4" />
          <span>{confirmedToast}</span>
        </div>
      )}

      {errorMsg && (
        <div className="px-3.5 py-2.5 rounded-xl bg-[var(--accent-coral-soft)] text-[var(--accent-coral)] text-sm font-semibold flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} aria-label="Dismiss error">
            <CloseIcon className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Controller Content */}
      <main className="flex-1 flex flex-col justify-center overflow-y-auto py-1">
        {phase.kind === "lobby" && (
          <div className="surface-card p-6 text-center space-y-5 animate-deal">
            <div className="flex justify-center">
              <AvatarBadge avatar={self.avatar} mood="happy" size={84} animated />
            </div>
            <div>
              <h1 className="font-display text-2xl font-extrabold">
                {self.isAudience ? "You're in the Audience!" : "You're in!"}
              </h1>
              <p className="text-sm text-[var(--ink-secondary)] mt-1">
                {phase.canStart
                  ? `${phase.playerCount} players ready on the TV.`
                  : `Waiting for ${phase.minPlayers - phase.playerCount} more player${
                      phase.minPlayers - phase.playerCount === 1 ? "" : "s"
                    }...`}
              </p>
            </div>

            {!self.isAudience && (
              <div className="pt-2">
                <div className="text-xs font-bold text-[var(--ink-muted)] mb-2">Switch character</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {GAME_CONFIG.avatars.map((av) => {
                    const id = av.id as AvatarId;
                    const isMine = self.avatar === id;
                    const takenByOther = !isMine && phase.takenAvatars.includes(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={!socketReady}
                        onClick={() => {
                          buzz(8);
                          send({ type: "player:update_profile", avatar: id });
                        }}
                        className={`p-1 rounded-xl flex flex-col items-center gap-0.5 transition cursor-pointer ${
                          isMine
                            ? "ring-2 ring-[var(--ink-primary)] bg-[var(--bg-canvas)]"
                            : takenByOther
                              ? "opacity-45"
                              : "opacity-80"
                        }`}
                        aria-label={`Change character to ${av.label}`}
                      >
                        <AvatarBadge avatar={id} mood={isMine ? "happy" : "idle"} size={36} />
                        <span className="text-[10px] font-bold truncate max-w-full">{av.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {self.isVip && (
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                <button
                  type="button"
                  disabled={!phase.canStart || actionDisabled}
                  onClick={() => {
                    buzz(16);
                    beginPending("Starting...");
                    send({ type: "player:start_game" });
                  }}
                  className="w-full py-4 rounded-2xl font-display text-xl font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] shadow-[var(--shadow-card)] disabled:opacity-40 transition cursor-pointer"
                >
                  {pendingAction
                    ? pendingAction
                    : phase.canStart
                      ? "Everybody's In — Start!"
                      : `Need ${phase.minPlayers} Players`}
                </button>
                <p className="text-xs text-[var(--ink-muted)]">
                  You&apos;re VIP! Start and run the clock right from the couch.
                </p>
              </div>
            )}
          </div>
        )}

        {phase.kind === "round_intro" && (
          <div className="surface-card p-7 text-center space-y-3 animate-deal">
            <div className="flex justify-center">
              <AvatarBadge avatar={self.avatar} mood="happy" size={72} animated />
            </div>
            <h1 className="font-display text-3xl font-extrabold">{phase.label}</h1>
            <p className="text-base text-[var(--ink-secondary)]">{phase.subtitle}</p>
          </div>
        )}

        {phase.kind === "writing" && (
          <div className="space-y-3.5 animate-deal">
            <TimerBar
              endsAt={phase.endsAt}
              totalMs={phase.isThreeLine ? schedule.writingFinalMs : schedule.writingStandardMs}
              serverOffsetMs={serverOffsetMs}
              paused={snapshot.paused}
              pauseRemainingMs={snapshot.pauseRemainingMs}
              occurrenceKey={snapshot.occurrenceId}
              compact
              showCallouts={phase.pendingTasks.length > 0}
              urgentHint="Drafts auto-save & submit!"
              onMilestone={phase.pendingTasks.length > 0 ? handleTimerMilestone : undefined}
            />

            {phase.pendingTasks.length === 0 ? (
              <div className="surface-card p-7 text-center space-y-3">
                <div className="flex justify-center">
                  <AvatarBadge avatar={self.avatar} mood="happy" size={76} animated />
                </div>
                <h1 className="font-display text-2xl font-extrabold">All locked in!</h1>
                <p className="text-sm text-[var(--ink-secondary)]">
                  Waiting for everyone else to finish. Look up at the TV.
                </p>
              </div>
            ) : (
              (() => {
                const task =
                  phase.pendingTasks.find((t) => t.matchupId === selectedTaskId) ??
                  phase.pendingTasks[0]!;
                const standardVal = drafts.standard[task.matchupId] ?? "";
                const threeLineVal = drafts.threeLine[task.matchupId] ?? ["", "", ""];

                return (
                  <div className="surface-card p-4 sm:p-5 space-y-3.5">
                    {/* Multi-prompt switcher so players can draft both prompts freely */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)]">
                        {phase.pendingTasks.length === 1
                          ? "1 prompt left"
                          : `${phase.pendingTasks.length} prompts left`}
                      </span>
                      {phase.pendingTasks.length > 1 && (
                        <div className="flex gap-1.5">
                          {phase.pendingTasks.map((t, i) => {
                            const active = t.matchupId === task.matchupId;
                            const hasDraft = t.isThreeLine
                              ? (drafts.threeLine[t.matchupId]?.some((p) => p.trim().length > 0) ?? false)
                              : (drafts.standard[t.matchupId]?.trim().length ?? 0) > 0;
                            return (
                              <button
                                key={t.matchupId}
                                type="button"
                                onClick={() => {
                                  setSelectedTaskId(t.matchupId);
                                  setShowBackupConfirm(false);
                                }}
                                className={`px-2.5 py-1 rounded-full text-xs font-extrabold cursor-pointer transition ${
                                  active
                                    ? "bg-[var(--ink-primary)] text-[var(--bg-surface)]"
                                    : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] border border-[var(--border-subtle)]"
                                }`}
                              >
                                #{i + 1}
                                {hasDraft ? " •" : ""}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {task.isThreeLine && (
                        <span className="text-xs font-extrabold text-[var(--accent-coral)]">
                          Three-Line Duel
                        </span>
                      )}
                    </div>

                    <h1 className="font-display text-xl sm:text-2xl font-extrabold leading-snug quip-text">
                      {task.promptText}
                    </h1>

                    {task.isThreeLine ? (
                      <div className="space-y-2.5">
                        {([0, 1, 2] as const).map((idx) => (
                          <div key={idx}>
                            <label className="sr-only" htmlFor={`tp-${idx}`}>
                              Line {idx + 1}
                            </label>
                            <input
                              ref={(el) => {
                                threeLineInputRefs.current[idx] = el;
                              }}
                              id={`tp-${idx}`}
                              type="text"
                              enterKeyHint={idx < 2 ? "next" : "done"}
                              maxLength={GAME_CONFIG.players.maxThreeLinePartLength}
                              value={threeLineVal[idx]}
                              onChange={(e) => updateThreeLineDraft(task.matchupId, idx, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && idx < 2) {
                                  e.preventDefault();
                                  threeLineInputRefs.current[idx + 1]?.focus();
                                }
                              }}
                              placeholder={
                                idx === 0
                                  ? "Line 1 (setup)..."
                                  : idx === 1
                                    ? "Line 2 (build)..."
                                    : "Line 3 (punchline)..."
                              }
                              className="w-full px-3.5 py-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--ink-primary)] text-base font-semibold"
                            />
                          </div>
                        ))}

                        <div className="sticky bottom-0 pt-2 bg-[var(--bg-surface)] space-y-2">
                          <button
                            type="button"
                            disabled={
                              actionDisabled || threeLineVal.some((p) => p.trim().length === 0)
                            }
                            onClick={() => {
                              buzz(16);
                              beginPending("Sending...");
                              send({
                                type: "player:submit_three_line",
                                matchupId: task.matchupId,
                                parts: threeLineVal,
                                usedBackupAnswer: false
                              });
                            }}
                            className="w-full py-3.5 rounded-2xl font-display text-lg font-extrabold bg-[var(--accent-cobalt)] text-[#FAF7F0] disabled:opacity-40 transition cursor-pointer"
                          >
                            {pendingAction ?? "Submit 3-Line Quip"}
                          </button>

                          {!showBackupConfirm ? (
                            <button
                              type="button"
                              disabled={actionDisabled}
                              onClick={() => setShowBackupConfirm(true)}
                              className="w-full py-2.5 px-3 rounded-xl border border-[var(--border-subtle)] text-xs font-bold text-[var(--ink-secondary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <ShieldIcon className="w-3.5 h-3.5" />
                              <span>Preview Backup Answer (50% pts)</span>
                            </button>
                          ) : (
                            <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
                              <p className="text-xs font-bold text-[var(--ink-primary)] quip-text">
                                {(task.threeLineBackupPreview ?? ["One", "Two", "Three"]).join(" / ")}
                              </p>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={actionDisabled}
                                  onClick={() => {
                                    buzz(12);
                                    beginPending("Sending...");
                                    send({
                                      type: "player:submit_three_line",
                                      matchupId: task.matchupId,
                                      parts: task.threeLineBackupPreview ?? ["One", "Two", "Three"],
                                      usedBackupAnswer: true
                                    });
                                  }}
                                  className="flex-1 py-2 rounded-xl bg-[var(--ink-primary)] text-[var(--bg-surface)] text-xs font-extrabold cursor-pointer"
                                >
                                  Use this quip (50% pts)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowBackupConfirm(false)}
                                  className="px-3 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-bold cursor-pointer"
                                >
                                  Back
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <textarea
                          rows={3}
                          maxLength={GAME_CONFIG.players.maxAnswerLength}
                          value={standardVal}
                          onChange={(e) => updateStandardDraft(task.matchupId, e.target.value)}
                          placeholder="Type your funniest answer..."
                          className="w-full px-4 py-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--ink-primary)] text-base font-semibold resize-none"
                        />
                        <div className="flex justify-between text-xs text-[var(--ink-muted)] font-code">
                          <span>Draft saved automatically</span>
                          <span>
                            {standardVal.length}/{GAME_CONFIG.players.maxAnswerLength}
                          </span>
                        </div>

                        <div className="sticky bottom-0 pt-1 bg-[var(--bg-surface)] space-y-2">
                          <button
                            type="button"
                            disabled={actionDisabled || standardVal.trim().length === 0}
                            onClick={() => {
                              buzz(16);
                              beginPending("Sending...");
                              send({
                                type: "player:submit_quip",
                                matchupId: task.matchupId,
                                text: standardVal,
                                usedBackupAnswer: false
                              });
                            }}
                            className="w-full py-3.5 rounded-2xl font-display text-lg font-extrabold bg-[var(--accent-cobalt)] text-[#FAF7F0] disabled:opacity-40 transition cursor-pointer"
                          >
                            {pendingAction ?? "Submit Quip"}
                          </button>

                          {!showBackupConfirm ? (
                            <button
                              type="button"
                              disabled={actionDisabled}
                              onClick={() => setShowBackupConfirm(true)}
                              className="w-full py-2.5 px-3 rounded-xl border border-[var(--border-subtle)] text-xs font-bold text-[var(--ink-secondary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <ShieldIcon className="w-3.5 h-3.5" />
                              <span>Stuck? Preview Backup Answer (50% pts)</span>
                            </button>
                          ) : (
                            <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
                              <p className="text-sm font-bold text-[var(--ink-primary)] quip-text">
                                &ldquo;{task.backupAnswerPreview}&rdquo;
                              </p>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={actionDisabled}
                                  onClick={() => {
                                    buzz(12);
                                    beginPending("Sending...");
                                    send({
                                      type: "player:submit_quip",
                                      matchupId: task.matchupId,
                                      text: task.backupAnswerPreview,
                                      usedBackupAnswer: true
                                    });
                                  }}
                                  className="flex-1 py-2 rounded-xl bg-[var(--ink-primary)] text-[var(--bg-surface)] text-xs font-extrabold cursor-pointer"
                                >
                                  Use this quip (50% pts)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowBackupConfirm(false)}
                                  className="px-3 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-bold cursor-pointer"
                                >
                                  Back
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        )}

        {phase.kind === "matchup_watch" && (
          <div className="surface-card p-7 text-center space-y-4 animate-deal">
            {phase.role === "result_wait" ? (
              <div className="flex justify-center">
                <OnAirLamp
                  gold={isResultRevealed}
                  label={isResultRevealed ? "REVEALED" : "ON AIR"}
                  compact
                />
              </div>
            ) : (
              <div className="flex justify-center">
                <AvatarBadge
                  avatar={self.avatar}
                  mood={phase.role === "author" ? "shocked" : "idle"}
                  size={72}
                />
              </div>
            )}
            <p className="text-xs font-bold text-[var(--ink-muted)] quip-text">
              {phase.promptText}
            </p>
            <h1 className="font-display text-2xl font-extrabold">
              {phase.role === "result_wait" && isResultRevealed && phase.postRevealHeadline
                ? phase.postRevealHeadline
                : phase.headline}
            </h1>
            {(phase.role === "result_wait"
              ? isResultRevealed
                ? phase.postRevealSubline
                : phase.subline
              : phase.subline) && (
              <p className="text-sm text-[var(--ink-secondary)]">
                {phase.role === "result_wait" && isResultRevealed && phase.postRevealSubline
                  ? phase.postRevealSubline
                  : phase.subline}
              </p>
            )}
          </div>
        )}

        {phase.kind === "voting" && (
          <div className="space-y-4 animate-deal">
            <TimerBar
              endsAt={phase.endsAt}
              totalMs={schedule.votingStandardMs}
              serverOffsetMs={serverOffsetMs}
              paused={snapshot.paused}
              pauseRemainingMs={snapshot.pauseRemainingMs}
              occurrenceKey={snapshot.occurrenceId}
              compact
              showCallouts={!phase.votedSide}
              warningHint="Pick a quip"
              urgentHint="Tap a winner!"
              onMilestone={!phase.votedSide ? handleTimerMilestone : undefined}
            />

            <p className="font-display text-lg font-extrabold text-center leading-snug quip-text">
              {phase.promptText}
            </p>

            {phase.votedSide ? (
              <div className="surface-card p-6 text-center space-y-2 animate-medal-pop">
                <div className="w-11 h-11 rounded-full bg-[var(--accent-mint-soft)] text-[var(--accent-mint)] flex items-center justify-center mx-auto">
                  <CheckIcon className="w-6 h-6" />
                </div>
                <h2 className="font-display text-xl font-extrabold">Vote in. Eyes up.</h2>
              </div>
            ) : (
              <div className="space-y-3">
                {(
                  [
                    {
                      side: "left" as const,
                      label: "Quip A",
                      text: phase.leftText,
                      parts: phase.leftParts,
                      accent: "var(--accent-coral)"
                    },
                    {
                      side: "right" as const,
                      label: "Quip B",
                      text: phase.rightText,
                      parts: phase.rightParts,
                      accent: "var(--accent-cobalt)"
                    }
                  ] as const
                ).map((option) => {
                  const isSendingThis = pendingVoteSide === option.side;
                  const isOtherSending = pendingVoteSide !== null && !isSendingThis;
                  return (
                    <button
                      key={option.side}
                      type="button"
                      disabled={actionDisabled}
                      onClick={() => {
                        setPendingVoteSide(option.side);
                        beginPending("Sending...");
                        const ok = send({
                          type: "player:cast_vote",
                          matchupId: phase.matchupId,
                          side: option.side
                        });
                        if (!ok) clearPending();
                      }}
                      className={`w-full surface-card p-5 text-left active:scale-[0.98] transition duration-120 cursor-pointer space-y-2 ${
                        isSendingThis
                          ? "ring-2 ring-[var(--ink-primary)]"
                          : isOtherSending
                            ? "opacity-55"
                            : "hover:brightness-[0.98]"
                      }`}
                    >
                      <span
                        className="text-xs font-extrabold uppercase tracking-wider"
                        style={{ color: option.accent }}
                      >
                        {isSendingThis ? "Sending..." : `Tap to vote · ${option.label}`}
                      </span>
                      {option.parts ? (
                        <ol className="space-y-1 font-display text-lg font-bold quip-text">
                          {option.parts.map((line, i) => (
                            <li key={i}>
                              <span className="font-code text-xs text-[var(--ink-muted)] mr-2">
                                {i + 1}.
                              </span>
                              {line}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <div className="font-display text-xl font-extrabold leading-snug quip-text">
                          {option.text}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {phase.kind === "scoreboard" && (
          <div className="surface-card p-7 text-center space-y-3 animate-deal">
            <div className="flex justify-center">
              <AvatarBadge
                avatar={self.avatar}
                mood={phase.rank === 1 ? "happy" : "idle"}
                size={72}
                animated={phase.rank === 1}
              />
            </div>
            <h1 className="font-display text-2xl font-extrabold">
              Round {phase.completedRound} complete
            </h1>
            {!self.isAudience && (
              <p className="font-code text-3xl font-extrabold text-[var(--accent-coral)] tabular-nums">
                #{phase.rank} · {phase.score.toLocaleString()} pts
              </p>
            )}
            <p className="text-sm text-[var(--ink-secondary)]">Check the TV for full standings.</p>
          </div>
        )}

        {phase.kind === "ranked_finale_writing" && (
          <div className="space-y-3.5 animate-deal">
            <TimerBar
              endsAt={phase.endsAt}
              totalMs={schedule.writingFinalMs}
              serverOffsetMs={serverOffsetMs}
              paused={snapshot.paused}
              pauseRemainingMs={snapshot.pauseRemainingMs}
              occurrenceKey={snapshot.occurrenceId}
              compact
              showCallouts={!phase.submitted}
              urgentHint="Draft auto-saves!"
              onMilestone={!phase.submitted ? handleTimerMilestone : undefined}
            />

            {phase.submitted ? (
              <div className="surface-card p-7 text-center space-y-3">
                <div className="flex justify-center">
                  <AvatarBadge avatar={self.avatar} mood="happy" size={76} animated />
                </div>
                <h1 className="font-display text-2xl font-extrabold">Final quip locked!</h1>
                <p className="text-sm text-[var(--ink-secondary)]">
                  Get ready to hand out Gold, Silver, and Bronze medals.
                </p>
              </div>
            ) : (
              (() => {
                const currentRankedFinale = drafts.rankedFinaleByOcc[snapshot.occurrenceId] ?? "";
                return (
                  <div className="surface-card p-5 space-y-3.5">
                    {phase.acronym && (
                      <div className="inline-block font-code text-2xl font-extrabold tracking-[0.2em] px-4 py-1.5 rounded-xl bg-[var(--ink-primary)] text-[var(--bg-surface)]">
                        {phase.acronym}
                      </div>
                    )}
                    <h1 className="font-display text-2xl font-extrabold leading-snug quip-text">
                      {phase.promptText}
                    </h1>
                    <textarea
                      rows={3}
                      maxLength={GAME_CONFIG.players.maxAnswerLength}
                      value={currentRankedFinale}
                      onChange={(e) => updateRankedFinaleDraft(e.target.value)}
                      placeholder="Write your finale answer..."
                      className="w-full px-4 py-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--ink-primary)] text-base font-semibold resize-none"
                    />
                    <div className="sticky bottom-0 pt-1 bg-[var(--bg-surface)] space-y-2">
                      <button
                        type="button"
                        disabled={actionDisabled || currentRankedFinale.trim().length === 0}
                        onClick={() => {
                          buzz(16);
                          beginPending("Sending...");
                          send({
                            type: "player:submit_ranked_finale",
                            text: currentRankedFinale,
                            usedBackupAnswer: false
                          });
                        }}
                        className="w-full py-3.5 rounded-2xl font-display text-lg font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] disabled:opacity-40 transition cursor-pointer"
                      >
                        {pendingAction ?? "Lock In Final Answer"}
                      </button>

                      {!showBackupConfirm ? (
                        <button
                          type="button"
                          disabled={actionDisabled}
                          onClick={() => setShowBackupConfirm(true)}
                          className="w-full py-2.5 rounded-xl border border-[var(--border-subtle)] text-xs font-bold text-[var(--ink-secondary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <ShieldIcon className="w-3.5 h-3.5" />
                          <span>Preview Backup Answer (50% pts)</span>
                        </button>
                      ) : (
                        <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
                          <p className="text-sm font-bold text-[var(--ink-primary)] quip-text">
                            &ldquo;{phase.backupAnswerPreview}&rdquo;
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={actionDisabled}
                              onClick={() => {
                                buzz(12);
                                beginPending("Sending...");
                                send({
                                  type: "player:submit_ranked_finale",
                                  text: phase.backupAnswerPreview,
                                  usedBackupAnswer: true
                                });
                              }}
                              className="flex-1 py-2 rounded-xl bg-[var(--ink-primary)] text-[var(--bg-surface)] text-xs font-extrabold cursor-pointer"
                            >
                              Use this quip (50% pts)
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowBackupConfirm(false)}
                              className="px-3 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-bold cursor-pointer"
                            >
                              Back
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        )}

        {phase.kind === "ranked_finale_voting" && (
          <div className="space-y-3.5 animate-deal">
            <TimerBar
              endsAt={phase.endsAt}
              totalMs={schedule.votingFinalMs}
              serverOffsetMs={serverOffsetMs}
              paused={snapshot.paused}
              pauseRemainingMs={snapshot.pauseRemainingMs}
              occurrenceKey={snapshot.occurrenceId}
              compact
              showCallouts={!phase.submittedPicks}
              warningHint="Submit medals"
              urgentHint="Lock your medals!"
              onMilestone={!phase.submittedPicks ? handleTimerMilestone : undefined}
            />

            {phase.submittedPicks ? (
              <div className="surface-card p-7 text-center space-y-2 animate-medal-pop">
                <div className="w-11 h-11 rounded-full bg-[var(--accent-mint-soft)] text-[var(--accent-mint)] flex items-center justify-center mx-auto">
                  <CheckIcon className="w-6 h-6" />
                </div>
                <h2 className="font-display text-xl font-extrabold">Medals in. Eyes up.</h2>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-center">
                  <h1 className="font-display text-xl font-extrabold">
                    {swapSlotIdx !== null
                      ? `Tap a quip for ${swapSlotIdx === 0 ? "Gold" : swapSlotIdx === 1 ? "Silver" : "Bronze"}`
                      : selectedMedalCount >= phase.medalsRequired
                        ? "Tap a ranked quip or medal chip to swap"
                        : "First pick gets Gold."}
                  </h1>
                  <div className="flex items-center justify-center gap-2 mt-2 flex-wrap">
                    {(
                      [
                        { idx: 0 as const, label: "Gold", tone: "bg-[#FDF2D6] text-[#8A5A00]" },
                        { idx: 1 as const, label: "Silver", tone: "bg-[#EAECEF] text-[#454D59]" },
                        { idx: 2 as const, label: "Bronze", tone: "bg-[#F7E4D4] text-[#8C4A19]" }
                      ] as const
                    )
                      .slice(0, phase.medalsRequired)
                      .map((slot) => {
                        const filled = Boolean(medalOrder[slot.idx]);
                        const isSwapping = swapSlotIdx === slot.idx;
                        return (
                          <button
                            key={slot.label}
                            type="button"
                            disabled={!filled}
                            onClick={() =>
                              setSwapSlotIdx((cur) => (cur === slot.idx ? null : slot.idx))
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold transition ${
                              isSwapping
                                ? "bg-[var(--ink-primary)] text-[var(--bg-surface)] cursor-pointer"
                                : filled
                                  ? `${slot.tone} cursor-pointer`
                                  : "bg-[var(--bg-surface-muted)] text-[var(--ink-muted)] opacity-70"
                            }`}
                          >
                            <span>{slot.label}</span>
                            {isSwapping && <span>· Swap</span>}
                          </button>
                        );
                      })}
                  </div>
                </div>

                <div className="space-y-2.5">
                  {phase.options.map((opt) => {
                    const medal = getMedalForKey(opt.entryKey);
                    const badgeStyle =
                      medal === "gold"
                        ? "bg-[#FDF2D6] text-[#8A5A00]"
                        : medal === "silver"
                          ? "bg-[#EAECEF] text-[#454D59]"
                          : medal === "bronze"
                            ? "bg-[#F7E4D4] text-[#8C4A19]"
                            : "";
                    return (
                      <button
                        key={opt.entryKey}
                        type="button"
                        disabled={actionDisabled}
                        onClick={() => toggleMedalPick(opt.entryKey, phase.medalsRequired)}
                        className={`w-full surface-card px-4 py-3.5 text-left flex items-center justify-between gap-3 active:scale-[0.98] transition duration-120 cursor-pointer ${
                          medal ? "ring-2 ring-[var(--ink-primary)]" : ""
                        }`}
                      >
                        <span className="font-display text-lg font-bold leading-snug quip-text">
                          {opt.text}
                        </span>
                        {medal && (
                          <span
                            className={`font-code text-xs font-extrabold uppercase px-2.5 py-1 rounded-full shrink-0 animate-medal-pop ${badgeStyle}`}
                          >
                            {medal}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="sticky bottom-0 pt-1">
                  <button
                    type="button"
                    disabled={actionDisabled || medalOrder.length === 0}
                    onClick={() => {
                      if (!medalOrder[0]) return;
                      beginPending("Sending...");
                      const ok = send({
                        type: "player:cast_ranked_finale_votes",
                        picks: {
                          gold: medalOrder[0],
                          silver: medalOrder[1],
                          bronze: medalOrder[2]
                        }
                      });
                      if (!ok) clearPending();
                    }}
                    className="w-full py-4 rounded-2xl font-display text-lg font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] disabled:opacity-40 active:scale-[0.98] transition cursor-pointer shadow-[var(--shadow-card)]"
                  >
                    {pendingAction ??
                      (medalOrder.length > 0
                        ? `Lock ${selectedMedalCount} medal${selectedMedalCount === 1 ? "" : "s"}`
                        : "Pick at least Gold first")}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {phase.kind === "ranked_finale_result" && (
          <div className="surface-card p-7 text-center space-y-3 animate-deal">
            <div className="flex justify-center">
              <OnAirLamp
                gold={isResultRevealed}
                label={isResultRevealed ? "REVEALED" : "ON AIR"}
                compact
              />
            </div>
            <h1 className="font-display text-2xl font-extrabold">
              {isResultRevealed && phase.postRevealHeadline
                ? phase.postRevealHeadline
                : "Eyes up."}
            </h1>
            {!self.isAudience && isResultRevealed && (
              <p className="font-code text-3xl font-extrabold text-[var(--accent-mint)] tabular-nums animate-score-pop">
                +{phase.pointsEarned.toLocaleString()} pts
              </p>
            )}
          </div>
        )}

        {phase.kind === "game_over" && (
          <div className="surface-card p-7 text-center space-y-5 animate-deal">
            <div className="flex justify-center">
              <AvatarBadge
                avatar={self.avatar}
                mood={phase.rank === 1 ? "happy" : "idle"}
                size={84}
                animated={phase.rank === 1}
              />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#8A5A00] mb-1">
                <TrophyIcon className="w-4 h-4" />
                <span>Game Over</span>
              </div>
              <h1 className="font-display text-3xl font-extrabold">{phase.winnerName} wins!</h1>
              {!self.isAudience && (
                <p className="font-code text-lg font-bold text-[var(--ink-secondary)] mt-1 tabular-nums">
                  You placed #{phase.rank} with {phase.score.toLocaleString()} pts
                </p>
              )}
            </div>

            {self.isVip && (
              <button
                type="button"
                disabled={actionDisabled}
                onClick={() => {
                  buzz(16);
                  beginPending("Resetting...");
                  send({ type: "player:play_again" });
                }}
                className="w-full py-4 rounded-2xl font-display text-lg font-extrabold bg-[var(--accent-coral)] text-[#FAF7F0] shadow-[var(--shadow-card)] disabled:opacity-40 cursor-pointer"
              >
                {pendingAction ?? "Play Again (Same Crew)"}
              </button>
            )}
          </div>
        )}
      </main>

      {/* Subtle Reaction Strip when watching the TV */}
      {phase.kind !== "lobby" &&
        phase.kind !== "writing" &&
        phase.kind !== "ranked_finale_writing" && (
          <footer className="pt-2 shrink-0">
            <div className="flex items-center justify-center gap-2.5">
              {(
                [
                  ["laugh", "Laugh"],
                  ["fire", "Fire"],
                  ["clap", "Clap"],
                  ["gasp", "Gasp"]
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  disabled={!socketReady}
                  onClick={() => sendReaction(kind)}
                  className="surface-outlined px-3.5 py-2 flex items-center gap-1.5 text-xs font-bold text-[var(--ink-secondary)] active:scale-95 disabled:opacity-40 transition cursor-pointer"
                  aria-label={`Send ${label} reaction to TV`}
                >
                  <span
                    key={reactionPulseSeq[kind]}
                    className={
                      reactionPulseSeq[kind] > 0 ? "animate-reaction-pulse inline-flex" : "inline-flex"
                    }
                  >
                    <ReactionIcon kind={kind} className="w-4 h-4 text-[var(--accent-coral)]" />
                  </span>
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </footer>
        )}
    </div>
  );
}
