import { describe, expect, it } from 'vitest';
import type { BreakingPointAnswer, BreakingPointTarget } from '../engine/types';
import { rankingLists, rankingRequest } from './rankingOrder';

const event = (id: string, value: number): BreakingPointTarget => ({
  id, name: id, kind: 'eventAmount', value,
  ranking: { limit: value > 0 ? 0 : 2 * value, increment: Math.abs(value) / 100 },
});
const rate = (id: string, value: number, kind: BreakingPointTarget['kind'] = 'investmentReturn'): BreakingPointTarget => ({
  id, name: id, kind, value, ranking: { limit: kind === 'cashRate' ? 0 : -10, increment: 0.1 },
});
const notRanked = (target: BreakingPointTarget, reason: string): BreakingPointTarget => ({
  ...target, ranking: null, notRanked: reason,
});

const base = { scenario: 0, guardrail: 'Cushion', direction: 'decrease' as const, limit: 0, increment: 1 };
const fails = (target: string, configured: number, value: number, distance: number, percent?: number): BreakingPointAnswer => ({
  ...base, target, configured, outcome: 'firstFailure', value, distance, firstBreachDate: '2027-03',
  ...(percent === undefined ? {} : { percent }),
});
const holds = (target: string, configured: number): BreakingPointAnswer => ({
  ...base, target, configured, outcome: 'holdsThroughLimit',
});

const ids = (rows: { target: BreakingPointTarget }[]) => rows.map((row) => row.target.id);

describe('rankingLists', () => {
  it('ranks amounts by percent, not dollars, and keeps them apart from rates', () => {
    const targets = [event('pay', 5000), event('rent', -2000), rate('fund', 7), rate('cash', 2, 'cashRate')];
    const answers = new Map([
      // 750 dollars is 15%; 600 dollars is 30%: the larger dollar move ranks first.
      ['pay', fails('pay', 5000, 4250, 750, 15)],
      ['rent', fails('rent', -2000, -2600, 600, 30)],
      ['fund', fails('fund', 7, 3.2, 3.8)],
      ['cash', fails('cash', 2, 0.5, 1.5)],
    ]);
    const lists = rankingLists(targets, answers);
    expect(ids(lists.amounts)).toEqual(['pay', 'rent']);
    expect(ids(lists.rates)).toEqual(['cash', 'fund']);
  });

  it('breaks ties in target order, then puts holds and the unranked last', () => {
    const targets = [
      event('a', 100), notRanked(event('zero', 0), 'Its amount is 0.'), event('b', -100), event('c', 100), event('d', 100),
    ];
    const answers = new Map([
      ['d', holds('d', 100)],
      ['c', fails('c', 100, 94, 6, 6)],
      ['b', fails('b', -100, -106, 6, 6)],
      ['a', holds('a', 100)],
    ]);
    expect(ids(rankingLists(targets, answers).amounts)).toEqual(['b', 'c', 'a', 'd', 'zero']);
  });

  it('lists only finished answers, with the unranked from the start', () => {
    const targets = [event('a', 100), rate('fund', -12), rate('bonds', 3)];
    targets[1] = notRanked(targets[1]!, 'Its return is already -10% or lower.');
    const lists = rankingLists(targets, new Map([['bonds', holds('bonds', 3)]]));
    expect(ids(lists.amounts)).toEqual([]);
    expect(ids(lists.rates)).toEqual(['bonds', 'fund']);
  });
});

describe('rankingRequest', () => {
  it('asks the engine for the target’s own default search, downward', () => {
    expect(rankingRequest('as we are', event('rent', -2000), 'Cushion')).toEqual({
      scenario: 'as we are', target: 'rent', guardrail: 'Cushion',
      direction: 'decrease', limit: -4000, increment: 20, maxSteps: 5000,
    });
    expect(rankingRequest('as we are', notRanked(event('zero', 0), 'no'), 'Cushion')).toBeNull();
  });
});
