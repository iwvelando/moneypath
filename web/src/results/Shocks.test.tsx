import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ForecastResults, GuardrailResult, ShockResult } from '../engine/types';
import { Comparison } from './Comparison';
import { ShockOverview, Shocks, unreachedText } from './Shocks';

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

const holds: GuardrailResult = { name: 'Cushion', kind: 'cashFloor', result: 'holds', tightestDate: '2026-01', margin: 5000 };
const breaks: GuardrailResult = {
  name: 'Cushion',
  kind: 'cashFloor',
  result: 'breaks',
  firstBreachDate: '2026-02',
  tightestDate: '2026-02',
  margin: -300,
};

const figures = (lowestCash: number, endingTotal: number) => ({
  lowestCash,
  lowestCashDate: '2026-02',
  endingCash: lowestCash,
  endingTotal,
  endingNetWorth: endingTotal,
});

function shock(name: string, guardrails: GuardrailResult[], unreached?: number[]): ShockResult {
  const difference = { difference: [0, -1000] };
  return { name, keyFigures: figures(4700, 9000), guardrails, cash: difference, total: difference, netWorth: difference, unreached };
}

function results(shocks: (ShockResult[] | undefined)[]): ForecastResults {
  const names = ['renter', 'owner'].slice(0, shocks.length);
  return {
    version: 'test',
    scenarios: names,
    rows: ['2026-01', '2026-02'].map((date) => ({
      date,
      values: names.map(() => ({ liquid: 1, total: 2, liabilities: 0, netWorth: 2, notes: [] })),
    })),
    csv: '',
    metrics: shocks.map((list) => ({ keyFigures: figures(5700, 10000), guardrails: [holds], shocks: list })),
    comparisons: [],
    warnings: [],
    configYaml: '',
  };
}

function rows(scope: ParentNode): string[][] {
  const found = scope.querySelector('.shocks-table');
  if (!found) return [];
  return [...found.querySelectorAll('tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
  );
}

describe('a scenario’s shocks', () => {
  it('lists the scenario as it is, then each shock, with its figures and guardrails', async () => {
    const run = results([[shock('Pay stops', [breaks]), shock('Flat years', [holds], [0])]]);
    await act(async () => {
      render(<Shocks results={run} scenario={0} effectCounts={[1, 2]} />, host);
    });
    const table = rows(host);
    expect(table[0]).toEqual(['Path', 'Lowest cash', 'Ending total', 'Cushion']);
    expect(table[1]![0]).toBe('As it is');
    expect(table[1]![1]).toContain('$5,700.00');
    expect(table[2]![0]).toBe('Pay stops');
    expect(table[2]![3]).toContain('Breaks in 2026-02');
    expect(table[2]![3]).toContain('$300.00 short');
    expect(table[3]![0]).toBe('Flat years Effect 1 names nothing on this path.');
  });

  it('draws the difference a chosen shock makes', async () => {
    const run = results([[shock('Pay stops', [breaks]), shock('Flat years', [holds])]]);
    await act(async () => {
      render(<Shocks results={run} scenario={0} />, host);
    });
    expect(host.querySelector('.difference__reading')?.textContent).toContain('worse off with Pay stops than without it');
    const select = host.querySelector<HTMLSelectElement>('.shocks select')!;
    expect(Array.from(select.options, (option) => option.textContent)).toEqual(['Pay stops', 'Flat years']);
    await act(async () => {
      select.value = '1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('.difference__reading')?.textContent).toContain('worse off with Flat years than without it');
    expect(host.querySelector('.shocks .chart')).not.toBeNull();
  });

  it('shows nothing for a plan without shocks', async () => {
    await act(async () => {
      render(<Shocks results={results([undefined])} scenario={0} />, host);
    });
    expect(host.innerHTML).toBe('');
  });

  it('says, in today’s dollars, that a path with an inflation change is read at its own prices', async () => {
    const run = results([[shock('Surge', [holds])]]);
    const note = 'In today’s dollars, a shock with an inflation change is read at its own prices, not the plan’s.';
    await act(async () => {
      render(<Shocks results={run} scenario={0} todaysDollars changesInflation />, host);
    });
    expect(host.querySelector('.shocks .results__section-heading')?.textContent).toContain(note);
    for (const [todaysDollars, changesInflation] of [
      [false, true],
      [true, false],
    ]) {
      await act(async () => {
        render(<Shocks results={run} scenario={0} todaysDollars={todaysDollars} changesInflation={changesInflation} />, host);
      });
      expect(host.textContent).not.toContain('read at its own prices');
    }
  });

  it('says in words which effects name nothing on the path', () => {
    const s = shock('s', [], [0, 2]);
    expect(unreachedText(s, 3)).toBe('Effects 1 and 3 name nothing on this path.');
    expect(unreachedText(shock('s', [], [0, 1]), 2)).toBe('Its effects name nothing on this path.');
    expect(unreachedText(shock('s', [], [0]), 1)).toBe('Its effect names nothing on this path.');
    expect(unreachedText(shock('s', []), 1)).toBeNull();
  });
});

describe('the shocks overview', () => {
  it('marks the scenarios on which a shock breaks a guardrail', async () => {
    const run = results([[shock('Pay stops', [breaks])], [shock('Pay stops', [holds])]]);
    await act(async () => {
      render(<ShockOverview results={run} />, host);
    });
    expect(rows(host)).toEqual([
      ['Scenario', 'Pay stops'],
      ['renter', 'Pay stops Breaks Cushion'],
      ['owner', 'Pay stops No guardrail breaks'],
    ]);
  });

  it('sits in the comparison, and is left out without shocks', async () => {
    await act(async () => {
      render(<Comparison results={results([undefined, undefined])} onOpenScenario={() => {}} />, host);
    });
    expect(host.querySelector('.shocks-table')).toBeNull();
    await act(async () => {
      render(<Comparison results={results([[shock('Pay stops', [breaks])], [shock('Pay stops', [holds])]])} onOpenScenario={() => {}} />, host);
    });
    expect(host.querySelector('.shocks-table')).not.toBeNull();
  });
});
