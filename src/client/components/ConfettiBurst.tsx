import type { CSSProperties } from "react";

// Editorial paper-cut palette: cream, mint, gold, with a subtle warm coral accent
const CONFETTI_COLORS = ["#FCF9F2", "#1A8D6C", "#F4B41A", "#E6A112", "#FCF9F2", "#DF4334"] as const;

interface PieceSpec {
  leftPct: number;
  width: number;
  height: number;
  color: string;
  isRound: boolean;
  delaySec: number;
  durSec: number;
  driftPx: number;
  spinDeg: number;
}

function buildPieces(count: number, seed: number, outerWingsOnly: boolean): PieceSpec[] {
  let state = seed;
  const rand = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  return Array.from({ length: count }, (_, idx) => {
    const isRound = idx % 5 === 0;
    const isLeftWing = idx % 2 === 0;
    const leftPct = outerWingsOnly
      ? isLeftWing
        ? 2 + rand() * 22
        : 76 + rand() * 22
      : 4 + rand() * 92;
    return {
      leftPct,
      width: isRound ? 9 : 8 + Math.round(rand() * 7),
      height: isRound ? 9 : 12 + Math.round(rand() * 10),
      color: CONFETTI_COLORS[idx % CONFETTI_COLORS.length]!,
      isRound,
      delaySec: Number((rand() * 0.45).toFixed(2)),
      durSec: Number((2.0 + rand() * 1.2).toFixed(2)),
      driftPx: outerWingsOnly
        ? Math.round((isLeftWing ? 1 : -1) * (15 + rand() * 65))
        : Math.round((rand() - 0.5) * 140),
      spinDeg: Math.round((rand() > 0.5 ? 1 : -1) * (320 + rand() * 440))
    };
  });
}

export function ConfettiBurst({
  burstKey,
  intensity = "normal",
  outerWingsOnly = true
}: {
  burstKey: string;
  intensity?: "normal" | "mega";
  outerWingsOnly?: boolean;
}) {
  const count = intensity === "mega" ? 48 : 24;
  let hash = 17;
  for (let i = 0; i < burstKey.length; i += 1) {
    hash = (hash * 31 + burstKey.charCodeAt(i)) >>> 0;
  }
  const pieces = buildPieces(count, hash || 42, outerWingsOnly);

  return (
    <div
      key={burstKey}
      className="pointer-events-none fixed inset-0 overflow-hidden z-40"
      aria-hidden="true"
    >
      {pieces.map((p, idx) => {
        const style: CSSProperties & {
          "--drift-x": string;
          "--spin-deg": string;
          "--fall-dur": string;
          "--fall-delay": string;
        } = {
          left: `${p.leftPct}%`,
          top: "-24px",
          width: `${p.width}px`,
          height: `${p.height}px`,
          backgroundColor: p.color,
          border: p.color === "#FCF9F2" ? "1.5px solid #1A1816" : undefined,
          borderRadius: p.isRound ? "999px" : "2.5px",
          "--drift-x": `${p.driftPx}px`,
          "--spin-deg": `${p.spinDeg}deg`,
          "--fall-dur": `${p.durSec}s`,
          "--fall-delay": `${p.delaySec}s`
        };
        return <span key={idx} className="animate-confetti absolute block" style={style} />;
      })}
    </div>
  );
}
