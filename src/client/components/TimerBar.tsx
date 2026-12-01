import { useEffect, useRef, useState } from "react";
import { soundEngine } from "../lib/sound.js";

export type TimerMilestone = 15 | 10 | 5 | 1 | 0;

export function useSyncedRemainingMs(params: {
  endsAt: number | null;
  serverOffsetMs: number;
  paused: boolean;
  pauseRemainingMs?: number | null;
  occurrenceKey?: string;
  playCountdownTicks?: boolean;
  onMilestone?: (sec: TimerMilestone) => void;
  onUrgentChange?: (isUrgent: boolean) => void;
}): number {
  const {
    endsAt,
    serverOffsetMs,
    paused,
    pauseRemainingMs,
    occurrenceKey,
    playCountdownTicks = false,
    onMilestone,
    onUrgentChange
  } = params;

  const serverOffsetRef = useRef(serverOffsetMs);
  serverOffsetRef.current = serverOffsetMs;

  const [remaining, setRemaining] = useState<number>(() => {
    if (paused && pauseRemainingMs != null) return pauseRemainingMs;
    if (!endsAt) return 0;
    return Math.max(0, endsAt - (Date.now() + serverOffsetMs));
  });

  const lastWholeSecRef = useRef<number>(-1);
  const firedMilestonesRef = useRef<Set<number>>(new Set());
  const trackedKeyRef = useRef<string | undefined>(undefined);
  const wasUrgentRef = useRef<boolean>(false);
  const onMilestoneRef = useRef(onMilestone);
  const onUrgentChangeRef = useRef(onUrgentChange);
  onMilestoneRef.current = onMilestone;
  onUrgentChangeRef.current = onUrgentChange;

  useEffect(() => {
    const scopeKey = occurrenceKey ?? String(endsAt ?? "none");
    if (trackedKeyRef.current !== scopeKey) {
      trackedKeyRef.current = scopeKey;
      firedMilestonesRef.current.clear();
      lastWholeSecRef.current = -1;
    }

    if (paused) {
      if (pauseRemainingMs != null) setRemaining(pauseRemainingMs);
      if (wasUrgentRef.current) {
        wasUrgentRef.current = false;
        onUrgentChangeRef.current?.(false);
      }
      return;
    }
    if (!endsAt) {
      setRemaining(0);
      return;
    }

    let rafId = 0;
    const tick = () => {
      const next = Math.max(0, endsAt - (Date.now() + serverOffsetRef.current));
      setRemaining(next);
      const wholeSec = Math.ceil(next / 1000);

      const isUrgent = wholeSec > 0 && wholeSec <= 12;
      if (isUrgent !== wasUrgentRef.current) {
        wasUrgentRef.current = isUrgent;
        onUrgentChangeRef.current?.(isUrgent);
      }

      if (wholeSec !== lastWholeSecRef.current) {
        lastWholeSecRef.current = wholeSec;

        if (playCountdownTicks && wholeSec > 0 && wholeSec <= 10) {
          soundEngine.playTick(wholeSec <= 5);
        }
        if (playCountdownTicks && wholeSec === 0 && !firedMilestonesRef.current.has(0)) {
          soundEngine.playTimeUp();
        }

        // Threshold-crossing checks so throttled phones jumping 2s -> 0s still trigger milestone 1.
        const milestones: TimerMilestone[] = [15, 10, 5, 1, 0];
        for (const m of milestones) {
          if (wholeSec <= m && !firedMilestonesRef.current.has(m)) {
            firedMilestonesRef.current.add(m);
            onMilestoneRef.current?.(m);
          }
        }
      }

      if (next > 0) {
        rafId = requestAnimationFrame(tick);
      }
    };

    tick();
    return () => {
      cancelAnimationFrame(rafId);
      if (wasUrgentRef.current) {
        wasUrgentRef.current = false;
        onUrgentChangeRef.current?.(false);
      }
    };
  }, [endsAt, paused, pauseRemainingMs, occurrenceKey, playCountdownTicks]);

  return remaining;
}

export function TimerBar({
  endsAt,
  totalMs,
  serverOffsetMs,
  paused,
  pauseRemainingMs,
  occurrenceKey,
  playTicks = false,
  compact = false,
  tvLarge = false,
  showCallouts = false,
  warningHint,
  urgentHint,
  onMilestone,
  onUrgentChange
}: {
  endsAt: number;
  totalMs: number;
  serverOffsetMs: number;
  paused: boolean;
  pauseRemainingMs?: number | null;
  occurrenceKey?: string;
  playTicks?: boolean;
  compact?: boolean;
  tvLarge?: boolean;
  showCallouts?: boolean;
  warningHint?: string;
  urgentHint?: string;
  onMilestone?: (sec: TimerMilestone) => void;
  onUrgentChange?: (isUrgent: boolean) => void;
}) {
  const remainingMs = useSyncedRemainingMs({
    endsAt,
    serverOffsetMs,
    paused,
    pauseRemainingMs,
    occurrenceKey,
    playCountdownTicks: playTicks,
    onMilestone,
    onUrgentChange
  });

  const seconds = Math.ceil(remainingMs / 1000);
  const ratio = Math.max(0, Math.min(1, remainingMs / Math.max(1000, totalMs)));
  const isWarning = !paused && seconds <= 15 && seconds > 5;
  const isCritical = !paused && seconds <= 5 && seconds > 0;

  const barColor = paused
    ? "var(--ink-muted)"
    : isCritical
      ? "var(--accent-coral)"
      : isWarning
        ? "var(--accent-gold)"
        : "var(--ink-primary)";

  const calloutText =
    paused
      ? "Timer paused"
      : isCritical
        ? `${seconds}s left! ${urgentHint ?? "Lock it in!"}`
        : isWarning
          ? `${seconds}s left — ${warningHint ?? "wrap up your answer"}`
          : null;

  return (
    <div className={`w-full space-y-2 ${compact ? "" : "max-w-2xl"}`}>
      {showCallouts && calloutText && (
        <div className="flex justify-center">
          <div
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-2 px-3.5 py-1 rounded-full text-xs sm:text-sm font-extrabold transition-colors ${
              isCritical
                ? "bg-[var(--accent-coral)] text-[#FAF7F0] animate-urgent-pulse"
                : isWarning
                  ? "bg-[var(--accent-gold-soft)] text-[#8A5A00]"
                  : "bg-[var(--bg-surface-muted)] text-[var(--ink-secondary)]"
            }`}
          >
            <span>{calloutText}</span>
          </div>
        </div>
      )}

      <div className="flex items-center gap-3.5 w-full">
        <div
          className={`flex-1 rounded-full bg-[var(--bg-surface-muted)] overflow-hidden ${
            tvLarge ? "h-4" : "h-3"
          }`}
        >
          <div
            className="h-full rounded-full transition-[background-color] duration-300"
            style={{
              width: `${ratio * 100}%`,
              backgroundColor: barColor
            }}
          />
        </div>
        <span
          className={`font-code font-extrabold tabular-nums min-w-[3.4ch] text-right transition-transform ${
            compact ? "text-sm" : tvLarge ? "text-3xl lg:text-4xl" : "text-xl"
          } ${
            isCritical
              ? "text-[var(--accent-coral)] animate-urgent-pulse"
              : isWarning
                ? "text-[#B57700]"
                : "text-[var(--ink-primary)]"
          }`}
        >
          {paused ? "PAUSED" : `${seconds}s`}
        </span>
      </div>
    </div>
  );
}
