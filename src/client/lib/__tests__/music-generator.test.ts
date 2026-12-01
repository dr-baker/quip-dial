import { describe, expect, it } from "vitest";
import {
  buildTurnaroundCadence,
  generateDynamicPiece,
  pickRelatedKey,
  type MusicMood
} from "../music-generator.js";

const ALL_MOODS: MusicMood[] = [
  "lobby",
  "writing",
  "voting",
  "result",
  "ranked_finale",
  "podium"
];

describe("Adaptive generative soundtrack composer", () => {
  it("generates valid 16-bar multi-stem arrangements across every game mood", () => {
    for (const mood of ALL_MOODS) {
      const piece = generateDynamicPiece({ mood });
      expect(piece.bars).toHaveLength(16);
      expect(piece.bpm).toBeGreaterThanOrEqual(95);
      expect(piece.urgentBpm).toBeGreaterThan(piece.bpm);

      expect(piece.bars[0]?.section).toBe("intro");
      expect(piece.bars[4]?.section).toBe("groove");
      expect(piece.bars[8]?.section).toBe("breakdown");
      expect(piece.bars[12]?.section).toBe("peak");

      for (const bar of piece.bars) {
        expect(bar.chord.length).toBeGreaterThanOrEqual(3);
        expect(bar.bass).toHaveLength(16);
        expect(bar.melody).toHaveLength(16);
        expect(bar.brass).toHaveLength(16);
        expect(bar.urgentHatSteps.length).toBeGreaterThanOrEqual(8);
        expect(bar.chord.every((n) => n >= 48 && n <= 76)).toBe(true);
      }
    }
  });

  it("modulates cleanly through closely related Circle-of-Fifths keys and builds valid turnarounds", () => {
    const keys = [48, 50, 53, 55, 57, 52];
    const next = pickRelatedKey(48, keys, () => 0.8);
    expect(keys).toContain(next);
    expect(next).not.toBe(48);

    const cadence = buildTurnaroundCadence(55);
    expect(cadence.pivotChord.length).toBeGreaterThanOrEqual(4);
    expect(cadence.dominantChord.length).toBeGreaterThanOrEqual(4);
  });

  it("rotates groove styles across consecutive pieces for variety", () => {
    let prev = generateDynamicPiece({ mood: "writing" });
    for (let i = 0; i < 6; i += 1) {
      const next = generateDynamicPiece({
        mood: "writing",
        previousPiece: prev,
        preferRelatedKey: true
      });
      expect(next.style).not.toBe(prev.style);
      prev = next;
    }
  });
});
