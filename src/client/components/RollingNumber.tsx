import { useEffect, useRef, useState } from "react";
import { soundEngine } from "../lib/sound.js";

export function RollingNumber({
  value,
  from = 0,
  prefix = "",
  suffix = "",
  durationMs = 820,
  playTicks = false,
  className = ""
}: {
  value: number;
  from?: number;
  prefix?: string;
  suffix?: string;
  durationMs?: number;
  playTicks?: boolean;
  className?: string;
}) {
  const [display, setDisplay] = useState(from);
  const tickCountRef = useRef(0);
  const playTicksRef = useRef(playTicks);
  playTicksRef.current = playTicks;

  useEffect(() => {
    if (value === from) {
      setDisplay(value);
      return;
    }

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setDisplay(value);
      return;
    }

    let rafId = 0;
    const start = performance.now();
    let lastTickTime = 0;
    tickCountRef.current = 0;

    const frame = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - (1 - t) ** 3;
      const next = Math.round((from + (value - from) * eased) / 10) * 10;
      setDisplay(t >= 1 ? value : next);

      if (playTicksRef.current && t < 1 && now - lastTickTime > 65) {
        lastTickTime = now;
        soundEngine.playScoreTick(tickCountRef.current);
        tickCountRef.current += 1;
      }

      if (t < 1) {
        rafId = requestAnimationFrame(frame);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [value, from, durationMs]);

  return (
    <span className={className}>
      {prefix}
      {display.toLocaleString()}
      {suffix}
    </span>
  );
}
