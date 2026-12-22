import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BreakingPointAnswer,
  BreakingPointRequest,
  ForecastResults,
  ShockSizeTarget,
} from '../engine/types';
import { nextFrame, pickNow } from '../test/firstFrame';
import { BreakingPoint } from './BreakingPoint';

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

const sizes: ShockSizeTarget[] = [
  { id: 'shock-1-effect-1-percent', shock: 'Pay stops', effect: 0, kind: 'events', size: 'percent', value: -100, start: 0, measuresDistance: true },
  { id: 'shock-1-effect-1-months', shock: 'Pay stops', effect: 0, kind: 'events', size: 'months', value: 9, start: 0, measuresDistance: true },
  { id: 'shock-2-effect-1-drop', shock: 'Crash', effect: 0, kind: 'marketFall', size: 'drop', value: 35, start: 0, measuresDistance: true },
  { id: 'shock-2-effect-2-drop', shock: 'Crash', effect: 1, kind: 'marketFall', size: 'drop', value: 20, start: 0, measuresDistance: true },
  { id: 'shock-3-effect-1-annualReturnRate', shock: 'Low returns', effect: 0, kind: 'returns', size: 'annualReturnRate', value: -20, start: 7, measuresDistance: false },
  { id: 'shock-4-effect-1-annualReturnRate', shock: 'Steady slump', effect: 0, kind: 'returns', size: 'annualReturnRate', value: -2, start: 6, measuresDistance: true },
  { id: 'shock-5-effect-1-inflationRate', shock: 'Price surge', effect: 0, kind: 'inflation', size: 'inflationRate', value: 8, start: 2, measuresDistance: true },
];

function resultsWith(shockSizeTargets?: ShockSizeTarget[]): ForecastResults {
  return {
    version: 'test',
    scenarios: ['As planned'],
    rows: [{ date: '2026-01', values: [{ liquid: 1, total: 2, notes: [] }] }],
    csv: '',
    metrics: [{
      guardrails: [
        { name: 'Cushion', kind: 'cashFloor', result: 'holds', tightestDate: '2026-01', margin: 10 },
        { name: 'Index floor', kind: 'lasts', result: 'holds', tightestDate: '2026-01', margin: 10 },
      ],
      breakingPointTargets: [
        { id: 'event-1', name: 'Pay', kind: 'eventAmount', value: 600, ranking: { limit: 0, increment: 6 } },
        { id: 'cash', name: 'Cash interest rate', kind: 'cashRate', value: 0, notRanked: 'The cash interest rate is already 0%, the lowest it can go.' },
      ],
      shockSizeTargets,
    }],
    comparisons: [],
    warnings: [],
    configYaml: '',
  };
}

function answering(answer: Partial<BreakingPointAnswer>) {
  const asked: BreakingPointRequest[] = [];
  const run = vi.fn(async (request: BreakingPointRequest) => {
    asked.push(request);
    return {
      scenario: 0, target: request.target, guardrail: request.guardrail, direction: request.direction,
      limit: request.limit, increment: request.increment, ...answer,
    } as BreakingPointAnswer;
  });
  return { asked, run };
}

const panelText = () => host.textContent ?? '';
const field = (name: string) => {
  const label = [...host.querySelectorAll('label')].find((l) => l.textContent === name)!;
  return host.querySelector<HTMLInputElement & HTMLSelectElement>(`#${CSS.escape(label.htmlFor)}`)!;
};
const hintOf = (name: string) => {
  const box = field(name);
  return box.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent).join(' ');
};
const optionTexts = (name: string) => [...field(name).options].map((o) => o.textContent);

async function show(results: ForecastResults, run: (request: BreakingPointRequest) => Promise<BreakingPointAnswer>) {
  await act(async () => {
    render(<BreakingPoint results={results} scenario={0} optimizerRan={false} run={run} />, host);
  });
}

async function choose(name: string, label: string) {
  const box = field(name);
  await act(async () => {
    box.value = [...box.options].find((o) => o.textContent === label)!.value;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function type(name: string, value: string) {
  const box = field(name);
  await act(async () => {
    box.value = value;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function ask() {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Find the breaking point')!;
  await act(async () => { button.click(); });
  await act(async () => { await Promise.resolve(); });
}

describe('BreakingPoint before the next frame', () => {
  it('keeps a pick made on appearing and after a new run', async () => {
    const panel = (results: ForecastResults) => (
      <BreakingPoint results={results} scenario={0} optimizerRan={false} run={answering({}).run} />
    );
    render(panel(resultsWith()), host);
    pickNow(field('Guardrail'), 'Index floor');
    await nextFrame();
    expect(field('Guardrail').value).toBe('Index floor');
    render(panel(resultsWith()), host);
    pickNow(field('Assumption'), 'cash');
    await nextFrame();
    expect(field('Assumption').value).toBe('cash');
    // The new run itself still starts the panel afresh.
    expect(field('Guardrail').value).toBe('Cushion');
  });
});

describe('BreakingPoint with shock sizes', () => {
  it('lists the shock sizes apart from the assumptions, naming each effect', async () => {
    await show(resultsWith(sizes), answering({}).run);
    const groups = [...field('Assumption').querySelectorAll('optgroup')].map((g) => g.label);
    expect(groups).toEqual(['Assumptions', 'Shock sizes']);
    expect(optionTexts('Assumption')).toEqual([
      'Pay (amount)',
      'Cash interest rate',
      'Pay stops: events change (percent)',
      'Pay stops: events change (months)',
      'Crash: market fall 1 (drop)',
      'Crash: market fall 2 (drop)',
      'Low returns: returns change (rate)',
      'Steady slump: returns change (rate)',
      'Price surge: inflation change (rate)',
    ]);
  });

  it('offers no shock sizes when the scenario has none', async () => {
    await show(resultsWith(undefined), answering({}).run);
    expect(field('Assumption').querySelectorAll('optgroup')).toHaveLength(0);
    expect(optionTexts('Assumption')).toEqual(['Pay (amount)', 'Cash interest rate']);
  });

  it('searches a fall upward from none and reports its distance with the size as written', async () => {
    const { asked, run } = answering({ configured: 35, start: 0, outcome: 'firstFailure', value: 23, distance: 23, firstBreachDate: '2026-06' });
    await show(resultsWith(sizes), run);
    await choose('Assumption', 'Crash: market fall 1 (drop)');
    expect(hintOf('Assumption')).toBe('Starts at 0%, no fall. This shock uses a 35% fall.');
    expect(optionTexts('Direction')).toEqual(['Increase']);
    expect(hintOf('Limit')).toBe('Percent');
    expect(hintOf('Increment')).toBe('Percent');
    expect(field('Limit').inputMode).toBe('decimal');
    await choose('Guardrail', 'Index floor');
    await type('Limit', '35');
    await type('Increment', '1');
    await ask();
    expect(asked).toEqual([{
      scenario: 'As planned', target: 'shock-2-effect-1-drop', guardrail: 'Index floor',
      direction: 'increase', limit: 35, increment: 1, maxSteps: 500,
    }]);
    expect(panelText()).toContain('First tested failure at 23%');
    expect(panelText()).toContain('23% from no fall. Index floor breaks in 2026-06.');
  });

  it('counts months in months', async () => {
    const { run } = answering({ configured: 9, start: 0, outcome: 'firstFailure', value: 5, distance: 5, firstBreachDate: '2026-07' });
    await show(resultsWith(sizes), run);
    await choose('Assumption', 'Pay stops: events change (months)');
    expect(hintOf('Assumption')).toBe('Starts at 0 months. This shock lasts 9 months.');
    expect(optionTexts('Direction')).toEqual(['Increase']);
    expect(hintOf('Limit')).toBe('Months');
    expect(hintOf('Increment')).toBe('Months');
    expect(field('Limit').inputMode).toBe('numeric');
    await type('Limit', '9');
    await type('Increment', '1');
    await ask();
    expect(panelText()).toContain('First tested failure at 5 months');
    expect(panelText()).toContain('5 months from none. Cushion breaks in 2026-07.');
  });

  it('moves a percent either way, toward the size as written by default', async () => {
    const { asked, run } = answering({ configured: -100, start: 0, outcome: 'holdsThroughLimit' });
    await show(resultsWith(sizes), run);
    await choose('Assumption', 'Pay stops: events change (percent)');
    expect(hintOf('Assumption')).toBe('Starts at 0%, no change. This shock uses -100%.');
    expect(optionTexts('Direction')).toEqual(['Decrease', 'Increase']);
    expect(field('Direction').value).toBe('decrease');
    expect(field('Limit').inputMode).toBe('text');
    await type('Limit', '-40');
    await type('Increment', '10');
    await ask();
    expect(asked[0]!.direction).toBe('decrease');
    expect(panelText()).toContain('Cushion held at every tested value through -40%.');
  });

  it('measures an inflation rate from the plan’s rate', async () => {
    const { run } = answering({ configured: 8, start: 2, outcome: 'firstFailure', value: 11, distance: 9, firstBreachDate: '2027-01' });
    await show(resultsWith(sizes), run);
    await choose('Assumption', 'Price surge: inflation change (rate)');
    expect(hintOf('Assumption')).toBe('Starts at 2%, the plan’s inflation rate. This shock uses 8%.');
    expect(field('Direction').value).toBe('increase');
    expect(hintOf('Increment')).toBe('Percentage points');
    await type('Limit', '20');
    await type('Increment', '1.5');
    await ask();
    expect(panelText()).toContain('First tested failure at 11%');
    expect(panelText()).toContain('9 percentage points from the plan’s 2%. Cushion breaks in 2027-01.');
  });

  it('searches returns down from the shared own rate, with a distance', async () => {
    const { run } = answering({ configured: -2, start: 6, outcome: 'firstFailure', value: -2, distance: 8, firstBreachDate: '2026-01' });
    await show(resultsWith(sizes), run);
    await choose('Assumption', 'Steady slump: returns change (rate)');
    expect(hintOf('Assumption')).toBe('Starts at 6%, the own rate of the investments it reaches. This shock uses -2%.');
    expect(optionTexts('Direction')).toEqual(['Decrease']);
    await type('Limit', '-4');
    await type('Increment', '2');
    await ask();
    expect(panelText()).toContain('8 percentage points from the own rate of 6%. Cushion breaks in 2026-01.');
  });

  it('gives only the breaking rate when the reached investments have different own rates', async () => {
    const { run } = answering({ configured: -20, start: 7, outcome: 'firstFailure', value: -1, firstBreachDate: '2026-01' });
    await show(resultsWith(sizes), run);
    await choose('Assumption', 'Low returns: returns change (rate)');
    expect(hintOf('Assumption')).toBe(
      'Starts at 7%, the highest own rate among the investments it reaches. Their own rates differ, so no distance is given. This shock uses -20%.',
    );
    await type('Limit', '-5');
    await type('Increment', '1');
    await ask();
    expect(panelText()).toContain('First tested failure at -1%');
    expect(panelText()).toContain('Cushion breaks in 2026-01.');
    expect(panelText()).not.toContain('from the');
  });

  it('says when the guardrail breaks at the starting value', async () => {
    const { run } = answering({ configured: 2, start: 0, outcome: 'alreadyBreaks', firstBreachDate: '2026-04' });
    await show(resultsWith(sizes), run);
    await choose('Assumption', 'Pay stops: events change (months)');
    await type('Limit', '6');
    await type('Increment', '1');
    await ask();
    expect(panelText()).toContain('Cushion already breaks in 2026-04 at the starting value of 0 months.');
  });

  it('returns to an assumption with its own units', async () => {
    await show(resultsWith(sizes), answering({}).run);
    await choose('Assumption', 'Pay stops: events change (months)');
    await choose('Assumption', 'Pay (amount)');
    expect(hintOf('Assumption')).toBe('Forecast value: $600.00');
    expect(optionTexts('Direction')).toEqual(['Decrease', 'Increase']);
    expect(hintOf('Limit')).toBe('Dollars');
  });
});
