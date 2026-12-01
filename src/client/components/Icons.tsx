import type { ReactionKind } from "../../shared/schemas.js";

interface IconProps {
  className?: string;
}

const baseProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const
};

export function CastIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
      <path d="M2 12a9 9 0 0 1 8 8" />
      <path d="M2 16a5 5 0 0 1 4 4" />
      <line x1="2" y1="20" x2="2.01" y2="20" />
    </svg>
  );
}

export function FullscreenIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
      <path d="M3 16v3a2 2 0 0 0 2 2h3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

export function VolumeIcon({ muted, className = "w-4 h-4" }: IconProps & { muted: boolean }) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      {muted ? (
        <>
          <line x1="22" y1="9" x2="16" y2="15" />
          <line x1="16" y1="9" x2="22" y2="15" />
        </>
      ) : (
        <>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </>
      )}
    </svg>
  );
}

export function MusicIcon({ off = false, className = "w-4 h-4" }: IconProps & { off?: boolean }) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
      {off && <line x1="3" y1="3" x2="21" y2="21" />}
    </svg>
  );
}

export function MicIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0" />
      <line x1="12" y1="17" x2="12" y2="21" />
    </svg>
  );
}

export function GlobeIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3.6 9h16.8" />
      <path d="M3.6 15h16.8" />
      <path d="M12 3a13 13 0 0 0 0 18" />
      <path d="M12 3a13 13 0 0 1 0 18" />
    </svg>
  );
}

export function CheckIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function CrownIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18Z" />
    </svg>
  );
}

export function PauseIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </svg>
  );
}

export function PlayIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

export function SkipIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <polygon points="5 4 15 12 5 20 5 4" />
      <line x1="19" y1="5" x2="19" y2="19" />
    </svg>
  );
}

export function PlusIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function CloseIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export function ShieldIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
    </svg>
  );
}

export function TrophyIcon({ className = "w-5 h-5" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <path d="M6 9H4a2 2 0 0 1-2-2V5h4" />
      <path d="M18 9h2a2 2 0 0 0 2-2V5h-4" />
      <path d="M6 4h12v6a6 6 0 0 1-12 0V4Z" />
      <line x1="12" y1="16" x2="12" y2="20" />
      <line x1="8" y1="20" x2="16" y2="20" />
    </svg>
  );
}

export function BotIcon({ className = "w-4 h-4" }: IconProps) {
  return (
    <svg {...baseProps} className={className} aria-hidden="true">
      <rect x="4" y="8" width="16" height="11" rx="3" />
      <line x1="12" y1="4" x2="12" y2="8" />
      <circle cx="12" cy="3" r="1" />
      <circle cx="9" cy="13.5" r="1" fill="currentColor" />
      <circle cx="15" cy="13.5" r="1" fill="currentColor" />
    </svg>
  );
}

export function ReactionIcon({
  kind,
  className = "w-5 h-5"
}: {
  kind: ReactionKind;
  className?: string;
}) {
  switch (kind) {
    case "laugh":
      return (
        <svg {...baseProps} className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M8 14s1.5 3 4 3 4-3 4-3" />
          <path d="M8.5 9.5 10 10.5 8.5 11.5" />
          <path d="M15.5 9.5 14 10.5 15.5 11.5" />
        </svg>
      );
    case "fire":
      return (
        <svg {...baseProps} className={className} aria-hidden="true">
          <path d="M12 3c2 3.5 6 5.5 6 10a6 6 0 1 1-12 0c0-2.5 1.2-4.6 2.5-6 .5 1.8 1.5 2.5 1.5 2.5S11 6.5 12 3Z" />
        </svg>
      );
    case "clap":
      return (
        <svg {...baseProps} className={className} aria-hidden="true">
          <path d="m11 6 6.5 6.5a2.1 2.1 0 0 1-3 3L8 9" />
          <path d="m7 10 6.5 6.5a2.1 2.1 0 0 1-3 3L4 13" />
          <line x1="14" y1="3" x2="15" y2="5" />
          <line x1="19" y1="6" x2="17.5" y2="7.5" />
        </svg>
      );
    case "gasp":
      return (
        <svg {...baseProps} className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <circle cx="9" cy="9.5" r="1" fill="currentColor" />
          <circle cx="15" cy="9.5" r="1" fill="currentColor" />
          <ellipse cx="12" cy="15.5" rx="2.2" ry="2.8" />
        </svg>
      );
  }
}
