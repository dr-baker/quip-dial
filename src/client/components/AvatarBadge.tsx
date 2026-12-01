import { useId } from "react";
import { GAME_CONFIG } from "../../generated/config.js";
import type { AvatarId, CharacterMood } from "../../shared/schemas.js";
import { CharacterArt } from "./CharacterArt.js";

export function getAvatarColor(avatar: AvatarId): string {
  return GAME_CONFIG.avatars.find(({ id }) => id === avatar)?.color ?? "#2454C4";
}

const motion = `
  @media (prefers-reduced-motion: no-preference) {
    .quip-portrait-idle, .quip-portrait-happy {
      transform-origin: 48px 76px;
      animation: quip-portrait-sway 3.4s ease-in-out infinite alternate;
    }
    .quip-portrait-happy { animation: quip-portrait-hop 1.5s ease-in-out infinite; }
    .quip-portrait-idle .quip-feeler, .quip-portrait-happy .quip-feeler {
      transform-origin: 48px 37px;
      animation: quip-portrait-feeler 1.7s ease-in-out infinite alternate;
    }
    @keyframes quip-portrait-sway { to { transform: translateY(-1px) rotate(2deg); } }
    @keyframes quip-portrait-hop {
      0%, 48%, 100% { transform: translateY(0); }
      24% { transform: translateY(-2px) rotate(-2deg); }
    }
    @keyframes quip-portrait-feeler { to { transform: rotate(-7deg); } }
  }
`;

export function AvatarBadge({
  avatar,
  mood = "idle",
  size = 44,
  animated = false,
  className = ""
}: {
  avatar: AvatarId;
  mood?: CharacterMood;
  size?: number;
  animated?: boolean;
  className?: string;
}) {
  const clipId = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" className={`shrink-0 ${className}`} aria-hidden="true">
      {animated && <style>{motion}</style>}
      <defs>
        <clipPath id={clipId}><circle cx="48" cy="48" r="45" /></clipPath>
      </defs>
      <circle cx="48" cy="48" r="45" fill={getAvatarColor(avatar)} />
      <g clipPath={`url(#${clipId})`}>
        <g className={animated ? `quip-portrait-${mood}` : undefined}>
          <CharacterArt avatar={avatar} mood={mood} />
        </g>
      </g>
      <circle cx="48" cy="48" r="45" fill="none" stroke="#1A1816" strokeWidth="3" />
    </svg>
  );
}
