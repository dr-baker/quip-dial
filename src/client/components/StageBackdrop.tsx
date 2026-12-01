import type { HostPhaseView } from "../../shared/types.js";

export type StageRevealOutcome = "hold" | "win" | "sweep" | "jinx" | "tie" | null;

type Scene = "lounge" | "writers" | "duel" | "encore" | "curtain";
const scenes: Record<HostPhaseView["kind"], Scene> = {
  lobby: "lounge",
  round_intro: "curtain",
  writing: "writers",
  ranked_finale_writing: "writers",
  matchup_reveal: "duel",
  voting: "duel",
  ranked_finale_voting: "duel",
  matchup_result: "duel",
  scoreboard: "encore",
  ranked_finale_result: "duel",
  game_over: "encore"
};

const ink = "#1A1816";
const paper = "#FCF9F2";
const coral = "#DF4334";
const cobalt = "#2454C4";
const gold = "#E6A112";
const mint = "#1A8D6C";

function Marquee() {
  return (
    <div className="qc-marquee">
      {["left", "right"].map((side) => (
        <div className={`qc-lamps qc-${side}`} key={side}>
          <i /><i /><i />
        </div>
      ))}
    </div>
  );
}

function RecordDeck() {
  return (
    <>
      <g className="qc-notes" fill={ink}>
        <path d="M65 99 61 66 83 56 86 85c1 10-15 14-16 6-1-5 5-9 10-9l-2-15-11 5 3 24c1 10-14 13-15 6-1-5 4-9 10-9Z" />
        <path d="m119 56-4-24c11 1 15 5 16 13-4-4-7-5-10-5l3 16c2 10-13 13-14 6-1-4 3-7 9-6Z" fill={coral} />
      </g>
      <g transform="rotate(-13 73 211)" stroke={ink} strokeWidth="3" strokeLinejoin="round">
        <rect x="-49" y="133" width="216" height="145" rx="16" fill={ink} />
        <rect x="-49" y="126" width="216" height="145" rx="16" fill={mint} />
        <circle cx="49" cy="195" r="60" fill={ink} />
        <g className="qc-disc">
          <g fill="none" stroke="#81776B" strokeWidth="1.3">
            <circle cx="49" cy="195" r="52" /><circle cx="49" cy="195" r="45" />
            <circle cx="49" cy="195" r="35" />
            <path d="M5 177q8-18 23-24m42 84q14-6 22-21" stroke={paper} strokeWidth="3" />
          </g>
          <circle cx="49" cy="195" r="21" fill={coral} />
          <path d="M30 195a19 19 0 0 1 38 0Z" fill={gold} stroke="none" />
          <circle cx="49" cy="195" r="4" fill={paper} />
        </g>
        <circle cx="138" cy="148" r="9" fill={gold} />
        <path d="m138 148-6 47-30 21" fill="none" strokeWidth="7" />
        <path d="m138 148-6 47-30 21" fill="none" stroke={paper} strokeWidth="3" />
        <path d="m93 215 11-7 6 8-12 8Z" fill={gold} />
        <circle cx="140" cy="247" r="4" fill={coral} />
      </g>
    </>
  );
}

function Conversation() {
  return (
    <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
      <g className="qc-reply">
        <path d="M100 52q38-14 66-8 19 5 19 30t-19 31l-5 18-20-13q-43 9-52-11t-5-31q2-10 16-16Z" fill={coral} />
        <path d="m105 86 9-13 9 11 9-16 10 12 9-12" fill="none" stroke={paper} strokeWidth="5" />
      </g>
      <g className="qc-bob">
        <path d="M31 124q33-13 76-8t46 28q5 35-13 47t-62 9l-27 18 3-22q-28-3-34-24t11-48Z" fill={ink} />
        <path d="M29 118q33-13 76-8t46 28q5 35-13 47t-62 9l-27 18 3-22q-28-3-34-24t11-48Z" fill={gold} />
        <g fill={ink} stroke="none" className="qc-typing">
          <circle cx="51" cy="151" r="6" /><circle cx="83" cy="150" r="6" /><circle cx="115" cy="148" r="6" />
        </g>
      </g>
      <path d="m14 105-11-5m15-7-6-10m18 6-2-10" fill="none" />
    </g>
  );
}

function Draft({ pencil }: { pencil: boolean }) {
  return (
    <g stroke={ink} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round">
      {pencil ? (
        <>
          <g className="qc-bob">
            <path d="m3 216 18-10q23-12 20 0t15 0q18-13 14-3t20-6" stroke={cobalt} fill="none" />
          </g>
          <g className="qc-pencil">
            <g transform="rotate(36 132 131)">
              <path d="M119 48q13-7 26 0v129l-13 37-13-37Z" fill={gold} />
              <path d="M119 59V48q13-7 26 0v11Z" fill={coral} />
              <path d="M119 59h26v14h-26Z" fill={paper} />
              <path d="m119 177 7-4 6 5 6-5 7 4-13 37Z" fill="#E7BF90" />
              <path d="m128 203 4 11 4-11Z" fill={ink} />
              <path d="M127 77v90" stroke={paper} /><path d="M138 77v90" />
            </g>
          </g>
        </>
      ) : (
        <g className="qc-bob">
          <g transform="rotate(-14 65 150)">
            <path d="M-12 112h139v109h-139Z" fill={mint} />
            <path d="M-13 99h151v105H56l-18 14 1-14h-52Z" fill={paper} />
            <path d="M0 118h121" stroke={coral} />
            <path d="M5 139q13-14 21-4t16-2q9-9 15 0t21-2m-70 25q14-10 21-2t21-4m-42 28 60-2" fill="none" />
            <path d="m91 166 7 8 15-20" fill="none" stroke={mint} strokeWidth="5" />
          </g>
        </g>
      )}
    </g>
  );
}

function DuelWing({ right }: { right: boolean }) {
  return (
    <g transform={right ? "translate(200 0) scale(-1 1)" : undefined}>
      <g className="qc-stripes" fill={right ? cobalt : coral}>
        <path d="m-45 139 112 56-23 13-89-44Zm0 45 112 56-23 13-89-44Zm0 45 112 56-23 13-89-44Z" />
      </g>
      <g className="qc-bob" stroke={ink} strokeWidth="3.5" strokeLinejoin="round">
        <path d="m22 124-5-27 19 4 13-20 8 21 25-5-7 23 18 11-22 9 4 21-24-7-13 19-8-23-22 2 9-19-13-10Z" fill={ink} />
        <path d="m19 118-5-27 19 4 13-20 8 21 25-5-7 23 18 11-22 9 4 21-24-7-13 19-8-23-22 2 9-19-13-10Z" fill={right ? cobalt : coral} />
        <path d="m45 101-9 24 7 2 13-22Z" fill={paper} stroke="none" />
        <circle cx="37" cy="135" r="4" fill={paper} stroke="none" />
      </g>
    </g>
  );
}

function Sparkles({ right }: { right: boolean }) {
  return (
    <g transform={right ? "translate(200 15) scale(-1 1)" : undefined}>
      <g className="qc-streamer" stroke={ink} strokeWidth="2.4" strokeLinejoin="round">
        <path d="M19 215q-4-23 20-31t10-27l10-3q21 23-12 38t-16 28Z" fill={right ? cobalt : coral} />
        <path d="m38 184 12-3q12-12-1-24l10-3q17 20-9 33Z" fill={gold} />
        <path d="m73 127 12-4 6 16-10 4Z" fill={mint} />
      </g>
      <g className="qc-twinkle" stroke={ink} strokeWidth="2.8" strokeLinejoin="round">
        <path d="M48 47q3 23 20 29-20 4-25 25-1-20-19-28 19-3 24-26Z" fill={gold} />
        <path d="m101 167 3 11 9 4-11 4-4 12-3-12-9-4 11-5Z" fill={paper} />
      </g>
    </g>
  );
}

function Wings({ scene }: { scene: Scene }) {
  return (
    <>
      {["left", "right"].map((side) => {
        const right = side === "right";
        return (
          <div key={side} className={`qc-wing qc-${side}`}>
            <svg viewBox="0 0 200 280" fill="none">
              {scene === "lounge" && (right ? <Conversation /> : <RecordDeck />)}
              {scene === "writers" && <Draft pencil={right} />}
              {scene === "duel" && <DuelWing right={right} />}
              {scene === "encore" && <Sparkles right={right} />}
              {scene === "curtain" && (
                <g transform={right ? "translate(200 0) scale(-1 1)" : undefined}>
                  <g className="qc-fold" stroke={ink} strokeWidth="2.5">
                    <path d="M-15-20Q8 105 144 275l-36 22Q8 156-15 114Z" fill={coral} />
                    <path d="M-12 78q28 126 102 222l-25 5Q3 212-12 158Z" fill={gold} />
                    <path d="M-12 170q22 85 53 130H21q-20-32-33-68Z" fill={cobalt} />
                  </g>
                </g>
              )}
            </svg>
          </div>
        );
      })}
    </>
  );
}

const stageStyles = `
.qc-set {
  --lamp-left: #ffe5a0; --lamp-right: #ffe5a0;
  --beam-left: #e6a112; --beam-right: #e6a112;
  --chase: 4.8s; --sweep: 11s; --aim: -25deg;
  position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden;
}
.qc-set[data-scene="writers"] { --beam-left: #71baa3; --sweep: 14s; }
.qc-set[data-scene="duel"] {
  --beam-left: #df4334; --beam-right: #2454c4; --sweep: 7s; --aim: -32deg;
  --lamp-left: #ff9484; --lamp-right: #acccff; --chase: 3s;
}
.qc-set[data-scene="encore"] { --aim: -39deg; --chase: 2.4s; }
.qc-set[data-outcome="sweep"] {
  --beam-left: #e6a112; --beam-right: #e6a112; --lamp-left: #ffe5a0; --lamp-right: #ffe5a0;
  --chase: 1.8s;
}
.qc-set[data-outcome="sweep"] .qc-beam {
  opacity: .26; transition: opacity 200ms ease-out, transform 200ms ease-out;
}
.qc-set[data-outcome="sweep"][data-winner="left"] .qc-right .qc-beam { transform: rotate(-48deg); animation: none; }
.qc-set[data-outcome="sweep"][data-winner="right"] .qc-fixture:not(.qc-right) .qc-beam { transform: rotate(-48deg); animation: none; }
.qc-set[data-outcome="jinx"] .qc-beam { opacity: 0 !important; transition: opacity 160ms ease-out; }
.qc-set[data-cheer="true"] { --chase: 1.8s; }
.qc-set[data-urgent="true"] { --chase: 1.5s; --lamp-left: #ff917e; --lamp-right: #ffdf87; }
.qc-desk-pool {
  position: absolute; top: 8%; left: 50%; transform: translateX(-50%);
  width: min(64vw, 760px); height: 34vh; border-radius: 50%;
  background: radial-gradient(circle, rgba(26, 141, 108, 0.14) 0%, rgba(26, 141, 108, 0.04) 48%, transparent 72%);
  animation: qc-arrive 250ms ease-out both;
}
.qc-jinx-perimeter {
  position: absolute; inset: 0;
  box-shadow: inset 0 0 0 6px rgba(223, 67, 52, 0.72), inset 0 0 64px rgba(223, 67, 52, 0.24);
  animation: qc-arrive 160ms ease-out both;
}
.qc-marquee {
  position: absolute; inset: 0 0 auto; display: flex; height: 11px;
  background: #403932; border-bottom: 2px solid #a79576;
}
.qc-lamps { flex: 1; position: relative; overflow: hidden; color: var(--lamp-left); }
.qc-lamps.qc-right { color: var(--lamp-right); }
.qc-lamps i {
  position: absolute; inset: 0 -120px; opacity: .8;
  background: radial-gradient(ellipse 4px 3px at 20px 4px,currentColor 65%,transparent),
    radial-gradient(ellipse 8px 5px at 20px 4px,#f9c76a40,transparent);
  background-size: 120px 100%; animation: qc-chase var(--chase) ease-in-out infinite;
}
.qc-lamps i:nth-child(2) { left: -80px; animation-delay: calc(var(--chase) / -3); }
.qc-lamps i:nth-child(3) { left: -40px; animation-delay: calc(var(--chase) * -2 / 3); }
.qc-fixture { position: absolute; left: 9%; top: 9px; width: 20px; height: 10px; }
.qc-fixture.qc-right { left: auto; right: 9%; transform: scaleX(-1); }
.qc-fixture::after {
  content: ""; position: absolute; inset: -1px 2px 0; background: #51483d;
  border-radius: 1px 1px 5px 5px; border-bottom: 3px solid #efc573; transform: rotate(-15deg);
}
.qc-beam {
  position: absolute; top: 5px; left: calc(50% - 15vw); width: 30vw; height: min(78vh,50vw);
  transform-origin: 50% 0; transform: rotate(var(--aim)); opacity: .14;
  background: linear-gradient(var(--beam-left),transparent 94%);
  clip-path: polygon(49% 0,51% 0,100% 100%,0 100%);
  animation: qc-sweep var(--sweep) ease-in-out infinite alternate;
}
.qc-right .qc-beam { background: linear-gradient(var(--beam-right),transparent 94%); }
.qc-wing {
  position: absolute; bottom: 2%; width: min(12vw,22vh,225px);
  animation: qc-arrive .48s ease-out both;
}
.qc-wing.qc-left { left: 0; }
.qc-wing.qc-right { right: 0; }
.qc-wing svg { width: 100%; display: block; overflow: visible; }
.qc-set[data-scene="lounge"] .qc-wing { width: clamp(40px,calc((100vw - 1440px) / 2),min(22vh,225px)); }
.qc-set[data-scene="lounge"] .qc-wing.qc-left { bottom: -1%; }
.qc-set:is([data-scene="duel"],[data-scene="encore"]) .qc-wing { bottom: max(100px,9%); }
.qc-set[data-scene="curtain"] .qc-wing { width: min(18vw,34vh); bottom: -2%; }
.qc-set[data-scene="curtain"] .qc-wing { mask-image: linear-gradient(to top,transparent 65px,#000 145px); }
.qc-floor {
  position: absolute; bottom: -66px; left: -10%; width: 120%; height: 115px;
  border-radius: 50% 50% 0 0 / 95% 95% 0 0; border-top: 2px solid #aa967a55;
  background: radial-gradient(circle,#40352524 1px,transparent 1.5px) 0 0 / 8px 8px, #e8dcc6;
}
.qc-floor::after {
  content: ""; position: absolute; inset: 10px 1% 0; border-radius: inherit;
  border-top: 2px solid #cfbfa6;
}
.qc-set[data-scene="writers"] .qc-floor::after { animation: qc-floor-beat 5s ease-in-out infinite; }
.qc-halo {
  position: absolute; bottom: -49vh; left: calc(50% - 49vh); width: 98vh; height: 98vh;
  opacity: .14; border-radius: 50%; overflow: hidden;
  mask-image: radial-gradient(#000 22%,transparent 71%);
}
.qc-halo::before {
  content: ""; position: absolute; inset: 0;
  background: repeating-conic-gradient(from 4deg,#e6a112 0deg 8deg,#f4ca6822 8deg 20deg);
  animation: qc-spin 95s linear infinite;
}
.qc-set[data-cheer="true"] .qc-halo { opacity: .25; }
.qc-alert {
  position: absolute; inset: 0; box-shadow: inset 0 0 0 4px #df43347a, inset 0 0 56px #df43343b;
  animation: qc-alert var(--chase) ease-in-out infinite;
}
.qc-bob,.qc-reply,.qc-pencil,.qc-twinkle,.qc-fold { transform-box: fill-box; transform-origin: center; }
.qc-bob { animation: qc-bob 5s ease-in-out infinite; }
.qc-reply { animation: qc-bob 5s -2.5s ease-in-out infinite; }
.qc-disc { transform-origin: 49px 195px; animation: qc-spin 8s linear infinite; }
.qc-notes,.qc-streamer { animation: qc-lift 5s ease-in-out infinite; }
.qc-right .qc-streamer { animation-delay: -2s; }
.qc-typing circle { animation: qc-type 2.8s ease-in-out infinite; }
.qc-typing circle:nth-child(2) { animation-delay: .2s; }
.qc-typing circle:nth-child(3) { animation-delay: .4s; }
.qc-pencil { animation: qc-write 3.4s ease-in-out infinite; }
.qc-stripes { animation: qc-outward 4s ease-in-out infinite; }
.qc-twinkle { animation: qc-twinkle 3.7s ease-in-out infinite alternate; }
.qc-right .qc-twinkle { animation-delay: -1.8s; }
.qc-fold { animation: qc-unfold 3s cubic-bezier(.2,.8,.3,1) both; transform-origin: top left; }
@keyframes qc-arrive { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes qc-chase { 0%,65%,100% { opacity: .44; } 25% { opacity: 1; } }
@keyframes qc-sweep { to { transform: rotate(calc(var(--aim) - 9deg)); } }
@keyframes qc-floor-beat { 50% { transform: translateY(3px); opacity: .5; } }
@keyframes qc-spin { to { transform: rotate(360deg); } }
@keyframes qc-alert { 0%,100% { opacity: .38; } 40% { opacity: .85; } }
@keyframes qc-bob { 50% { transform: translateY(-7px) rotate(2deg); } }
@keyframes qc-type { 20% { transform: translateY(-4px); } 42%,100% { transform: none; } }
@keyframes qc-lift {
  0% { opacity: 0; transform: translateY(8px); } 22%,68% { opacity: 1; }
  100% { opacity: 0; transform: translate(5px,-17px); }
}
@keyframes qc-write { 28%,64% { transform: translate(6px,-3px) rotate(3deg); } 46% { transform: translate(-2px,2px) rotate(-2deg); } }
@keyframes qc-outward { 0%,100% { opacity: .45; transform: translateX(0); } 70% { opacity: .8; transform: translateX(-14px); } }
@keyframes qc-twinkle { to { transform: scale(.85) rotate(6deg); } }
@keyframes qc-unfold { from { transform: skewX(13deg); } to { transform: none; } }
@media (max-width: 1200px) {
  .qc-wing,.qc-set[data-scene="curtain"] .qc-wing { width: 6vw; opacity: .7; animation: none; }
}
@media (max-width: 800px) {
  .qc-wing { display: none; }
  .qc-marquee { height: 6px; }
  .qc-fixture { top: 4px; }
}
@media (prefers-reduced-motion: reduce) {
  .qc-set *, .qc-set *::after, .qc-set *::before { animation: none !important; }
}
`;

export function StageBackdrop({
  phaseKind,
  isUrgent,
  celebrating,
  revealOutcome = null,
  winnerSide = null
}: {
  phaseKind: HostPhaseView["kind"];
  isUrgent: boolean;
  celebrating: boolean;
  revealOutcome?: StageRevealOutcome;
  winnerSide?: "left" | "right" | null;
}) {
  const baseScene = scenes[phaseKind];
  const scene: Scene =
    revealOutcome === "hold"
      ? "duel"
      : baseScene;
  const showHalo = phaseKind === "game_over" || phaseKind === "scoreboard";

  return (
    <div
      className="qc-set"
      data-scene={scene}
      data-urgent={isUrgent}
      data-cheer={celebrating}
      data-outcome={revealOutcome ?? "none"}
      data-winner={winnerSide ?? "none"}
      aria-hidden="true"
    >
      <style>{stageStyles}</style>
      {showHalo && <div className="qc-halo" />}
      {scene === "writers" && <div className="qc-desk-pool" />}
      <div className="qc-fixture"><div className="qc-beam" /></div>
      <div className="qc-fixture qc-right"><div className="qc-beam" /></div>
      <div className="qc-floor" />
      <Wings key={scene} scene={scene} />
      <Marquee />
      {revealOutcome === "jinx" && <div className="qc-jinx-perimeter" />}
      {isUrgent && revealOutcome !== "jinx" && <div className="qc-alert" />}
    </div>
  );
}
