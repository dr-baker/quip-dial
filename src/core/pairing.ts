import type { PlayerId } from "../shared/ids.js";

export type PairingTuple = readonly [PlayerId, PlayerId];

export function shuffleArray<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

function unorderedPairKey(a: PlayerId, b: PlayerId): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function countRepeats(pairs: readonly PairingTuple[], previousSet: ReadonlySet<string>): number {
  let repeats = 0;
  for (const [a, b] of pairs) {
    if (previousSet.has(unorderedPairKey(a, b))) {
      repeats += 1;
    }
  }
  return repeats;
}

function buildCyclePairs(ordered: readonly PlayerId[], step: number, rng: () => number): PairingTuple[] {
  const n = ordered.length;
  const pairs: PairingTuple[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = ordered[i]!;
    const b = ordered[(i + step) % n]!;
    const flip = rng() < 0.5;
    pairs.push(flip ? [b, a] : [a, b]);
  }
  return pairs;
}

export function buildStandardRoundPairings(
  playerIds: readonly PlayerId[],
  round: 1 | 2,
  rng: () => number,
  previousPairs?: readonly PairingTuple[]
): PairingTuple[] {
  const n = playerIds.length;
  if (n < 3) {
    throw new Error(`Need at least 3 players to build matchups, got ${n}`);
  }

  if (round === 1 || !previousPairs || previousPairs.length === 0) {
    const ordered = shuffleArray(playerIds, rng);
    const step = round === 2 && n >= 5 ? 2 : 1;
    return shuffleArray(buildCyclePairs(ordered, step, rng), rng);
  }

  const previousSet = new Set(previousPairs.map(([a, b]) => unorderedPairKey(a, b)));

  // For n === 5, the unused edges from a 5-cycle form the exact complementary 5-cycle (0 repeats).
  if (n === 5) {
    const complement: PairingTuple[] = [];
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const a = playerIds[i]!;
        const b = playerIds[j]!;
        if (!previousSet.has(unorderedPairKey(a, b))) {
          complement.push(rng() < 0.5 ? [b, a] : [a, b]);
        }
      }
    }
    if (complement.length === n) {
      return shuffleArray(complement, rng);
    }
  }

  let bestPairs: PairingTuple[] = [];
  let bestRepeats = Number.POSITIVE_INFINITY;
  const maxAttempts = n >= 5 ? 80 : 24;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const ordered = shuffleArray(playerIds, rng);
    const step = n >= 5 && attempt % 2 === 0 ? 2 : 1;
    const candidate = buildCyclePairs(ordered, step, rng);
    const repeats = countRepeats(candidate, previousSet);
    if (repeats < bestRepeats) {
      bestRepeats = repeats;
      bestPairs = candidate;
      if (repeats === 0) break;
    }
  }

  return shuffleArray(bestPairs, rng);
}

export function buildThreeLinePairings(
  playerIds: readonly PlayerId[],
  rng: () => number
): PairingTuple[] {
  const n = playerIds.length;
  if (n < 3) {
    throw new Error(`Need at least 3 players to build three-line matchups, got ${n}`);
  }

  const ordered = shuffleArray(playerIds, rng);

  if (n % 2 === 0) {
    const pairs: PairingTuple[] = [];
    for (let i = 0; i < n; i += 2) {
      const a = ordered[i]!;
      const b = ordered[i + 1]!;
      const flip = rng() < 0.5;
      pairs.push(flip ? [b, a] : [a, b]);
    }
    return shuffleArray(pairs, rng);
  }

  const pairs: PairingTuple[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = ordered[i]!;
    const b = ordered[(i + 1) % n]!;
    const flip = rng() < 0.5;
    pairs.push(flip ? [b, a] : [a, b]);
  }
  return shuffleArray(pairs, rng);
}
