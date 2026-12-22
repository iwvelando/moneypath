import { render } from 'preact';
import { useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Adjustment, AdjustmentStatus } from '../config/adjustments';
import { fromConfigDocument } from '../config/serialize';
import type { ConfigModel } from '../config/types';
import type { ForecastResults, OptimizationSummary, Reading } from '../engine/types';
import { nextFrame } from '../test/firstFrame';
import { ResultsView } from './ResultsView';

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

function summary(extra: Partial<OptimizationSummary> = {}): OptimizationSummary {
  return {
    targetName: 'New expense',
    field: 'amount',
    original: -500,
    value: -184.72,
    originalDisplay: '-$500.00',
    valueDisplay: '-$184.72',
    floor: 6275,
    minimumCash: 6275.04,
    headroom: 0.04,
    iterations: 16,
    converged: true,
    notes: [],
    ...extra,
  };
}

function show(optimizations: OptimizationSummary[], status: AdjustmentStatus): void {
  const results: ForecastResults = {
    version: 'test',
    scenarios: ['plan'],
    rows: [],
    csv: '',
    metrics: [{ optimizations }],
    warnings: [],
    configYaml: '',
  };
  render(
    <ResultsView
      results={results}
      durationMs={1}
      optimizerRan
      onDownloadCsv={() => {}}
      statusOf={(_: Adjustment) => status}
      onApply={() => {}}
    />,
    host,
  );
}

function buttonLabels(): string[] {
  return Array.from(host.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? '');
}

describe('the optimizer adjustments card', () => {
  it('offers only the per-adjustment button when there is one adjustment to apply', () => {
    show([summary()], 'pending');
    expect(buttonLabels()).toContain('Apply to plan');
    expect(buttonLabels().some((label) => label.startsWith('Apply all'))).toBe(false);
  });

  it('offers to apply them all when there are several', () => {
    show([summary(), summary({ targetName: 'Other' })], 'pending');
    expect(buttonLabels()).toContain('Apply all 2 to plan');
  });

  function meta(): string {
    return host.querySelector('.adjustments__meta')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  it('reports the floor, lowest cash and headroom of the cash floor a target is held to', () => {
    show(
      [
        summary({
          floor: 5000,
          minimumCash: 5000.12,
          headroom: 0.12,
          guardrail: { name: 'Cushion', kind: 'cashFloor', result: 'holds', tightestDate: '2026-12', margin: 0.12 },
        }),
      ],
      'pending',
    );
    expect(meta()).toBe('held to Cushion · floor $5,000.00 · lowest cash $5,000.12 · headroom $0.12 · 16 iterations · converged');
  });

  it('reports a lasts guardrail by its lowest balance', () => {
    show(
      [
        summary({
          floor: 30000,
          minimumCash: 45225,
          headroom: 15225,
          guardrail: { name: 'Brokerage lasts', kind: 'lasts', result: 'holds', tightestDate: '2025-06', margin: 15225 },
        }),
      ],
      'pending',
    );
    expect(meta()).toBe(
      'held to Brokerage lasts · floor $30,000.00 · lowest balance $45,225.00 · headroom $15,225.00 · 16 iterations · converged',
    );
  });

  it('reports a debt-free guardrail by when the debt is cleared, with no dollar floor', () => {
    const held = { name: 'Paid off', kind: 'debtFree', result: 'holds', tightestDate: '2026-06', marginMonths: 0 } as const;
    show([summary({ floor: undefined, minimumCash: undefined, headroom: undefined, guardrail: held })], 'pending');
    expect(meta()).toBe('held to Paid off · debt-free from 2026-06, right on time · 16 iterations · converged');

    const late = {
      name: 'Paid off',
      kind: 'debtFree',
      result: 'breaks',
      firstBreachDate: '2025-08',
      owed: 51234.5,
      tightestDate: '2025-12',
      marginMonths: -4,
    } as const;
    show(
      [summary({ floor: undefined, minimumCash: undefined, headroom: undefined, guardrail: late, converged: false })],
      'missing',
    );
    expect(meta()).toBe(
      'held to Paid off · breaks in 2025-08, owes $51,234.50 then; debt-free from 2025-12, 4 months late · 16 iterations · not converged',
    );
  });

  it('claims no application when the optimizer kept the configured value', () => {
    show([summary({ original: -184.72, originalDisplay: '-$184.72', iterations: 0 })], 'unchanged');
    expect(host.textContent).not.toContain('Applied to your plan');
    expect(host.textContent).toContain('already');
    expect(buttonLabels().some((label) => label.startsWith('Apply'))).toBe(false);
  });
});

function showScenarios(names: string[], plan?: ConfigModel, earliestPlan?: ConfigModel): void {
  act(() => renderScenarios(names, plan, earliestPlan));
}

function renderScenarios(names: string[], plan?: ConfigModel, earliestPlan?: ConfigModel): void {
  const results: ForecastResults = {
    version: 'test',
    scenarios: names,
    rows: ['2026-01', '2026-02'].map((date, row) => ({
      date,
      values: names.map((_, i) => ({ liquid: 100 * (i + 1) + row, total: 1000 * (i + 1) + row, notes: [] })),
    })),
    csv: '',
    metrics: names.map(() => ({ optimizations: [] })),
    warnings: [],
    configYaml: '',
  };
  render(
    <ResultsView
      results={results}
      durationMs={1}
      optimizerRan={false}
      onDownloadCsv={() => {}}
      statusOf={(_: Adjustment) => 'missing'}
      onApply={() => {}}
      flip={plan ? { plan, run: () => new Promise(() => {}), onKeep: () => null } : undefined}
      earliest={earliestPlan ? { plan: earliestPlan, run: () => new Promise(() => {}) } : undefined}
    />,
    host,
  );
}

function tabs(): HTMLButtonElement[] {
  return Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]'));
}

function tabNames(): string[] {
  return tabs().map((tab) => tab.textContent?.trim() ?? '');
}

function press(tab: HTMLButtonElement, key: string): void {
  act(() => {
    tab.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

describe('the comparison entry', () => {
  it('is absent when the plan has one scenario', () => {
    showScenarios(['only']);
    expect(tabNames()).toEqual(['only']);
    expect(host.querySelector('.comparison')).toBeNull();
    expect(host.querySelector('.results-table')).not.toBeNull();
  });

  it('follows the scenario tabs and leaves the first scenario selected', () => {
    showScenarios(['a', 'b']);
    expect(tabNames()).toEqual(['a', 'b', 'Compare']);
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(host.querySelector('.comparison')).toBeNull();
  });

  it('shows every scenario on one chart in place of a single scenario', () => {
    showScenarios(['a', 'b']);
    const compare = tabs()[2]!;
    act(() => compare.click());
    expect(compare.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.comparison')).not.toBeNull();
    expect(host.querySelectorAll('.comparison .chart__line')).toHaveLength(2);
    // The per-scenario parts belong to one scenario and step aside.
    expect(host.querySelector('.results-table')).toBeNull();
    expect(host.querySelector('.summary')).toBeNull();
    const panel = host.querySelector('[role="tabpanel"]')!;
    expect(panel.getAttribute('aria-labelledby')).toBe(compare.id);
    expect(compare.getAttribute('aria-controls')).toBe(panel.id);
  });

  it('adds the difference between two scenarios when the engine reports one', () => {
    const results: ForecastResults = {
      version: 'test',
      scenarios: ['a', 'b'],
      rows: [{ date: '2026-01', values: [{ liquid: 1, total: 2 }, { liquid: 1, total: 2 }] }],
      csv: '',
      metrics: [{}, {}],
      comparisons: [
        { scenario: 0, against: 1, cash: { difference: [5], breakEven: [] }, total: { difference: [7], breakEven: [] } },
        { scenario: 1, against: 0, cash: { difference: [-5], breakEven: [] }, total: { difference: [-7], breakEven: [] } },
      ],
      warnings: [],
      configYaml: '',
    };
    act(() => {
      render(
        <ResultsView
          results={results}
          durationMs={1}
          optimizerRan={false}
          onDownloadCsv={() => {}}
          statusOf={(_: Adjustment) => 'missing'}
          onApply={() => {}}
        />,
        host,
      );
    });
    // It belongs to the comparison, not to any one scenario.
    expect(host.querySelector('.difference')).toBeNull();
    act(() => tabs()[2]!.click());
    expect(host.querySelector('[role="tabpanel"] .difference')).not.toBeNull();
    act(() => tabs()[0]!.click());
    expect(host.querySelector('.difference')).toBeNull();
  });

  it('returns to a scenario from the comparison', () => {
    showScenarios(['a', 'b']);
    act(() => tabs()[2]!.click());
    act(() => tabs()[1]!.click());
    expect(host.querySelector('.comparison')).toBeNull();
    expect(host.querySelector('.results-table')).not.toBeNull();
    expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
  });

  it('moves focus with the selection when the arrow keys walk the tabs', () => {
    showScenarios(['a', 'b']);
    tabs()[0]!.focus();
    press(tabs()[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(tabs()[1]);
    press(tabs()[1]!, 'ArrowRight');
    expect(document.activeElement).toBe(tabs()[2]);
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([-1, -1, 0]);
    press(tabs()[2]!, 'ArrowRight');
    expect(document.activeElement).toBe(tabs()[0]);
    press(tabs()[0]!, 'ArrowLeft');
    expect(document.activeElement).toBe(tabs()[2]);
  });

  it('opens a scenario from its row in the key figures, taking focus to its tab', () => {
    showScenarios(['a', 'b', 'c']);
    act(() => tabs()[3]!.click());
    const open = host.querySelectorAll<HTMLButtonElement>('.comparison tbody th button')[1]!;
    // A click no pointer press counted: the keyboard.
    act(() => {
      open.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    expect(host.querySelector('.comparison')).toBeNull();
    expect(host.querySelector('.results-table')).not.toBeNull();
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false', 'false']);
    expect(document.activeElement).toBe(tabs()[1]);
    // Reached from the keyboard, the tab shows its focus ring as usual.
    expect(tabs()[1]!.classList.contains('is-focus-quiet')).toBe(false);
  });

  it('draws no focus ring on the tab when a tap or click opened the scenario', () => {
    showScenarios(['a', 'b']);
    act(() => tabs()[2]!.click());
    const open = host.querySelectorAll<HTMLButtonElement>('.comparison tbody th button')[1]!;
    act(() => {
      open.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(document.activeElement).toBe(tabs()[1]);
    expect(tabs()[1]!.classList.contains('is-focus-quiet')).toBe(true);
    // The ring comes back once focus has left and returned.
    act(() => tabs()[1]!.blur());
    act(() => tabs()[1]!.focus());
    expect(tabs()[1]!.classList.contains('is-focus-quiet')).toBe(false);
  });

  it('falls back to the first scenario when a new run has only one', () => {
    showScenarios(['a', 'b']);
    act(() => tabs()[2]!.click());
    showScenarios(['a']);
    expect(tabNames()).toEqual(['a']);
    expect(host.querySelector('.comparison')).toBeNull();
    expect(host.querySelector('.results-table')).not.toBeNull();
  });

  it('keeps a scenario picked before the next frame when a new run has fewer', async () => {
    showScenarios(['a', 'b', 'c']);
    act(() => tabs()[2]!.click());
    renderScenarios(['a', 'b']);
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    tabs()[1]!.click();
    await nextFrame();
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
  });
});

describe('flipping one choice from a scenario', () => {
  const plan = (scenarios: Record<string, unknown>[], options = ['Stay', 'Move']) =>
    fromConfigDocument({
      version: 2,
      simulation: { endDate: '2030-01' },
      choices: [{ name: 'Home', options: options.map((name) => ({ name })) }],
      scenarios,
    });
  const flipHeading = () =>
    [...host.querySelectorAll('h3')].find((h) => h.textContent?.trim() === 'Flip one choice') ?? null;

  it('is offered on the scenario’s own tab, even for a plan with one scenario', () => {
    showScenarios(['only'], plan([{ name: 'only', select: { Home: 'Stay' } }]));
    expect(tabNames()).toEqual(['only']);
    expect(flipHeading()).not.toBeNull();
    expect(host.querySelector('.flip')?.textContent).toContain('Instead of Stay');
  });

  it('follows the scenario whose tab is open, and stays out of the comparison', () => {
    showScenarios(
      ['a', 'b'],
      plan([
        { name: 'a', select: { Home: 'Stay' } },
        { name: 'parked', active: false, select: { Home: 'Stay' } },
        { name: 'b', select: { Home: 'Move' } },
      ]),
    );
    expect(host.querySelector('.flip')?.textContent).toContain('Instead of Stay');
    act(() => tabs()[1]!.click());
    expect(host.querySelector('.flip')?.textContent).toContain('Instead of Move');
    act(() => tabs()[2]!.click());
    expect(flipHeading()).toBeNull();
  });

  it('is absent when no choice has another option, and when the plan has no choices', () => {
    showScenarios(['only'], plan([{ name: 'only', select: { Home: 'Stay' } }], ['Stay']));
    expect(flipHeading()).toBeNull();
    showScenarios(['only'], fromConfigDocument({ version: 2, simulation: { endDate: '2030-01' }, scenarios: [{ name: 'only' }] }));
    expect(flipHeading()).toBeNull();
    showScenarios(['only']);
    expect(flipHeading()).toBeNull();
  });
});

describe('the earliest month from a scenario', () => {
  const plan = (guardrails: Record<string, unknown>[], scenarios: Record<string, unknown>[]) =>
    fromConfigDocument({ version: 2, simulation: { endDate: '2030-01' }, guardrails, scenarios });
  const cushion = [{ name: 'Cushion', kind: 'cashFloor', amount: 0 }];
  const heading = () => [...host.querySelectorAll('h3')].find((h) => h.textContent?.trim() === 'Earliest month') ?? null;
  const moves = () => [...host.querySelectorAll<HTMLOptionElement>('.earliest select option')].map((o) => o.textContent);

  it('is offered on a scenario’s own tab, for the entries on its path, even with one scenario', () => {
    showScenarios(['only'], undefined, plan(cushion, [{ name: 'only', events: [{ name: 'Roof', amount: -1 }] }]));
    expect(heading()).not.toBeNull();
    expect(moves()).toEqual(['Roof: when it starts', 'Roof: when it ends']);
  });

  it('follows the scenario whose tab is open, and stays out of the comparison', () => {
    showScenarios(
      ['a', 'b'],
      undefined,
      plan(cushion, [
        { name: 'a', events: [{ name: 'Roof', amount: -1, startDate: '2027-01', endDate: '2027-01' }] },
        { name: 'parked', active: false },
        { name: 'b', loans: [{ name: 'Car', principal: 1, interestRate: 1, term: 2, startDate: '2027-01' }] },
      ]),
    );
    expect(moves()).toEqual(['Roof: when it happens']);
    act(() => tabs()[1]!.click());
    expect(moves()).toEqual(['Car: when it starts']);
    act(() => tabs()[2]!.click());
    expect(heading()).toBeNull();
  });

  it('is absent when the plan has no guardrails, or the path nothing to move', () => {
    showScenarios(['only'], undefined, plan([], [{ name: 'only', events: [{ name: 'Roof', amount: -1 }] }]));
    expect(heading()).toBeNull();
    showScenarios(['only'], undefined, plan(cushion, [{ name: 'only' }]));
    expect(heading()).toBeNull();
    showScenarios(['only']);
    expect(heading()).toBeNull();
  });
});

describe('reading in today’s dollars', () => {
  const nominal: ForecastResults = {
    version: 'test',
    scenarios: ['plan'],
    rows: ['2026-01', '2026-02'].map((date, i) => ({
      date,
      values: [{ liquid: 25000 + i, total: 30000 + i, notes: [] }],
    })),
    csv: 'the one csv',
    metrics: [
      {
        keyFigures: { lowestCash: 25000, lowestCashDate: '2026-01', endingCash: 25001, endingTotal: 30001 },
        guardrails: [
          { name: 'Cushion', kind: 'cashFloor', result: 'holds', tightestDate: '2026-02', margin: 1001 },
        ],
      },
    ],
    comparisons: [],
    warnings: [],
    configYaml: '',
  };
  const withToday: ForecastResults = {
    ...nominal,
    todaysDollars: {
      today: '2026-01',
      rows: ['2026-01', '2026-02'].map((date, i) => ({
        date,
        values: [{ liquid: 25000 - i * 77, total: 30000 - i * 88, notes: [] }],
      })),
      metrics: [
        {
          keyFigures: { lowestCash: 24923, lowestCashDate: '2026-02', endingCash: 24923, endingTotal: 29912 },
          guardrails: [
            { name: 'Cushion', kind: 'cashFloor', result: 'holds', tightestDate: '2026-02', margin: 998.5 },
          ],
        },
      ],
      comparisons: [],
    },
  };

  function Harness({ results, now, onDownloadCsv }: { results: ForecastResults; now: string; onDownloadCsv?: () => void }) {
    const [reading, setReading] = useState<Reading>('nominal');
    return (
      <ResultsView
        results={results}
        durationMs={1}
        optimizerRan={false}
        onDownloadCsv={onDownloadCsv ?? (() => {})}
        statusOf={(_: Adjustment) => 'missing'}
        onApply={() => {}}
        reading={reading}
        onReadingChange={setReading}
        now={now}
      />
    );
  }

  const radios = () => [...host.querySelectorAll<HTMLInputElement>('.results__reading input[type="radio"]')];
  const labels = () => [...host.querySelectorAll('.results__reading label')].map((l) => l.textContent?.trim());
  const tableText = () => host.querySelector('.results-table')?.textContent ?? '';
  const guardrailText = () => host.querySelector('.guardrails')?.textContent ?? host.textContent ?? '';

  function choose(index: number): void {
    act(() => {
      radios()[index]!.click();
    });
  }

  it('is not offered when the plan has no inflation rate', () => {
    act(() => render(<Harness results={nominal} now="2026-01" />, host));
    expect(host.querySelector('.results__reading')).toBeNull();
  });

  it('starts on nominal and names the start month when it is not the current one', () => {
    act(() => render(<Harness results={withToday} now="2026-11" />, host));
    expect(labels()).toEqual(['Nominal', 'Today’s dollars (January 2026)']);
    expect(radios().map((r) => r.checked)).toEqual([true, false]);
    expect(host.querySelector('.results__reading legend')?.textContent).toBe('Show amounts');
  });

  it('calls the start month today when it is the current one', () => {
    act(() => render(<Harness results={withToday} now="2026-01" />, host));
    expect(labels()).toEqual(['Nominal', 'Today’s dollars']);
  });

  it('shows the engine’s today’s-dollars figures when chosen, and nominal ones again after', () => {
    const downloads: string[] = [];
    act(() => render(<Harness results={withToday} now="2026-01" onDownloadCsv={() => downloads.push('csv')} />, host));
    expect(tableText()).toContain('$25,001.00');
    expect(guardrailText()).toContain('$1,001.00');
    choose(1);
    expect(radios().map((r) => r.checked)).toEqual([false, true]);
    expect(tableText()).toContain('$24,923.00');
    expect(tableText()).not.toContain('$25,001.00');
    expect(guardrailText()).toContain('$998.50');
    // One download, whatever the reading.
    act(() => {
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Download CSV')!.click();
    });
    expect(downloads).toEqual(['csv']);
    choose(0);
    expect(tableText()).toContain('$25,001.00');
  });

  it('keeps a month’s events open across readings, and closes them for a new run', () => {
    // February has an event, in both readings.
    const withNote = (rows: ForecastResults['rows']): ForecastResults['rows'] =>
      rows.map((row, i) =>
        i === 1 ? { ...row, values: row.values.map((v) => v && { ...v, notes: ['Bonus +500.00'] }) } : row,
      );
    const today = withToday.todaysDollars!;
    const run: ForecastResults = {
      ...withToday,
      rows: withNote(withToday.rows),
      todaysDollars: { ...today, rows: withNote(today.rows) },
    };
    const disclosure = () => host.querySelector<HTMLButtonElement>('button[aria-controls$="-2026-02-events"]')!;
    act(() => render(<Harness results={run} now="2026-01" />, host));
    act(() => disclosure().click());
    expect(disclosure().getAttribute('aria-expanded')).toBe('true');
    choose(1);
    expect(tableText()).toContain('$24,923.00');
    expect(disclosure().getAttribute('aria-expanded')).toBe('true');
    // The same plan run again is a new run: it starts closed.
    act(() => render(<Harness results={{ ...run }} now="2026-01" />, host));
    expect(disclosure().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('net worth in a scenario’s own view', () => {
  function showOwing(): void {
    const results: ForecastResults = {
      version: 'test',
      scenarios: ['mortgage', 'renting'],
      rows: ['2026-01', '2026-02'].map((date, row) => ({
        date,
        values: [
          { liquid: 100 + row, total: 1000 + row, liabilities: 5000 - row, netWorth: -4000 + 2 * row, notes: [] },
          { liquid: 200 + row, total: 2000 + row, liabilities: 0, netWorth: 2000 + row, notes: [] },
        ],
      })),
      csv: '',
      metrics: [{ optimizations: [] }, { optimizations: [] }],
      warnings: [],
      configYaml: '',
    };
    act(() => {
      render(
        <ResultsView
          results={results}
          durationMs={1}
          optimizerRan={false}
          onDownloadCsv={() => {}}
          statusOf={(_: Adjustment) => 'missing'}
          onApply={() => {}}
        />,
        host,
      );
    });
  }

  it('charts net worth, tabulates debt and says what net worth counts for a path that owes', () => {
    showOwing();
    expect(host.querySelectorAll('.chart__line--networth')).toHaveLength(1);
    expect([...host.querySelectorAll('.results-table thead th')].map((th) => th.textContent)).toContain('Debt');
    expect(host.querySelector('.results__networth')?.textContent).toMatch(/^Net worth is cash, investments and the assets you list/);
  });

  it('leaves them out for a path that owes nothing', () => {
    showOwing();
    act(() => tabs()[1]!.click());
    expect(host.querySelectorAll('.chart__line--networth')).toHaveLength(0);
    expect([...host.querySelectorAll('.results-table thead th')].map((th) => th.textContent)).not.toContain('Debt');
    expect(host.querySelector('.results__networth')).toBeNull();
  });
});
