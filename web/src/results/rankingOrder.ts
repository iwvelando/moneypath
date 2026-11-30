import type { BreakingPointAnswer, BreakingPointRequest, BreakingPointTarget } from '../engine/types';

/** The most values a ranking search may test, the engine's own bound. */
export const rankingMaxSteps = 5000;

export interface RankingRow {
  target: BreakingPointTarget;
  /** Absent for an assumption that is not ranked. */
  answer?: BreakingPointAnswer;
}

export interface RankingLists {
  amounts: RankingRow[];
  rates: RankingRow[];
}

/** The question that searches one assumption over its default range, or null when it has none. */
export function rankingRequest(
  scenario: string,
  target: BreakingPointTarget,
  guardrail: string,
): BreakingPointRequest | null {
  if (!target.ranking) return null;
  return {
    scenario, target: target.id, guardrail, direction: 'decrease',
    limit: target.ranking.limit, increment: target.ranking.increment, maxSteps: rankingMaxSteps,
  };
}

function group(row: RankingRow): number {
  if (!row.answer) return 2;
  return row.answer.outcome === 'holdsThroughLimit' ? 1 : 0;
}

/** Event amounts compare by percent of the planned value, rates by percentage points. */
function measure(row: RankingRow): number {
  const answer = row.answer;
  if (answer?.outcome !== 'firstFailure') return 0;
  return row.target.kind === 'eventAmount' ? answer.percent ?? Infinity : answer.distance ?? Infinity;
}

/**
 * The ranking so far, one list per kind: first failures from the smallest
 * distance, ties in the engine's target order, then the assumptions that held
 * through their limit, then those not ranked. Unfinished searches are left out.
 */
export function rankingLists(
  targets: readonly BreakingPointTarget[],
  answers: ReadonlyMap<string, BreakingPointAnswer>,
): RankingLists {
  const rows = targets.flatMap((target, index) => {
    const answer = answers.get(target.id);
    if (target.ranking && !answer) return [];
    return [{ row: answer ? { target, answer } : { target }, index }];
  });
  rows.sort((a, b) => group(a.row) - group(b.row) || measure(a.row) - measure(b.row) || a.index - b.index);
  const sorted = rows.map(({ row }) => row);
  return {
    amounts: sorted.filter((row) => row.target.kind === 'eventAmount'),
    rates: sorted.filter((row) => row.target.kind !== 'eventAmount'),
  };
}
