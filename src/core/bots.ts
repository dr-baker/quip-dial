import type { PlayerId } from "../shared/ids.js";
import type { HeadToHeadMatchup, RankedFinaleState, MatchupSide } from "../shared/types.js";
import { shuffleArray } from "./pairing.js";

const BOT_BONUS_QUIPS = [
  "An aggressively polite goose",
  "Three raccoons in a trench coat",
  "A cursed Costco rotisserie chicken",
  "My uncle's unsolicited crypto advice",
  "Microwaving fish in the breakroom",
  "A haunted Roomba with a butter knife",
  "Paying full price for WinRAR",
  "Two hours of unskippable tutorials",
  "A Victorian child tasting Baja Blast",
  "Whispering 'nice' during a funeral",
  "An unpaid intern named Greg",
  "A suspiciously damp handshake",
  "Clapping when the plane lands",
  "Reheating lobster in an office",
  "An IKEA manual with one missing screw",
  "A haunted Crock-Pot from 1998",
  "Sending a voice note that could be two words",
  "Bringing a guitar to a quiet dinner"
] as const;

const ACRONYM_WORDS: Record<string, readonly string[]> = {
  A: ["Aggressive", "Accidental", "Awkward", "Ambitious", "Alibi"],
  B: ["Bounced", "Baffling", "Biscuit", "Budget", "Barbecue"],
  C: ["Cursed", "Cardboard", "Caffeinated", "Chaotic", "Crouton"],
  D: ["Damp", "Dramatic", "Discount", "Doubtful", "Donut"],
  E: ["Expired", "Emergency", "Elderly", "Excessive", "Espresso"],
  F: ["Ferocious", "Feral", "Forgotten", "Fancy", "Flamingo"],
  G: ["Goblin", "Greasy", "Grumpy", "Garage", "Goose"],
  H: ["Haunted", "Homemade", "Hesitant", "Horizontal", "Hamster"],
  I: ["Illegal", "Indoor", "Instant", "Intern", "Iguana"],
  J: ["Janky", "Judgmental", "Jazzy", "Jumbo", "Jelly"],
  K: ["Ketchup", "Karaoke", "Knitted", "Chaotic", "Kayak"],
  L: ["Lukewarm", "Loud", "Legal", "Lobster", "Lawnmower"],
  M: ["Microwaved", "Mildly", "Midnight", "Mandatory", "Meatball"],
  N: ["Nervous", "Noodle", "Noisy", "Napkin", "Neighbor"],
  O: ["Overdue", "Offbrand", "Ominous", "Oatmeal", "Octopus"],
  P: ["Polite", "Pocket", "Panic", "Pigeon", "Pretzel"],
  Q: ["Questionable", "Quiet", "Quip", "Quirky", "Quesadilla"],
  R: ["Raccoon", "Recycled", "Reckless", "Roomba", "Ravioli"],
  S: ["Suspicious", "Soggy", "Secret", "Suburban", "Stapler"],
  T: ["Tactical", "Taxable", "Toast", "Trenchcoat", "Tuba"],
  U: ["Unsolicited", "Unpaid", "Unlicensed", "Uphill", "Umbrella"],
  V: ["Vintage", "Vague", "Velvet", "Victorian", "Vacuum"],
  W: ["Wobbly", "Whispered", "Weekend", "Waffle", "Walrus"],
  X: ["X-Ray", "Extra", "Xerox", "Xylophone", "Extreme"],
  Y: ["Yelling", "Yogurt", "Yawn", "Yard-Sale", "Yeti"],
  Z: ["Zesty", "Zero-Star", "Zombie", "Zipper", "Zucchini"]
};

function synthesizeAcronymExpansion(
  acronym: string,
  salt: number,
  rng: () => number
): string {
  const letters = acronym
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .split("");
  if (letters.length === 0) {
    return BOT_BONUS_QUIPS[salt % BOT_BONUS_QUIPS.length]!;
  }
  return letters
    .map((letter, idx) => {
      const bank = ACRONYM_WORDS[letter] ?? ["Mystery", "Weird", "Cosmic"];
      const offset = (salt + idx + Math.floor(rng() * bank.length)) % bank.length;
      return bank[offset]!;
    })
    .join(" ");
}

function pickUnusedQuip(
  candidates: readonly string[],
  usedTexts: ReadonlySet<string> | undefined,
  rng: () => number
): string {
  const pool = usedTexts
    ? candidates.filter((text) => !usedTexts.has(text.toLowerCase()))
    : [...candidates];
  if (pool.length > 0) {
    return pool[Math.floor(rng() * pool.length)]!;
  }
  return candidates[Math.floor(rng() * candidates.length)]!;
}

export function chooseBotQuip(
  matchup: HeadToHeadMatchup,
  botIndex: number,
  rng: () => number,
  usedTexts?: ReadonlySet<string>
): { text: string; parts?: [string, string, string] } {
  if (matchup.isThreeLine && matchup.threeLineBackupAnswers) {
    const firstChoice = matchup.threeLineBackupAnswers[botIndex % 2]!;
    const secondChoice = matchup.threeLineBackupAnswers[(botIndex + 1) % 2]!;
    const picked =
      usedTexts && usedTexts.has(firstChoice.join(" / ").toLowerCase())
        ? secondChoice
        : firstChoice;
    return {
      text: picked.join(" / "),
      parts: [picked[0], picked[1], picked[2]]
    };
  }

  const backupCandidate = matchup.backupAnswers[botIndex % 2]!;
  const backupUnused = !usedTexts || !usedTexts.has(backupCandidate.toLowerCase());
  if (backupUnused && rng() < 0.72) {
    return { text: backupCandidate };
  }
  return { text: pickUnusedQuip(BOT_BONUS_QUIPS, usedTexts, rng) };
}

export function chooseBotRankedFinaleQuip(
  rankedFinale: RankedFinaleState,
  botIndex: number,
  rng: () => number,
  usedTexts?: ReadonlySet<string>
): string {
  const availableBackups = rankedFinale.backupAnswers.filter(
    (quip) => !usedTexts || !usedTexts.has(quip.toLowerCase())
  );

  if (rankedFinale.kind === "acronym") {
    if (availableBackups.length > 0) {
      return availableBackups[botIndex % availableBackups.length]!;
    }
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const candidate = synthesizeAcronymExpansion(rankedFinale.acronym ?? "VIP", botIndex + attempt, rng);
      if (!usedTexts || !usedTexts.has(candidate.toLowerCase())) {
        return candidate;
      }
    }
    return synthesizeAcronymExpansion(rankedFinale.acronym ?? "VIP", botIndex + 13, rng);
  }

  if (availableBackups.length > 0 && rng() < 0.72) {
    return availableBackups[botIndex % availableBackups.length]!;
  }
  return pickUnusedQuip(BOT_BONUS_QUIPS, usedTexts, rng);
}

export function chooseBotMatchupVote(rng: () => number): MatchupSide {
  return rng() < 0.5 ? "left" : "right";
}

export function chooseBotRankedFinaleBallot(
  botId: PlayerId,
  eligibleTargets: readonly PlayerId[],
  rng: () => number
): { gold: PlayerId; silver?: PlayerId; bronze?: PlayerId } | null {
  const candidates = shuffleArray(
    eligibleTargets.filter((id) => id !== botId),
    rng
  );
  if (candidates.length === 0) return null;
  return {
    gold: candidates[0]!,
    silver: candidates[1],
    bronze: candidates[2]
  };
}
