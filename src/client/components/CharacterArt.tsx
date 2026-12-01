import type { AvatarId, CharacterMood } from "../../shared/schemas.js";

const ink = "#1A1816";
const cream = "#FFF5DA";
const coral = "#F57B73";

type Expression = { mood: CharacterMood };

function Eye({ mood, x, y, tilt = 0, size = 1, sleepy = false }: Expression & {
  x: number; y: number; tilt?: number; size?: number; sleepy?: boolean;
}) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${tilt}) scale(${size})`}>
      {mood === "happy" ? <path d="M-6 2Q0 -8 6 1" fill="none" /> : (
        <>
          {mood === "idle" && sleepy
            ? <path d="M-7 -2 6 -3C8 6 -4 10 -7 -2Z" fill={cream} />
            : <ellipse rx="6.8" ry={mood === "shocked" ? 8.6 : 6.9} fill={cream} />}
          <ellipse cx={mood === "thinking" || sleepy ? 2.5 : 0.8} cy={mood === "idle" && sleepy ? 0.3 : -0.4}
            rx={mood === "shocked" ? 1.9 : 2.7} ry={mood === "shocked" ? 2.5 : 3.1} fill={ink} stroke="none" />
        </>
      )}
    </g>
  );
}

function Mouth({ mood, x, y, idle, scale = 1 }: Expression & {
  x: number; y: number; idle: string; scale?: number;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      {mood === "idle" && <path d={idle} fill="none" />}
      {mood === "thinking" && <path d="M-5 2Q-1 -2 4 0L7 -2" fill="none" />}
      {mood === "shocked" && <ellipse rx="4.5" ry="6.1" fill={ink} />}
      {mood === "happy" && <>
        <path d="M-10 -3Q-1 0 10 -4C9 8 -6 12 -10 -3Z" fill={ink} />
        <path d="M-4 4Q0 0 5 2Q1 7 -4 4Z" fill={coral} stroke="none" />
      </>}
    </g>
  );
}

function Accent({ mood, x = 74, y = 23 }: Expression & { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} strokeWidth="1.8">
      {mood === "happy" && <>
        <path d="M0 -6 1.8 -1.8 6 0 1.8 1.8 0 6 -1.8 1.8 -6 0 -1.8 -1.8Z" fill="#FFEF9C" />
        <circle cx="-7" cy="6" r="1.6" fill={cream} stroke="none" />
      </>}
      {mood === "thinking" && <>
        <circle r="4.5" fill={cream} /><circle cx="-5.5" cy="7" r="2" fill={cream} />
      </>}
      {mood === "shocked" && <path d="M1 -7Q9 0 6 4C3 9 -5 5 -3 0Z" fill="#A8E9F2" />}
    </g>
  );
}

function Pip({ mood }: Expression) {
  const glasses = mood === "shocked" ? "translate(0 11) rotate(6 48 48)" : "rotate(-8 48 48)";
  return (
    <>
      <path fill="#ED9952" d="M27 42 23 18Q22 15 26 17L43 29Q49 26 57 28L72 13Q75 11 75 17L73 39Q82 51 75 65L82 64 73 73Q79 87 75 98H24Q20 86 27 74L16 68 23 66Q16 58 21 48Z" />
      <path fill="#FFCE98" stroke="none" d="M26 58Q35 44 48 55Q57 44 69 50Q80 64 65 75Q47 83 32 73Z" />
      <path fill="#AD552F" stroke="none" d="m27 23 11 8 -8 3Zm36 7 9 -12 -2 12ZM39 31l6 11 1-12Zm11-2 3 10 4-11ZM22 49l9 3-10 2Zm3 9 9 1-10 4Z" />
      <path fill="#FFCE98" stroke="none" d="M37 78Q51 84 64 75L61 87 57 85 53 97H39Z" />
      {mood === "shocked" && <><Eye mood={mood} x={36} y={43} size={0.8} /><Eye mood={mood} x={58} y={41} size={0.8} /></>}
      <g transform={glasses}>
        <path d="m20 42 8 2m16 0q3 -4 7 0m18 -2 5 -4" fill="none" />
        <circle cx="36" cy="45" r="8.6" fill="#835367" /><circle cx="60" cy="45" r="8.6" fill="#835367" />
        {mood === "happy" ? <path d="m31 46 4-4 5 3m15 0 4-4 5 3" stroke={cream} fill="none" strokeWidth="2.4" />
          : <path d={mood === "thinking" ? "m37 42 2 4m22-5 2 4" : "m31 43 4-3m20 3 4-3"} stroke={cream} fill="none" strokeWidth="2.4" />}
      </g>
      <path d="m43 55 7 -1 -3 4Z" fill={ink} strokeWidth="2" />
      <Mouth mood={mood} x={49} y={66} idle="M-8 -2Q-2 6 5 0L11 -5" scale={0.88} />
      <path d="m13 56 15 4m-15 5 15 -1m37 -8 14 -6m-13 10 15 -1" fill="none" strokeWidth="2.5" />
      <Accent mood={mood} x={19} y={34} />
    </>
  );
}

function Barnaby({ mood }: Expression) {
  return (
    <>
      <path d="M18 94Q19 78 30 72Q10 66 17 53Q20 47 26 45Q24 24 41 29Q48 32 49 39Q53 22 65 25Q78 28 74 44Q90 51 81 65Q76 72 65 75Q78 83 80 96Z" fill="#71C78E" />
      <path d="M21 58Q42 68 76 56Q76 73 54 76Q30 78 21 63Z" fill="#BDE0A1" stroke="none" />
      <g transform="rotate(-15 39 27)">
        <path d="m24 31 3-15q7 -5 18 -2l9 15Z" fill="#F4BC42" />
        <path d="M20 30Q37 25 54 25L61 31Q45 37 20 36Q16 35 20 30Z" fill="#FFCF53" />
      </g>
      <Eye mood={mood} x={36} y={43} size={1.02} sleepy /><Eye mood={mood} x={63} y={38} size={1.07} sleepy />
      <path d="m23 56 6 1m38 -5 6 -2" stroke={coral} strokeWidth="5" />
      <Mouth mood={mood} x={48} y={60} idle="M-18 -2Q1 12 19 -6" scale={1.15} />
      <path d="M32 89Q43 78 58 80Q68 82 68 94H29Z" stroke="none" fill="#BDE0A1" />
      <Accent mood={mood} x={72} y={20} />
    </>
  );
}

function Marmalade({ mood }: Expression) {
  return (
    <>
      <path d="M17 95Q19 82 32 73Q20 64 23 46Q24 36 33 31L26 26Q31 22 38 26L35 16Q45 18 47 26Q61 21 70 31Q80 41 74 56Q77 67 65 74Q77 81 77 96Z" fill="#FFCF55" />
      <path d="M28 54Q29 73 46 75Q38 66 37 56Z" fill="#E8993E" stroke="none" />
      <path d="m48 25 1-16 8 8 5-9 3 11 10-5-6 16Z" fill="#F49BBB" />
      <path d="m51 21 16 4" stroke="#AF456B" strokeWidth="2" />
      <Eye mood={mood} x={43} y={45} size={0.77} tilt={-13} /><Eye mood={mood} x={65} y={41} size={0.72} />
      <path d={mood === "thinking" || mood === "shocked" ? "m36 32 8-3m16 4q4-6 9-4" : "m35 36 9 2m16-7 8 1"} fill="none" />
      <path d="M38 57Q44 52 51 53Q57 47 63 49Q70 52 77 49Q85 52 76 60Q65 70 46 66Q37 65 38 57Z" fill="#FF893F" />
      {mood === "shocked" ? <ellipse cx="58" cy="59" rx="5" ry="6" fill={ink} />
        : <path d={mood === "happy" ? "M43 58Q57 63 74 55Q56 72 43 58Z" : mood === "thinking" ? "M48 61Q57 59 65 60L71 56" : "M42 59Q58 64 76 54"} fill={mood === "happy" ? ink : "none"} />}
      <path d="M27 83Q36 78 45 84L40 87 46 90" fill="none" stroke="#B67427" strokeWidth="2.5" />
      <Accent mood={mood} x={21} y={34} />
    </>
  );
}

function Wisp({ mood }: Expression) {
  return (
    <>
      <ellipse cx="47" cy="82" rx="21" ry="4" fill="#173B8D" stroke="none" />
      <path d="M14 68Q21 62 22 48Q23 22 44 17Q66 12 73 32Q76 40 75 52Q75 62 83 69Q80 77 71 72Q63 65 60 74Q53 84 44 73Q39 68 35 75Q29 84 23 76Q20 72 14 73Z" fill="#FFF3DA" />
      <path d="M20 68Q30 62 31 49Q32 69 27 73Q23 69 20 68ZM63 69Q70 64 69 54Q74 66 78 69Q73 71 70 67Z" fill="#D8CFC1" stroke="none" />
      <g transform="rotate(-6 48 43)">
        <path d="m21 37 5 1m19 1q4-2 7 0m18-1 5-2" fill="none" />
        <rect x="24" y="33" width="22" height="19" rx="5.5" fill="#D6EBEA" strokeWidth="4" />
        <rect x="51" y="33" width="22" height="19" rx="5.5" fill="#D6EBEA" strokeWidth="4" />
        {mood === "shocked" ? <><Eye mood={mood} x={35} y={42.5} size={0.72} /><Eye mood={mood} x={62} y={42.5} size={0.72} /></>
          : <path d={mood === "happy" ? "M29 45Q35 34 41 44m15 1q6-11 12-1" : mood === "thinking" ? "m30 39 10-2m-2 3v4m18-2 11-1m-2 1v3" : "m29 42h12m-4 0v3m19-3h12m-5 0v3"} fill="none" />}
      </g>
      <Mouth mood={mood} x={50} y={59} idle="M-5 0 5 -1" scale={0.86} />
      <Accent mood={mood} x={72} y={24} />
    </>
  );
}

function Prickles({ mood }: Expression) {
  return (
    <>
      <path d="M33 76V62Q14 64 14 51L14 43Q16 37 21 40Q24 41 24 49Q25 54 32 51L31 40Q30 24 44 22Q62 19 64 36L65 47Q71 47 71 39V36Q74 29 79 33Q82 35 81 46Q80 57 65 60L66 76Z" fill="#82C883" />
      <path d="M37 70Q40 59 36 38Q36 31 42 28M61 69Q62 61 61 55" stroke="#539C68" strokeWidth="4" fill="none" />
      <path d="m28 76 36 1-5 17-24 1Z" fill="#BE6046" /><path d="m27 70 41 -1 1 8-41 2Z" fill="#ED966C" />
      <path d="m18 46-4-2m59-4 2-4m-16-8 3-4m-25 32-4 2" fill="none" strokeWidth="2" />
      <g transform="rotate(-12 41 23)">
        <path d="M39 26Q29 28 28 22Q28 17 34 17Q31 9 37 10Q42 9 43 16Q48 9 52 14Q54 19 47 23Q50 30 43 30Z" fill="#FF8AB0" />
        <circle cx="40" cy="21" r="3.2" fill="#FFD65A" strokeWidth="2" />
      </g>
      <Eye mood={mood} x={42} y={42} size={0.65} sleepy /><Eye mood={mood} x={55} y={40} size={0.7} sleepy />
      <Mouth mood={mood} x={49} y={55} idle="M-9 -1Q1 7 10 -4" scale={0.87} />
      <Accent mood={mood} x={68} y={20} />
    </>
  );
}

function Crisp({ mood }: Expression) {
  return (
    <>
      <g transform="rotate(-9 48 52)">
        <path d="M23 45Q13 37 20 25Q26 14 49 15Q72 14 78 26Q84 37 74 46L72 75Q72 81 66 82L29 82Q24 82 24 77Z" fill="#A45A34" />
        <path d="M29 42Q21 37 25 29Q28 21 49 21Q68 20 73 29Q77 37 67 42L66 75 30 76Z" fill="#FFCE85" stroke="#D38B4C" strokeWidth="2" />
        <path d="M36 24Q37 20 41 21L55 24Q60 26 55 31L51 33 50 38Q48 42 45 39L44 33 34 29Z" fill="#FFE761" strokeWidth="2.7" />
        <path d="m37 25 6 1" stroke={cream} strokeWidth="2" />
        <Eye mood={mood} x={38} y={47} size={1.03} tilt={8} /><Eye mood={mood} x={59} y={46} size={1.22} tilt={-9} />
        {mood === "thinking" && <path d="m52 34 9-3" fill="none" />}
        {mood === "idle" ? <path d="M33 64 39 60 43 65 48 60 53 64 61 59" fill="none" />
          : <Mouth mood={mood} x={49} y={64} idle="" />}
        <path d="m33 54 2 3m28-2 2-2" stroke="#B87442" strokeWidth="2" />
      </g>
      <Accent mood={mood} x={75} y={25} />
    </>
  );
}

function Zorp({ mood }: Expression) {
  return (
    <>
      <g className="quip-feeler">
        <path d="M47 34Q53 25 49 20Q41 10 33 16" strokeWidth="3.5" fill="none" />
        <circle cx="32" cy="15" r="8.4" fill="#AF8DF8" stroke="none" />
        <circle cx="32" cy="15" r="5.8" fill="#F3FA90" />
        <circle cx="30" cy="13" r="1.6" fill={cream} stroke="none" />
      </g>
      <path d="M26 88Q30 76 38 74L40 67H55L58 74Q72 76 75 88Q52 103 26 88Z" fill="#76C79D" />
      <path d="M21 44Q22 29 45 26Q67 22 75 38Q84 58 60 73Q52 80 45 75Q17 61 21 44Z" fill="#AEECB3" />
      <path d="M25 47Q22 39 32 34" stroke="#E2F7D0" fill="none" strokeWidth="4" />
      <Eye mood={mood} x={35} y={50} size={0.94} tilt={21} sleepy />
      <Eye mood={mood} x={51} y={39} size={0.83} tilt={-7} />
      <Eye mood={mood} x={66} y={46} size={0.92} tilt={-23} sleepy />
      <Mouth mood={mood} x={51} y={63} idle="M-10 -1Q-3 5 4 1L10 -5" scale={0.9} />
      <path d="M38 78Q48 86 61 76" fill="none" strokeWidth="2.5" />
      <Accent mood={mood} x={67} y={18} />
    </>
  );
}

function Gills() {
  return (
    <>
      <path d="M31 46Q20 44 16 35L18 34Q12 22 19 24Q24 25 24 31L27 30 29 38Z" fill="#FA9B99" />
      <path d="M29 54Q16 56 10 47L12 45Q7 39 12 39Q15 38 19 42L21 40 26 46Z" fill="#F88086" />
      <path d="M30 57Q25 69 15 68L16 65Q9 66 13 60L19 57 18 55 27 52Z" fill="#FA9B99" />
    </>
  );
}

function Noodle({ mood }: Expression) {
  return (
    <>
      <Gills /><g transform="translate(96 -3) scale(-1 1)"><Gills /></g>
      <path d="M31 92Q30 81 38 72Q20 68 22 53Q23 43 32 35Q45 23 60 32Q70 37 74 51Q79 66 60 73Q68 83 67 94Z" fill="#FFCCD0" />
      <path d="M34 37Q39 32 46 32" stroke="#FFF0DF" fill="none" strokeWidth="3.5" />
      <path d="M28 60 32 61m33-5 4-1" stroke="#F299A6" strokeWidth="4.5" />
      <Eye mood={mood} x={35} y={51} size={0.65} /><Eye mood={mood} x={60} y={47} size={0.76} />
      <Mouth mood={mood} x={48} y={61} idle="M-13 -1Q-8 4 -4 1Q0 8 6 2Q10 2 12 -3" />
      <path d="m45 79-11-6q-3 2-1 12l13-3m5-3 10-8q4 4 3 13l-13-2" fill="#4976D2" />
      <rect x="44" y="76" width="8" height="8" rx="3" fill="#7B9FEC" strokeWidth="2.5" />
      <Accent mood={mood} x={61} y={19} />
    </>
  );
}

function Clank({ mood }: Expression) {
  const phosphor = "#9EEBDA";
  return (
    <>
      <g transform="rotate(-5 48 49)">
        <path d="m51 25 8 -13" fill="none" /><circle cx="60" cy="12" r="4.4" fill="#F6A18A" />
        <path d="M35 71 59 71 60 79 69 84 68 94H24L25 85 36 79Z" fill="#B1B7A5" />
        <path d="m35 78 23 1m-24 5 27 1" fill="none" strokeWidth="2.2" />
        <path d="M22 27 65 25 78 32 77 66 69 74 23 72Q19 72 19 68L18 32Q18 28 22 27Z" fill="#FFDFB0" />
        <path d="m69 30 7 3 -1 33 -6 5Z" fill="#BB9F7E" stroke="none" />
        <path d="m71 38 1 12" fill="none" strokeWidth="2.2" />
        <rect x="24" y="32" width="42" height="31" rx="7" fill="#193D41" />
        <g stroke={phosphor} fill="none" strokeWidth="3.2">
          {mood === "idle" && <path d="M33 42v6m17-6h7v5m-20 7h11l4-3" />}
          {mood === "happy" && <path d="m30 46 5-5 5 5m7-1 5-5 5 5m-21 6q7 11 16 0Z" />}
          {mood === "thinking" && <path d="m29 42 8-3m-1 5v3m11-4h8v4m-16 8 4-2h5" />}
          {mood === "shocked" && <>
            <circle cx="34" cy="42.5" r="3.6" /><circle cx="53" cy="42.5" r="3.6" />
            <ellipse cx="44" cy="54" rx="2.9" ry="3.6" />
          </>}
        </g>
        <path d="m28 51 3 1m25-1 4-1" stroke={coral} strokeWidth="2.3" />
        <path d="M28 67h12" fill="none" strokeWidth="2.5" /><circle cx="61" cy="67" r="2.3" fill={coral} strokeWidth="1.5" />
      </g>
      <Accent mood={mood} x={28} y={20} />
    </>
  );
}

function Boba({ mood }: Expression) {
  return (
    <>
      <path d="M16 90Q19 77 32 68Q40 61 37 52Q29 43 34 30Q39 17 52 17Q67 15 72 30Q78 42 66 54Q62 62 70 69Q83 80 80 96Z" fill="#ADB2C1" />
      <path d="M39 48Q47 59 66 47L63 58Q55 66 39 61Z" fill="#4A9E9D" stroke="none" />
      <path d="M21 93Q27 80 42 75Q43 87 35 96Z" fill="#777D91" stroke="none" />
      {mood === "shocked" ? <>
        <path d="M65 37Q72 33 82 37L71 42Z" fill="#F8BA68" /><path d="M66 48 79 45 71 53Q67 54 66 48Z" fill="#E9904D" />
      </> : <>
        <path d={mood === "happy" ? "M63 37Q69 40 81 36Q77 51 66 47Z" : "M64 38Q70 34 74 38L82 41 66 46Z"} fill="#F8BA68" />
        <path d={mood === "thinking" ? "m68 42 8-1" : mood === "happy" ? "M66 41Q71 44 77 39Q71 48 66 41Z" : "m67 42 11-2"} fill="none" strokeWidth="2" />
      </>}
      <Eye mood={mood} x={54} y={33} size={1.22} tilt={13} sleepy />
      {mood === "thinking" && <path d="M47 22q5 -4 12 -1" fill="none" />}
      <path d="M36 67 48 70 38 91 26 86Z" fill={cream} />
      <path d="m33 74 9 4 -3 6-9-5Z" fill={coral} stroke="none" />
      <path d="M34 57Q49 65 65 55L71 66Q51 79 30 68Z" fill={cream} />
      <path d="m38 60 8 2 -5 7 -8-2Zm16 2 7-3 -3 10 -9 2Z" fill={coral} stroke="none" />
      <path d="m26 87 -2 3m6-1 -2 4m7-2 -2 4" strokeWidth="2" />
      <Accent mood={mood} x={27} y={32} />
    </>
  );
}

function Portrait({ avatar, mood }: Expression & { avatar: AvatarId }) {
  switch (avatar) {
    case "pip": return <Pip mood={mood} />;
    case "barnaby": return <Barnaby mood={mood} />;
    case "marmalade": return <Marmalade mood={mood} />;
    case "wisp": return <Wisp mood={mood} />;
    case "prickles": return <Prickles mood={mood} />;
    case "crisp": return <Crisp mood={mood} />;
    case "zorp": return <Zorp mood={mood} />;
    case "noodle": return <Noodle mood={mood} />;
    case "clank": return <Clank mood={mood} />;
    case "boba": return <Boba mood={mood} />;
    default: {
      const _exhaustive: never = avatar;
      return _exhaustive;
    }
  }
}

export function CharacterArt({ avatar, mood }: Expression & { avatar: AvatarId }) {
  return (
    <g stroke={ink} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <Portrait avatar={avatar} mood={mood} />
    </g>
  );
}
