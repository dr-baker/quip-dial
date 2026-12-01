import type { PlayerId } from "../shared/ids.js";
import type { GameConfig } from "../shared/schemas.js";
import type {
  AwardItem,
  HeadToHeadMatchup,
  RankedFinaleState,
  MatchupResultSummary,
  MatchupSide,
  PlayerRecord
} from "../shared/types.js";
import { isJinxMatch, isThreeLineJinx } from "./jinx.js";

function roundPointsToTen(value: number): number {
  return Math.round(value / 10) * 10;
}

export function computePlayerRanks(
  players: readonly { id: PlayerId; score: number }[]
): Map<PlayerId, number> {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  const ranks = new Map<PlayerId, number>();
  let currentRank = 1;
  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i]!;
    if (i > 0 && entry.score < sorted[i - 1]!.score) {
      currentRank = i + 1;
    }
    ranks.set(entry.id, currentRank);
  }
  return ranks;
}

export function getMatchupPoolAndBonus(
  round: 1 | 2 | 3,
  isThreeLine: boolean,
  scoring: GameConfig["scoring"],
  poolDivisor = 1
): { pool: number; sweepBonus: number } {
  const safeDivisor = poolDivisor > 1 ? poolDivisor : 1;
  if (isThreeLine || round === 3) {
    return {
      pool: roundPointsToTen(scoring.threeLinePool / safeDivisor),
      sweepBonus: roundPointsToTen(scoring.threeLineSweepBonus / safeDivisor)
    };
  }
  if (round === 2) {
    return { pool: scoring.round2Pool, sweepBonus: scoring.round2SweepBonus };
  }
  return { pool: scoring.round1Pool, sweepBonus: scoring.round1SweepBonus };
}

export function detectMatchupJinx(matchup: HeadToHeadMatchup): boolean {
  const left = matchup.leftEntry;
  const right = matchup.rightEntry;
  if (!left || !right || left.timedOut || right.timedOut) {
    return false;
  }
  if (matchup.isThreeLine && left.parts && right.parts) {
    return isThreeLineJinx(left.parts, right.parts);
  }
  return isJinxMatch(left.text, right.text);
}

export function evaluateMatchupResult(
  matchup: HeadToHeadMatchup,
  scoring: GameConfig["scoring"],
  poolDivisor = 1
): MatchupResultSummary {
  const left = matchup.leftEntry;
  const right = matchup.rightEntry;
  const { pool, sweepBonus } = getMatchupPoolAndBonus(
    matchup.round,
    matchup.isThreeLine,
    scoring,
    poolDivisor
  );

  const leftValid = Boolean(left && !left.timedOut && left.text.trim().length > 0);
  const rightValid = Boolean(right && !right.timedOut && right.text.trim().length > 0);

  if (!leftValid && !rightValid) {
    return {
      isJinx: false,
      noContest: true,
      leftVotes: 0,
      rightVotes: 0,
      leftAudienceVotes: 0,
      rightAudienceVotes: 0,
      leftVoters: [],
      rightVoters: [],
      leftShare: 0,
      rightShare: 0,
      leftPoints: 0,
      rightPoints: 0,
      sweepSide: null,
      sweepBonusAwarded: 0
    };
  }

  if (leftValid && !rightValid) {
    const raw = left?.usedBackupAnswer ? pool * scoring.backupAnswerMultiplier : pool;
    return {
      isJinx: false,
      noContest: false,
      leftVotes: 0,
      rightVotes: 0,
      leftAudienceVotes: 0,
      rightAudienceVotes: 0,
      leftVoters: [],
      rightVoters: [],
      leftShare: 1,
      rightShare: 0,
      leftPoints: roundPointsToTen(raw),
      rightPoints: 0,
      sweepSide: null,
      sweepBonusAwarded: 0
    };
  }

  if (!leftValid && rightValid) {
    const raw = right?.usedBackupAnswer ? pool * scoring.backupAnswerMultiplier : pool;
    return {
      isJinx: false,
      noContest: false,
      leftVotes: 0,
      rightVotes: 0,
      leftAudienceVotes: 0,
      rightAudienceVotes: 0,
      leftVoters: [],
      rightVoters: [],
      leftShare: 0,
      rightShare: 1,
      leftPoints: 0,
      rightPoints: roundPointsToTen(raw),
      sweepSide: null,
      sweepBonusAwarded: 0
    };
  }

  if (detectMatchupJinx(matchup)) {
    return {
      isJinx: true,
      noContest: false,
      leftVotes: 0,
      rightVotes: 0,
      leftAudienceVotes: 0,
      rightAudienceVotes: 0,
      leftVoters: [],
      rightVoters: [],
      leftShare: 0.5,
      rightShare: 0.5,
      leftPoints: 0,
      rightPoints: 0,
      sweepSide: null,
      sweepBonusAwarded: 0
    };
  }

  const leftVoters: PlayerId[] = [];
  const rightVoters: PlayerId[] = [];
  for (const [voterId, side] of Object.entries(matchup.votes)) {
    if (side === "left") {
      leftVoters.push(voterId as PlayerId);
    } else {
      rightVoters.push(voterId as PlayerId);
    }
  }

  let leftAudienceVotes = 0;
  let rightAudienceVotes = 0;
  for (const side of Object.values(matchup.audienceVotes)) {
    if (side === "left") leftAudienceVotes += 1;
    else rightAudienceVotes += 1;
  }

  const totalPlayerVotes = leftVoters.length + rightVoters.length;
  const totalAudienceVotes = leftAudienceVotes + rightAudienceVotes;

  if (totalPlayerVotes === 0 && totalAudienceVotes === 0) {
    return {
      isJinx: false,
      noContest: true,
      leftVotes: 0,
      rightVotes: 0,
      leftAudienceVotes: 0,
      rightAudienceVotes: 0,
      leftVoters: [],
      rightVoters: [],
      leftShare: 0,
      rightShare: 0,
      leftPoints: 0,
      rightPoints: 0,
      sweepSide: null,
      sweepBonusAwarded: 0
    };
  }

  const audienceLeftWeight =
    totalAudienceVotes > 0
      ? (leftAudienceVotes / totalAudienceVotes) * scoring.audienceVoteWeight
      : 0;
  const audienceRightWeight =
    totalAudienceVotes > 0
      ? (rightAudienceVotes / totalAudienceVotes) * scoring.audienceVoteWeight
      : 0;

  const weightedLeft = leftVoters.length + audienceLeftWeight;
  const weightedRight = rightVoters.length + audienceRightWeight;
  const weightedTotal = weightedLeft + weightedRight;

  const leftShare = weightedTotal > 0 ? weightedLeft / weightedTotal : 0;
  const rightShare = weightedTotal > 0 ? weightedRight / weightedTotal : 0;

  let sweepSide: MatchupSide | null = null;
  if (totalPlayerVotes >= scoring.minVotersForSweep) {
    const leftSweptPlayers = leftVoters.length === totalPlayerVotes;
    const rightSweptPlayers = rightVoters.length === totalPlayerVotes;
    const audienceSupportsLeft =
      totalAudienceVotes === 0 || leftAudienceVotes >= rightAudienceVotes;
    const audienceSupportsRight =
      totalAudienceVotes === 0 || rightAudienceVotes >= leftAudienceVotes;

    if (leftSweptPlayers && audienceSupportsLeft) {
      sweepSide = "left";
    } else if (rightSweptPlayers && audienceSupportsRight) {
      sweepSide = "right";
    }
  }

  let leftRaw = pool * leftShare + (sweepSide === "left" ? sweepBonus : 0);
  let rightRaw = pool * rightShare + (sweepSide === "right" ? sweepBonus : 0);

  if (left?.usedBackupAnswer) leftRaw *= scoring.backupAnswerMultiplier;
  if (right?.usedBackupAnswer) rightRaw *= scoring.backupAnswerMultiplier;

  const sweepBonusAwarded =
    sweepSide === "left"
      ? roundPointsToTen(sweepBonus * (left?.usedBackupAnswer ? scoring.backupAnswerMultiplier : 1))
      : sweepSide === "right"
        ? roundPointsToTen(sweepBonus * (right?.usedBackupAnswer ? scoring.backupAnswerMultiplier : 1))
        : 0;

  return {
    isJinx: false,
    noContest: false,
    leftVotes: leftVoters.length,
    rightVotes: rightVoters.length,
    leftAudienceVotes,
    rightAudienceVotes,
    leftVoters,
    rightVoters,
    leftShare,
    rightShare,
    leftPoints: roundPointsToTen(leftRaw),
    rightPoints: roundPointsToTen(rightRaw),
    sweepSide,
    sweepBonusAwarded
  };
}

export function evaluateRankedFinaleScores(
  rankedFinale: RankedFinaleState,
  scoring: GameConfig["scoring"]
): Record<
  string,
  { goldCount: number; silverCount: number; bronzeCount: number; points: number; isWinner: boolean }
> {
  const tally: Record<
    string,
    { goldCount: number; silverCount: number; bronzeCount: number; rawPoints: number }
  > = {};

  for (const playerId of Object.keys(rankedFinale.entries)) {
    tally[playerId] = { goldCount: 0, silverCount: 0, bronzeCount: 0, rawPoints: 0 };
  }

  const validIds = Object.keys(rankedFinale.entries).filter((id) => {
    const entry = rankedFinale.entries[id];
    return Boolean(entry && !entry.timedOut && entry.text.trim().length > 0);
  });

  // Sole valid submission wins by walkover.
  if (validIds.length === 1) {
    const soleId = validIds[0]!;
    const soleEntry = rankedFinale.entries[soleId]!;
    const walkoverPoints = roundPointsToTen(
      scoring.rankedFinaleWinnerBonus * (soleEntry.usedBackupAnswer ? scoring.backupAnswerMultiplier : 1)
    );
    const results: Record<
      string,
      { goldCount: number; silverCount: number; bronzeCount: number; points: number; isWinner: boolean }
    > = {};
    for (const playerId of Object.keys(tally)) {
      const isSole = playerId === soleId;
      results[playerId] = {
        goldCount: 0,
        silverCount: 0,
        bronzeCount: 0,
        points: isSole ? walkoverPoints : 0,
        isWinner: isSole
      };
    }
    return results;
  }

  for (const ballot of Object.values(rankedFinale.ballots)) {
    if (ballot.gold && tally[ballot.gold]) {
      tally[ballot.gold]!.goldCount += 1;
      tally[ballot.gold]!.rawPoints += scoring.rankedFinaleMedalPoints.gold;
    }
    if (ballot.silver && tally[ballot.silver]) {
      tally[ballot.silver]!.silverCount += 1;
      tally[ballot.silver]!.rawPoints += scoring.rankedFinaleMedalPoints.silver;
    }
    if (ballot.bronze && tally[ballot.bronze]) {
      tally[ballot.bronze]!.bronzeCount += 1;
      tally[ballot.bronze]!.rawPoints += scoring.rankedFinaleMedalPoints.bronze;
    }
  }

  const audienceBallots = Object.values(rankedFinale.audienceBallots);
  if (audienceBallots.length > 0) {
    const scale = scoring.audienceVoteWeight / audienceBallots.length;
    for (const ballot of audienceBallots) {
      if (ballot.gold && tally[ballot.gold]) {
        tally[ballot.gold]!.rawPoints += scoring.rankedFinaleMedalPoints.gold * scale;
      }
      if (ballot.silver && tally[ballot.silver]) {
        tally[ballot.silver]!.rawPoints += scoring.rankedFinaleMedalPoints.silver * scale;
      }
      if (ballot.bronze && tally[ballot.bronze]) {
        tally[ballot.bronze]!.rawPoints += scoring.rankedFinaleMedalPoints.bronze * scale;
      }
    }
  }

  // Apply Backup Answer multiplier BEFORE selecting winners so winner always has the top score.
  const adjustedBase: Record<string, number> = {};
  let topAdjusted = 0;
  for (const [playerId, row] of Object.entries(tally)) {
    const entry = rankedFinale.entries[playerId];
    if (!entry || entry.timedOut) {
      adjustedBase[playerId] = 0;
      continue;
    }
    const base = entry.usedBackupAnswer ? row.rawPoints * scoring.backupAnswerMultiplier : row.rawPoints;
    adjustedBase[playerId] = base;
    if (base > topAdjusted) {
      topAdjusted = base;
    }
  }

  const winnerIds =
    topAdjusted > 0
      ? Object.keys(tally).filter((id) => {
          const entry = rankedFinale.entries[id];
          return Boolean(
            entry && !entry.timedOut && Math.abs((adjustedBase[id] ?? 0) - topAdjusted) < 1e-6
          );
        })
      : [];
  const winnerSet = new Set(winnerIds);
  const splitBonus = winnerIds.length > 0 ? scoring.rankedFinaleWinnerBonus / winnerIds.length : 0;

  const results: Record<
    string,
    { goldCount: number; silverCount: number; bronzeCount: number; points: number; isWinner: boolean }
  > = {};

  for (const [playerId, row] of Object.entries(tally)) {
    const isWinner = winnerSet.has(playerId);
    const total = (adjustedBase[playerId] ?? 0) + (isWinner ? splitBonus : 0);
    results[playerId] = {
      goldCount: row.goldCount,
      silverCount: row.silverCount,
      bronzeCount: row.bronzeCount,
      points: roundPointsToTen(total),
      isWinner
    };
  }

  return results;
}

export function computeGameAwards(players: readonly PlayerRecord[]): AwardItem[] {
  if (players.length === 0) return [];
  const awards: AwardItem[] = [];

  const sharpest = [...players].sort((a, b) => b.bestMatchupPoints - a.bestMatchupPoints)[0];
  if (sharpest && sharpest.bestMatchupPoints > 0) {
    awards.push({
      id: "sharpest-wit",
      title: "Sharpest Wit",
      subtitle: "Biggest single-prompt score",
      winnerId: sharpest.id,
      winnerName: sharpest.name,
      winnerAvatar: sharpest.avatar,
      statLabel: `${sharpest.bestMatchupPoints.toLocaleString()} pts`
    });
  }

  const sweeper = [...players].sort((a, b) => b.sweepCount - a.sweepCount)[0];
  if (sweeper && sweeper.sweepCount > 0) {
    awards.push({
      id: "sweep-royalty",
      title: "Sweep Royalty",
      subtitle: "Most voting sweeps",
      winnerId: sweeper.id,
      winnerName: sweeper.name,
      winnerAvatar: sweeper.avatar,
      statLabel: `${sweeper.sweepCount} sweep${sweeper.sweepCount === 1 ? "" : "s"}`
    });
  }

  const fastest = [...players].sort((a, b) => b.speedDemonCount - a.speedDemonCount)[0];
  if (fastest && fastest.speedDemonCount > 0 && awards.length < 3) {
    awards.push({
      id: "speed-demon",
      title: "Speed Demon",
      subtitle: "Fastest fingers in the room",
      winnerId: fastest.id,
      winnerName: fastest.name,
      winnerAvatar: fastest.avatar,
      statLabel: `${fastest.speedDemonCount} lightning quip${fastest.speedDemonCount === 1 ? "" : "s"}`
    });
  }

  const clutch = [...players].sort((a, b) => b.buzzerSaveCount - a.buzzerSaveCount)[0];
  if (clutch && clutch.buzzerSaveCount > 0 && awards.length < 3) {
    awards.push({
      id: "buzzer-beater",
      title: "Buzzer Beater",
      subtitle: "Submitted with seconds to spare",
      winnerId: clutch.id,
      winnerName: clutch.name,
      winnerAvatar: clutch.avatar,
      statLabel: `${clutch.buzzerSaveCount} clutch save${clutch.buzzerSaveCount === 1 ? "" : "s"}`
    });
  }

  const safetyChamp = [...players].sort((a, b) => b.backupAnswerCount - a.backupAnswerCount)[0];
  if (safetyChamp && safetyChamp.backupAnswerCount > 0 && awards.length < 3) {
    awards.push({
      id: "safety-net",
      title: "Safety Net",
      subtitle: "Most backup answers used",
      winnerId: safetyChamp.id,
      winnerName: safetyChamp.name,
      winnerAvatar: safetyChamp.avatar,
      statLabel: `${safetyChamp.backupAnswerCount} used`
    });
  }

  return awards;
}
