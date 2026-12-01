export type MusicMood =
  | "lobby"
  | "writing"
  | "voting"
  | "result"
  | "ranked_finale"
  | "podium";

export type GrooveStyle =
  | "lounge_funk"
  | "bossa_cafe"
  | "quiz_clav"
  | "spy_jazz"
  | "disco_pop"
  | "brass_show";

export type LeadInstrument = "marimba" | "clav" | "vibe" | "bell" | "brass";

export type EnergyTier = "calm" | "lively" | "tense" | "climax" | "cooldown";

export interface GeneratedBar {
  chord: number[];
  rootMidi: number;
  bass: Array<number | null>; // 16 steps of absolute MIDI notes
  melody: Array<number | null>; // 16 steps of absolute MIDI notes
  brass: Array<number[] | null>; // 16 steps of brass chord hits (harmonized to chord)
  chordSteps: number[];
  kickSteps: number[];
  snareSteps: number[];
  hatSteps: number[];
  urgentHatSteps: number[];
  rideSteps: number[];
  clapSteps: number[];
  section: "intro" | "groove" | "breakdown" | "peak";
  isFillBar: boolean;
}

export interface GeneratedPiece {
  id: string;
  mood: MusicMood;
  style: GrooveStyle;
  leadVoice: LeadInstrument;
  keyRoot: number; // MIDI root (48..59)
  isMinor: boolean;
  bpm: number;
  urgentBpm: number;
  swing: number;
  bars: GeneratedBar[]; // 16-bar evolving studio arrangement
}

type ChordQuality = "maj7" | "maj6" | "min7" | "min9" | "min6" | "dom7" | "dom9" | "dim7";

interface DegreeChord {
  semitoneOffset: number;
  quality: ChordQuality;
}

const CHORD_INTERVALS: Record<ChordQuality, readonly number[]> = {
  maj7: [0, 4, 7, 11],
  maj6: [0, 4, 7, 9],
  min7: [0, 3, 7, 10],
  min9: [0, 3, 7, 10, 14],
  min6: [0, 3, 7, 9],
  dom7: [0, 4, 7, 10],
  dom9: [0, 4, 7, 10, 14],
  dim7: [0, 3, 6, 9]
};

const MAJOR_PROGRESSIONS: readonly (readonly DegreeChord[])[] = [
  [
    { semitoneOffset: 0, quality: "maj7" },
    { semitoneOffset: 9, quality: "min7" },
    { semitoneOffset: 2, quality: "min9" },
    { semitoneOffset: 7, quality: "dom9" },
    { semitoneOffset: 5, quality: "maj7" },
    { semitoneOffset: 4, quality: "min7" },
    { semitoneOffset: 2, quality: "min7" },
    { semitoneOffset: 7, quality: "dom9" }
  ],
  [
    { semitoneOffset: 2, quality: "min9" },
    { semitoneOffset: 7, quality: "dom9" },
    { semitoneOffset: 0, quality: "maj7" },
    { semitoneOffset: 9, quality: "dom7" },
    { semitoneOffset: 5, quality: "maj7" },
    { semitoneOffset: 7, quality: "dom7" },
    { semitoneOffset: 4, quality: "min7" },
    { semitoneOffset: 9, quality: "dom7" }
  ],
  [
    { semitoneOffset: 0, quality: "maj6" },
    { semitoneOffset: 5, quality: "maj7" },
    { semitoneOffset: 4, quality: "min7" },
    { semitoneOffset: 9, quality: "min7" },
    { semitoneOffset: 2, quality: "min7" },
    { semitoneOffset: 7, quality: "dom9" },
    { semitoneOffset: 0, quality: "maj6" },
    { semitoneOffset: 7, quality: "dom7" }
  ],
  [
    { semitoneOffset: 0, quality: "maj7" },
    { semitoneOffset: 2, quality: "dom9" },
    { semitoneOffset: 2, quality: "min7" },
    { semitoneOffset: 7, quality: "dom9" },
    { semitoneOffset: 5, quality: "maj7" },
    { semitoneOffset: 4, quality: "min7" },
    { semitoneOffset: 9, quality: "min7" },
    { semitoneOffset: 7, quality: "dom7" }
  ]
];

const MINOR_PROGRESSIONS: readonly (readonly DegreeChord[])[] = [
  [
    { semitoneOffset: 0, quality: "min7" },
    { semitoneOffset: 0, quality: "min6" },
    { semitoneOffset: 5, quality: "min7" },
    { semitoneOffset: 7, quality: "dom7" },
    { semitoneOffset: 8, quality: "maj7" },
    { semitoneOffset: 7, quality: "dom7" },
    { semitoneOffset: 0, quality: "min7" },
    { semitoneOffset: 7, quality: "dom9" }
  ],
  [
    { semitoneOffset: 0, quality: "min9" },
    { semitoneOffset: 5, quality: "dom9" },
    { semitoneOffset: 0, quality: "min7" },
    { semitoneOffset: 5, quality: "dom7" },
    { semitoneOffset: 10, quality: "maj7" },
    { semitoneOffset: 8, quality: "maj7" },
    { semitoneOffset: 7, quality: "dom7" },
    { semitoneOffset: 7, quality: "dom9" }
  ],
  [
    { semitoneOffset: 0, quality: "min7" },
    { semitoneOffset: 10, quality: "dom7" },
    { semitoneOffset: 8, quality: "maj7" },
    { semitoneOffset: 7, quality: "dom7" },
    { semitoneOffset: 5, quality: "min7" },
    { semitoneOffset: 0, quality: "min7" },
    { semitoneOffset: 2, quality: "dim7" },
    { semitoneOffset: 7, quality: "dom7" }
  ]
];

interface MoodSpec {
  styles: readonly GrooveStyle[];
  keys: readonly number[];
  minor: boolean;
  bpmMin: number;
  bpmMax: number;
  urgentBoost: number;
}

const MOOD_SPECS: Record<MusicMood, MoodSpec> = {
  lobby: {
    styles: ["lounge_funk", "bossa_cafe", "spy_jazz"],
    keys: [53, 50, 55, 48, 52, 58],
    minor: false,
    bpmMin: 100,
    bpmMax: 110,
    urgentBoost: 6
  },
  writing: {
    styles: ["quiz_clav", "disco_pop", "spy_jazz", "bossa_cafe"],
    keys: [48, 50, 53, 55, 57, 52],
    minor: false,
    bpmMin: 116,
    bpmMax: 122,
    urgentBoost: 6
  },
  voting: {
    styles: ["spy_jazz", "quiz_clav", "disco_pop"],
    keys: [50, 52, 53, 55, 57],
    minor: true,
    bpmMin: 118,
    bpmMax: 125,
    urgentBoost: 6
  },
  result: {
    styles: ["brass_show", "lounge_funk", "disco_pop"],
    keys: [55, 48, 53, 50],
    minor: false,
    bpmMin: 114,
    bpmMax: 120,
    urgentBoost: 6
  },
  ranked_finale: {
    styles: ["brass_show", "spy_jazz", "quiz_clav"],
    keys: [57, 50, 52, 53],
    minor: true,
    bpmMin: 124,
    bpmMax: 130,
    urgentBoost: 6
  },
  podium: {
    styles: ["brass_show", "disco_pop"],
    keys: [48, 53, 55, 50],
    minor: false,
    bpmMin: 120,
    bpmMax: 126,
    urgentBoost: 6
  }
};

const STYLE_LEADS: Record<GrooveStyle, readonly LeadInstrument[]> = {
  lounge_funk: ["vibe", "marimba"],
  bossa_cafe: ["marimba", "vibe"],
  quiz_clav: ["clav", "marimba"],
  spy_jazz: ["vibe", "clav"],
  disco_pop: ["bell", "clav"],
  brass_show: ["brass", "bell"]
};

const STYLE_SWING: Record<GrooveStyle, number> = {
  lounge_funk: 0.09,
  bossa_cafe: 0.02,
  quiz_clav: 0.05,
  spy_jazz: 0.1,
  disco_pop: 0.0,
  brass_show: 0.06
};

export const ENERGY_INTENSITY: Record<EnergyTier, number> = {
  calm: 0.22,
  cooldown: 0.3,
  lively: 0.56,
  tense: 0.85,
  climax: 1.0
};

function pick<T>(items: readonly T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)]!;
}

function pickDifferent<T>(items: readonly T[], avoid: T | null, rng: () => number): T {
  if (items.length <= 1 || avoid === null) return pick(items, rng);
  const filtered = items.filter((x) => x !== avoid);
  return filtered.length > 0 ? pick(filtered, rng) : pick(items, rng);
}

// Circle-of-fifths / relative key selection for smooth harmonic evolution
export function pickRelatedKey(
  currentKey: number,
  candidates: readonly number[],
  rng: () => number
): number {
  const normalizePitchClass = (midi: number) => ((midi % 12) + 12) % 12;
  const curPc = normalizePitchClass(currentKey);
  // Neighboring fifth (+7), fourth (+5), relative minor/major (+9 / +3), or same key (0)
  const smoothIntervals = new Set([0, 7, 5, 9, 3]);
  const related = candidates.filter((k) => {
    const diff = (normalizePitchClass(k) - curPc + 12) % 12;
    return smoothIntervals.has(diff);
  });
  const pool = related.length > 0 ? related : candidates;
  // 45% stay in key (new orchestration/motif), 55% modulate to a closely related key
  if (rng() < 0.45 && pool.includes(currentKey)) {
    return currentKey;
  }
  return pickDifferent(pool, currentKey, rng);
}

// Build a dominant turnaround chord (V7 or V9 of target tonic) to resolve cleanly into a new key
export function buildTurnaroundCadence(targetKeyRoot: number): {
  pivotChord: number[];
  dominantChord: number[];
} {
  const iiRoot = targetKeyRoot + 2;
  const vRoot = targetKeyRoot + 7;
  return {
    pivotChord: voiceChord(iiRoot, "min7"),
    dominantChord: voiceChord(vRoot, "dom9")
  };
}

function voiceChord(rootMidi: number, quality: ChordQuality): number[] {
  const raw = CHORD_INTERVALS[quality].map((interval) => rootMidi + interval);
  return raw.map((note) => {
    let n = note;
    while (n < 53) n += 12;
    while (n > 70) n -= 12;
    return n;
  });
}

function buildBassLine(
  rootMidi: number,
  quality: ChordQuality,
  style: GrooveStyle,
  section: GeneratedBar["section"],
  rng: () => number
): Array<number | null> {
  const bassRoot = rootMidi - 12 < 36 ? rootMidi : rootMidi - 12;
  const third = quality.startsWith("min") || quality === "dim7" ? 3 : 4;
  const fifth = quality === "dim7" ? 6 : 7;
  const seventh =
    quality === "maj7"
      ? 11
      : quality === "maj6" || quality === "min6" || quality === "dim7"
        ? 9
        : 10;
  const oct = 12;

  const line: Array<number | null> = Array.from({ length: 16 }, () => null);

  if (style === "disco_pop") {
    const dense = section === "groove" || section === "peak";
    for (let s = 0; s < 16; s += 2) {
      if (!dense && s % 4 === 2 && rng() < 0.35) continue;
      const offset = s % 4 === 0 ? 0 : s === 14 ? fifth : oct;
      line[s] = bassRoot + offset;
    }
    return line;
  }

  if (style === "bossa_cafe") {
    line[0] = bassRoot;
    line[3] = bassRoot + fifth;
    line[6] = bassRoot;
    line[8] = bassRoot;
    line[11] = bassRoot + fifth;
    if (section !== "intro") line[14] = bassRoot + (rng() < 0.5 ? fifth : third);
    return line;
  }

  if (style === "spy_jazz" || style === "brass_show") {
    line[0] = bassRoot;
    line[4] = bassRoot + third;
    line[8] = bassRoot + fifth;
    line[12] = bassRoot + (rng() < 0.5 ? seventh : fifth + 1);
    if (section === "peak" || section === "groove") {
      line[10] = bassRoot + fifth;
      line[14] = bassRoot + third;
    }
    return line;
  }

  line[0] = bassRoot;
  if (rng() < 0.7) line[3] = bassRoot;
  line[6] = bassRoot + fifth;
  line[8] = bassRoot;
  if (section !== "intro") line[10] = bassRoot + (rng() < 0.5 ? third : fifth);
  line[12] = bassRoot + fifth;
  if (section === "groove" || section === "peak") {
    line[14] = bassRoot + (rng() < 0.5 ? seventh : oct);
  }
  return line;
}

const CALL_RHYTHMS: readonly (readonly number[])[] = [
  [0, 3, 6, 8, 11],
  [0, 2, 6, 10, 12],
  [2, 4, 7, 10, 14],
  [0, 4, 6, 9, 12, 14],
  [0, 3, 5, 8, 12]
];

const RESPONSE_RHYTHMS: readonly (readonly number[])[] = [
  [0, 2, 4, 8, 10],
  [2, 6, 8, 11, 14],
  [0, 3, 6, 10],
  [0, 2, 5, 8, 12]
];

function buildMelodyBar(params: {
  chordRoot: number;
  quality: ChordQuality;
  rhythm: readonly number[];
  contour: number[];
  registerLift: number;
  sparse: boolean;
  rng: () => number;
}): Array<number | null> {
  const { chordRoot, quality, rhythm, contour, registerLift, sparse, rng } = params;
  const intervals = CHORD_INTERVALS[quality];
  const scaleTones = [...intervals, ...intervals.map((i) => i + 12), 2, 9, 14].sort((a, b) => a - b);

  const line: Array<number | null> = Array.from({ length: 16 }, () => null);
  let lastIdx = Math.min(scaleTones.length - 1, Math.max(0, 2 + registerLift));

  for (let i = 0; i < rhythm.length; i += 1) {
    const step = rhythm[i]!;
    if (sparse && i > 2 && rng() < 0.5) continue;
    const move = contour[i % contour.length] ?? 0;
    lastIdx = Math.max(0, Math.min(scaleTones.length - 1, lastIdx + move));
    let midi = chordRoot + 12 + scaleTones[lastIdx]!;
    while (midi < 64) midi += 12;
    while (midi > 86) midi -= 12;
    line[step] = midi;
  }

  return line;
}

function buildBrassLayer(chord: readonly number[], section: GeneratedBar["section"]): Array<number[] | null> {
  const line: Array<number[] | null> = Array.from({ length: 16 }, () => null);
  const upperTriad = chord.slice(0, 3).map((n) => (n < 60 ? n + 12 : n));
  if (section === "peak") {
    line[0] = upperTriad;
    line[6] = upperTriad;
    line[10] = upperTriad;
  } else if (section === "groove") {
    line[0] = upperTriad;
    line[10] = upperTriad;
  } else {
    line[0] = upperTriad;
  }
  return line;
}

function buildDrums(
  style: GrooveStyle,
  section: GeneratedBar["section"],
  isFillBar: boolean,
  barIdx: number
): {
  kickSteps: number[];
  snareSteps: number[];
  hatSteps: number[];
  urgentHatSteps: number[];
  rideSteps: number[];
  clapSteps: number[];
  chordSteps: number[];
} {
  let kickSteps: number[];
  let snareSteps: number[];
  let hatSteps: number[];
  // Eighth-note urgent pulse with quiet 16th-note pickups on the last beat of alternate bars
  const urgentHatSteps =
    barIdx % 2 === 1 ? [0, 2, 4, 6, 8, 10, 12, 13, 14, 15] : [0, 2, 4, 6, 8, 10, 12, 14];
  let rideSteps: number[] = [];
  let clapSteps: number[] = [];
  let chordSteps: number[];

  switch (style) {
    case "disco_pop":
      kickSteps = [0, 4, 8, 12];
      snareSteps = [4, 12];
      clapSteps = [4, 12];
      hatSteps = [2, 6, 10, 14];
      chordSteps = [0, 3, 6, 10, 14];
      break;
    case "bossa_cafe":
      kickSteps = [0, 3, 8, 11];
      snareSteps = [6, 14];
      hatSteps = [0, 2, 4, 6, 8, 10, 12, 14];
      chordSteps = [0, 3, 6, 10, 14];
      break;
    case "spy_jazz":
      kickSteps = [0, 6, 8, 14];
      snareSteps = [4, 12];
      rideSteps = [0, 2, 3, 6, 8, 10, 11, 14];
      hatSteps = [4, 12];
      chordSteps = [0, 6, 12];
      break;
    case "brass_show":
      kickSteps = [0, 4, 8, 10, 12];
      snareSteps = [4, 12];
      rideSteps = [0, 2, 4, 6, 8, 10, 12, 14];
      hatSteps = [0, 2, 4, 6, 8, 10, 12, 14];
      clapSteps = [4, 12];
      chordSteps = [0, 6, 8, 14];
      break;
    case "quiz_clav":
      kickSteps = [0, 4, 8, 12];
      snareSteps = [4, 12];
      clapSteps = [4, 12];
      hatSteps = [0, 2, 4, 6, 8, 10, 12, 14];
      chordSteps = [0, 3, 8, 11, 14];
      break;
    case "lounge_funk":
    default:
      kickSteps = [0, 6, 10];
      snareSteps = [4, 12];
      hatSteps = [0, 2, 4, 6, 8, 10, 12, 14];
      chordSteps = [0, 6, 11];
      break;
  }

  if (section === "intro") {
    kickSteps = kickSteps.filter((s) => s === 0 || s === 8);
    clapSteps = [];
  } else if (section === "breakdown") {
    chordSteps = [0, 8];
  }

  if (isFillBar) {
    snareSteps = Array.from(new Set([...snareSteps, 11, 13, 14, 15])).sort((a, b) => a - b);
  }

  return { kickSteps, snareSteps, hatSteps, urgentHatSteps, rideSteps, clapSteps, chordSteps };
}

let pieceSerial = 0;

export function generateDynamicPiece(params: {
  mood: MusicMood;
  previousPiece?: GeneratedPiece | null;
  preserveBpm?: boolean;
  preferRelatedKey?: boolean;
  rng?: () => number;
}): GeneratedPiece {
  const rng = params.rng ?? Math.random;
  const spec = MOOD_SPECS[params.mood];
  const prev = params.previousPiece ?? null;

  const style = pickDifferent(spec.styles, prev?.style ?? null, rng);
  const keyRoot =
    params.preferRelatedKey && prev
      ? pickRelatedKey(prev.keyRoot, spec.keys, rng)
      : pickDifferent(spec.keys, prev?.keyRoot ?? null, rng);
  const leadVoice = pick(STYLE_LEADS[style], rng);

  const bpm =
    params.preserveBpm && prev
      ? Math.max(spec.bpmMin, Math.min(spec.bpmMax, prev.bpm))
      : Math.round(spec.bpmMin + rng() * (spec.bpmMax - spec.bpmMin));
  const urgentBpm = bpm + spec.urgentBoost;
  const swing = STYLE_SWING[style];

  const isMinor = spec.minor || style === "spy_jazz";
  const progression = pick(isMinor ? MINOR_PROGRESSIONS : MAJOR_PROGRESSIONS, rng);

  const callRhythmA = pick(CALL_RHYTHMS, rng);
  const respRhythmA = pick(RESPONSE_RHYTHMS, rng);
  const callRhythmB = pickDifferent(CALL_RHYTHMS, callRhythmA, rng);
  const respRhythmB = pickDifferent(RESPONSE_RHYTHMS, respRhythmA, rng);

  const randomContour = () => Array.from({ length: 6 }, () => pick([-2, -1, 0, 1, 1, 2], rng));
  const contourA = randomContour();
  const contourB = randomContour();

  const bars: GeneratedBar[] = [];

  for (let barIdx = 0; barIdx < 16; barIdx += 1) {
    const degree = progression[barIdx % progression.length]!;
    const chordRoot = keyRoot + degree.semitoneOffset;
    const chord = voiceChord(chordRoot, degree.quality);

    const section: GeneratedBar["section"] =
      barIdx < 4 ? "intro" : barIdx < 8 ? "groove" : barIdx < 12 ? "breakdown" : "peak";
    const isFillBar = barIdx % 4 === 3;
    const isSectionB = barIdx % 8 >= 4;
    const isResponseBar = barIdx % 2 === 1;

    const drums = buildDrums(style, section, isFillBar, barIdx);
    const bass = buildBassLine(chordRoot, degree.quality, style, section, rng);
    const brass = buildBrassLayer(chord, section);

    // Give writing room to breathe: one short answer every two bars
    const suppressMelody =
      (section === "breakdown" && barIdx < 10) || (params.mood === "writing" && barIdx % 2 === 1);
    const melody = suppressMelody
      ? Array.from({ length: 16 }, () => null)
      : buildMelodyBar({
          chordRoot,
          quality: degree.quality,
          rhythm: isSectionB
            ? isResponseBar
              ? respRhythmB
              : callRhythmB
            : isResponseBar
              ? respRhythmA
              : callRhythmA,
          contour: isSectionB ? contourB : contourA,
          registerLift: section === "peak" ? 2 : isSectionB ? 1 : 0,
          sparse: section === "intro" || section === "breakdown",
          rng
        });

    bars.push({
      chord,
      rootMidi: chordRoot,
      bass,
      melody,
      brass,
      chordSteps: drums.chordSteps,
      kickSteps: drums.kickSteps,
      snareSteps: drums.snareSteps,
      hatSteps: drums.hatSteps,
      urgentHatSteps: drums.urgentHatSteps,
      rideSteps: drums.rideSteps,
      clapSteps: drums.clapSteps,
      section,
      isFillBar
    });
  }

  pieceSerial += 1;
  return {
    id: `${params.mood}_${style}_${keyRoot}_${pieceSerial}`,
    mood: params.mood,
    style,
    leadVoice,
    keyRoot,
    isMinor,
    bpm,
    urgentBpm,
    swing,
    bars
  };
}
