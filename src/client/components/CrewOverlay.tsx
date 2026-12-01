import type { CharacterMood } from "../../shared/schemas.js";
import type { CrewGag, HostRemark } from "../../shared/types.js";
import { AvatarBadge } from "./AvatarBadge.js";
import { CharacterArt } from "./CharacterArt.js";

export function OnAirLamp({
  gold,
  label,
  compact = false
}: {
  gold: boolean;
  label?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`inline-flex items-center gap-2 rounded-full font-extrabold tracking-widest uppercase border transition-all duration-150 ${
        compact ? "px-2.5 py-1 text-[10px]" : "px-3.5 py-1.5 text-xs"
      } ${
        gold
          ? "bg-[var(--accent-gold)] text-[#1A1816] border-[#B57700] animate-on-air-gold"
          : "bg-[#1A1816] text-[#FAF7F0] border-[#1A1816]"
      }`}
    >
      <span
        className={`rounded-full ${compact ? "w-2 h-2" : "w-2.5 h-2.5"} ${
          gold ? "bg-[#FAF7F0]" : "bg-[var(--accent-coral)]"
        }`}
      />
      <span>{label ?? (gold ? "EYES UP" : "ON AIR")}</span>
    </div>
  );
}

export function HostRemarkBanner({ remark }: { remark: HostRemark | null }) {
  if (!remark) return null;
  return (
    <div className="inline-flex items-center gap-3 px-4 py-2 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-sm animate-deal max-w-2xl">
      <AvatarBadge avatar={remark.speakerAvatar} size={36} mood="happy" />
      <div className="text-left min-w-0">
        <span className="inline-block text-[11px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[var(--accent-gold-soft)] text-[#8A5A00] mr-2">
          {remark.tag}
        </span>
        <span className="text-base font-bold text-[var(--ink-primary)]">{remark.text}</span>
      </div>
    </div>
  );
}

export function CrewStageCutout({
  gag,
  winnerSide = null
}: {
  gag: CrewGag | null;
  winnerSide?: "left" | "right" | null;
}) {
  if (!gag || (gag.kind !== "clank_jinx" && gag.kind !== "pip_underdog")) {
    return null;
  }

  if (gag.kind === "clank_jinx") {
    return (
      <div className="pointer-events-none fixed bottom-6 right-8 z-20 hidden lg:flex items-end gap-3 animate-crew-lean">
        <div className="ink-stamp px-4 py-2.5 rounded-xl bg-[var(--accent-coral-soft)] text-[var(--accent-coral)] -rotate-2 mb-5">
          <div className="font-code text-sm font-extrabold tracking-widest uppercase">
            {gag.caption}
          </div>
          {gag.detail && (
            <div className="text-xs font-bold text-[var(--ink-primary)] mt-0.5">{gag.detail}</div>
          )}
        </div>
        <svg width={120} height={120} viewBox="0 0 96 96" className="drop-shadow-md" aria-hidden="true">
          <CharacterArt avatar="clank" mood="shocked" />
        </svg>
      </div>
    );
  }

  // Pip swings an actual studio desk lamp toward the actual new leader's side!
  const aimLeft = (gag.targetSide ?? winnerSide) === "left";
  return (
    <div className="pointer-events-none fixed bottom-5 right-8 z-20 hidden lg:flex items-end gap-2 animate-crew-lean">
      <div className="relative flex flex-col items-end">
        <svg
          width={110}
          height={64}
          viewBox="0 0 110 64"
          className={`transition-transform duration-200 ${aimLeft ? "-scale-x-100" : ""}`}
          aria-hidden="true"
        >
          <polygon points="24,18 106,0 106,58 24,36" fill="#E6A112" fillOpacity="0.24" />
          <path d="M12 58 L20 26 L32 26" stroke="#1A1816" strokeWidth="4" strokeLinecap="round" fill="none" />
          <path d="M22 14 L38 22 L32 38 L16 30 Z" fill="#E6A112" stroke="#1A1816" strokeWidth="3" strokeLinejoin="round" />
        </svg>
        <div className="px-3.5 py-1.5 rounded-xl bg-[var(--accent-gold-soft)] border border-[var(--accent-gold)] text-right">
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#8A5A00]">
            {gag.caption}
          </div>
        </div>
      </div>
      <svg width={120} height={120} viewBox="0 0 96 96" className="drop-shadow-md" aria-hidden="true">
        <CharacterArt avatar="pip" mood="happy" />
      </svg>
    </div>
  );
}

export function CrewVignetteChip({
  gag,
  drumrollActive = false
}: {
  gag: CrewGag | null;
  drumrollActive?: boolean;
}) {
  if (drumrollActive) {
    return (
      <div className="inline-flex items-center gap-3 px-5 py-2 rounded-2xl bg-[#1A1816] text-[#FAF7F0] shadow-lg animate-deal">
        <AvatarBadge avatar="crisp" size={40} mood="shocked" />
        <div className="text-left">
          <div className="text-[11px] font-extrabold uppercase tracking-widest text-[var(--accent-gold)]">
            Eyes Up
          </div>
          <div className="font-display text-base font-extrabold">
            Opening the author tabs...
          </div>
        </div>
      </div>
    );
  }

  if (!gag || gag.kind === "clank_jinx" || gag.kind === "pip_underdog") return null;

  const mood: CharacterMood =
    gag.kind === "crisp_gasp"
      ? "shocked"
      : gag.kind === "writers_gag"
        ? "thinking"
        : "happy";

  if (gag.kind === "marmalade_sponsor") {
    return (
      <div className="inline-flex items-center gap-3 px-4 py-2 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-deal">
        <AvatarBadge avatar={gag.avatar} size={38} mood="happy" />
        <div className="text-left">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
            {gag.caption}
          </div>
          {gag.detail && (
            <div className="text-sm font-semibold text-[var(--ink-secondary)]">{gag.detail}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
      <AvatarBadge avatar={gag.avatar} size={30} mood={mood} />
      <span className="text-sm font-bold text-[var(--ink-secondary)]">{gag.caption}</span>
    </div>
  );
}
