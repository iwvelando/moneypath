import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuardrailModel } from '../config/types';
import {
  EngineError,
  type ForecastResults,
  type GuardrailResult,
  type Reading,
  type StartMonthOutcome,
  type WorstTimingAnswer,
  type WorstTimingRequest,
} from '../engine/types';
import { monthFromIndex } from '../config/month';
import { nextFrame, pickNow } from '../test/firstFrame';
import { RunGuardrails } from './Guardrails';
import { WorstTiming } from './WorstTiming';

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

const cushion = (margin: number, extra: Partial<GuardrailResult> = {}): GuardrailResult => ({
  name: 'Cushion',
  kind: 'cashFloor',
  result: margin < 0 ? 'breaks' : 'holds',
  ...(margin < 0 ? { firstBreachDate: '2026-03' } : {}),
  tightestDate: '2026-04',
  margin,
  ...extra,
});

const outcome = (startDate: string, breachMonths: number, result: GuardrailResult): StartMonthOutcome => ({
  startDate,
  breachMonths,
  ...result,
});

function shock(name: string, unreached?: number[]) {
  const flat = { difference: [0] };
  const keyFigures = { lowestCash: 1, lowestCashDate: '2026-01', endingCash: 1, endingTotal: 1 };
  return { name, keyFigures, guardrails: [], cash: flat, total: flat, netWorth: flat, ...(unreached ? { unreached } : {}) };
}

function resultsOf(count = 4, over: Partial<ForecastResults['metrics'][number]> = {}): ForecastResults {
  return {
    version: 'test',
    scenarios: ['as planned'],
    rows: Array.from({ length: count }, (_, i) => ({ date: monthFromIndex(2026 * 12 + i), values: [{ liquid: 1, total: 2 }] })),
    csv: '',
    metrics: [
      {
        guardrails: [cushion(5000), { name: 'Later', kind: 'cashFloor', result: 'doesNotApply' }],
        shocks: [shock('Nothing here', [0]), shock('Pay stops'), shock('Recession', [1])],
        ...over,
      },
    ],
    configYaml: '',
  };
}

const answer: WorstTimingAnswer = {
  scenario: 0,
  shock: 'Pay stops',
  guardrail: 'Cushion',
  from: '2026-01',
  to: '2026-04',
  configured: '2026-02',
  months: [
    outcome('2026-01', 0, cushion(1000)),
    outcome('2026-02', 2, cushion(-500)),
    outcome('2026-03', 1, cushion(-2000)),
    outcome('2026-04', 0, cushion(3000)),
  ],
  breaks: [{ from: '2026-02', to: '2026-03' }],
  worst: '2026-03',
  worstMonths: [{ from: '2026-03', to: '2026-03' }],
  mildest: '2026-04',
};

interface Setup {
  run?: (request: WorstTimingRequest) => Promise<WorstTimingAnswer>;
  results?: ForecastResults;
  reading?: Reading;
  today?: WorstTimingAnswer | null;
  guardrails?: GuardrailModel[];
  optimizerRan?: boolean;
}

function show({ run = () => Promise.resolve(answer), results = resultsOf(), reading = 'nominal', today = null, guardrails = [], optimizerRan = false }: Setup = {}): void {
  act(() => {
    render(
      <RunGuardrails.Provider value={guardrails}>
        <WorstTiming
          results={results}
          reading={reading}
          scenario={0}
          effectCounts={[1, 1, 2]}
          optimizerRan={optimizerRan}
          run={(request) => run(request).then((nominal) => ({ nominal, today }))}
        />
      </RunGuardrails.Provider>,
      host,
    );
  });
}

function field(label: string): HTMLInputElement | HTMLSelectElement {
  const found = [...host.querySelectorAll('label')].find((l) => l.textContent?.trim() === label);
  const el = found && host.querySelector<HTMLInputElement | HTMLSelectElement>(`#${CSS.escape(found.getAttribute('for') ?? '')}`);
  if (!el) throw new Error(`no field ${label}`);
  return el;
}

function setValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

async function ask(): Promise<void> {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Find the worst month');
  if (!button) throw new Error('no button');
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
}

const textOf = (selector: string) => (host.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const options = (label: string) => [...field(label).querySelectorAll('option')].map((o) => o.textContent);
const status = () => textOf('.worst-timing__ask [role="status"]');
const rows = () => [...host.querySelectorAll('.worst-timing__rows > div')].map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim());

describe('the worst start month of a shock', () => {
  it('asks over the whole plan, with the shocks that reach the scenario and the guardrails that apply', async () => {
    const run = vi.fn(() => Promise.resolve(answer));
    show({ run });
    expect(options('Shock')).toEqual(['Pay stops', 'Recession']);
    expect(options('Guardrail')).toEqual(['Cushion']);
    expect(status()).toBe('Runs “as planned” once for each of 4 start months. Your plan stays as it is.');
    await ask();
    expect(run).toHaveBeenCalledWith({ scenario: 'as planned', shock: 'Pay stops', guardrail: 'Cushion', from: '2026-01', to: '2026-04' });
  });

  it('starts a plan longer than 600 months with its first 600', () => {
    show({ results: resultsOf(780) });
    expect(field('From').value).toBe('2026-01');
    expect(field('To').value).toBe('2075-12');
    expect(status()).toContain('each of 600 start months');
  });

  it('names the worst month and compares it with the mildest, the plan’s own and no shock', async () => {
    show();
    await ask();
    expect(textOf('.worst-timing__headline')).toBe('Worst start month: 2026-03.');
    expect(rows()).toEqual([
      'Worst: 2026-03 Breaks in 2026-03 Tightest 2026-04, $2,000.00 short In breach for 1 month',
      'Least harmful: 2026-04 Holds Tightest 2026-04, $3,000.00 to spare',
      'In your plan: 2026-02 Breaks in 2026-03 Tightest 2026-04, $500.00 short In breach for 2 months',
      'Without the shock Holds Tightest 2026-04, $5,000.00 to spare',
    ]);
    expect(textOf('.worst-timing__breaks')).toBe('Cushion breaks when Pay stops starts in 2026-02 to 2026-03, 2 of the 4 start months tried.');
  });

  it('leaves out the plan’s own month when the range does not reach it', async () => {
    show({ run: () => Promise.resolve({ ...answer, configured: '2025-06' }) });
    await ask();
    expect(rows().some((row) => row.startsWith('In your plan'))).toBe(false);
  });

  it('says which other start months are as bad', async () => {
    show({ run: () => Promise.resolve({ ...answer, worst: '2026-02', worstMonths: [{ from: '2026-02', to: '2026-03' }] }) });
    await ask();
    expect(textOf('.worst-timing__headline')).toBe('Worst start month: 2026-02. Every start month in 2026-02 to 2026-03 is as bad.');
  });

  it('says so when the start month makes no difference, and draws no chart', async () => {
    const same = ['2026-01', '2026-02', '2026-03', '2026-04'].map((m) => outcome(m, 0, cushion(1000)));
    show({ run: () => Promise.resolve({ ...answer, months: same, breaks: [], worst: '2026-01', worstMonths: [{ from: '2026-01', to: '2026-04' }], mildest: '2026-01' }) });
    await ask();
    expect(textOf('.worst-timing__headline')).toBe('The start month makes no difference to Cushion from 2026-01 to 2026-04.');
    expect(rows()).toEqual([
      'In any of them Holds Tightest 2026-04, $1,000.00 to spare',
      'Without the shock Holds Tightest 2026-04, $5,000.00 to spare',
    ]);
    expect(host.querySelector('svg.chart__svg')).toBeNull();
  });

  it('does not give one start month’s dates to all of them when they tie', async () => {
    const months = ['2026-01', '2026-02', '2026-03', '2026-04'].map((m, i) => outcome(m, 0, cushion(1000, { tightestDate: `2026-0${i + 3}` })));
    show({ run: () => Promise.resolve({ ...answer, months, breaks: [], worst: '2026-01', worstMonths: [{ from: '2026-01', to: '2026-04' }], mildest: '2026-01' }) });
    await ask();
    expect(textOf('.worst-timing__headline')).toBe('The start month makes no difference to Cushion from 2026-01 to 2026-04.');
    expect(rows()).toEqual([
      'If it starts in 2026-01 Holds Tightest 2026-03, $1,000.00 to spare',
      'Without the shock Holds Tightest 2026-04, $5,000.00 to spare',
    ]);
  });

  it('answers for a range of one month without calling it a tie', async () => {
    show({ run: () => Promise.resolve({ ...answer, from: '2026-03', to: '2026-03', months: [answer.months[2]!], breaks: [{ from: '2026-03', to: '2026-03' }], mildest: '2026-03' }) });
    await ask();
    expect(textOf('.worst-timing__headline')).toBe('Only one start month was tried: 2026-03.');
    expect(rows()[0]).toMatch(/^2026-03 Breaks/);
    expect(host.querySelector('svg.chart__svg')).toBeNull();
  });

  it('says when it breaks in every start month, or in none', async () => {
    show({ run: () => Promise.resolve({ ...answer, breaks: [{ from: '2026-01', to: '2026-04' }] }) });
    await ask();
    expect(textOf('.worst-timing__breaks')).toBe('Cushion breaks whichever of the 4 start months Pay stops takes.');
    show({ run: () => Promise.resolve({ ...answer, breaks: [] }) });
    await ask();
    expect(textOf('.worst-timing__breaks')).toBe('Cushion holds whichever of the 4 start months Pay stops takes.');
  });

  it('charts the margin by start month, tinting those that break and reading each out', async () => {
    show();
    await ask();
    expect(textOf('.chart__legend')).toContain('Margin');
    expect(host.querySelectorAll('.chart__danger')).toHaveLength(1);
    const svg = host.querySelector('svg.chart__svg')!;
    act(() => { svg.dispatchEvent(new FocusEvent('focus')); });
    act(() => { svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(textOf('.worst-timing [aria-live="polite"]')).toBe('Starts 2026-02: breaks, margin -$500.00');
  });

  it('charts months in breach for a guardrail whose every breach has nothing left', async () => {
    const lasts = (left: number): GuardrailResult => ({ name: 'Cushion', kind: 'lasts', result: left > 0 ? 'holds' : 'breaks', tightestDate: '2026-04', margin: left });
    show({
      guardrails: [{ name: 'Cushion', kind: 'lasts', amount: null } as unknown as GuardrailModel],
      run: () => Promise.resolve({ ...answer, months: [outcome('2026-01', 3, lasts(0)), outcome('2026-02', 2, lasts(0)), outcome('2026-03', 1, lasts(0)), outcome('2026-04', 0, lasts(5))] }),
    });
    await ask();
    expect(textOf('.chart__legend')).toContain('Months in breach');
    const ticks = [...host.querySelectorAll('.chart__grid text')].map((t) => t.textContent);
    expect(ticks).toEqual(['0', '1', '2', '3']);
  });

  it('charts months in breach for a debt-free that breaks, and months to spare for one that never does', async () => {
    const debt = (spare: number): GuardrailResult => ({ name: 'Cushion', kind: 'debtFree', result: spare < 0 ? 'breaks' : 'holds', tightestDate: '2026-04', marginMonths: spare });
    const months = (spares: number[]) => spares.map((s, i) => outcome(`2026-0${i + 1}`, Math.max(0, -s), debt(s)));
    show({ run: () => Promise.resolve({ ...answer, months: months([-2, -1, 0, 3]) }) });
    await ask();
    expect(textOf('.chart__legend')).toContain('Months in breach');
    show({ run: () => Promise.resolve({ ...answer, months: months([2, 1, 0, 3]), breaks: [] }) });
    await ask();
    expect(textOf('.chart__legend')).toContain('Months to spare');
  });

  it('reads the answer in the reading shown', async () => {
    const today = { ...answer, worst: '2026-02', worstMonths: [{ from: '2026-02', to: '2026-02' }] };
    const results = resultsOf();
    show({ today, results });
    await ask();
    expect(textOf('.worst-timing__headline')).toContain('2026-03');
    show({ today, results, reading: 'today' });
    expect(textOf('.worst-timing__headline')).toContain('2026-02');
  });

  it('clears the answer when the question changes', async () => {
    show();
    await ask();
    setValue(field('To'), '2026-03');
    expect(host.querySelector('.worst-timing__answer')).toBeNull();
    expect(status()).toContain('each of 3 start months');
  });

  it('keeps a pick made before the next frame, on appearing and after a new run', async () => {
    const panel = (results: ForecastResults) => (
      <WorstTiming results={results} scenario={0} effectCounts={[1, 1, 2]} optimizerRan={false} run={() => new Promise(() => undefined)} />
    );
    render(panel(resultsOf()), host);
    pickNow(field('Shock'), 'Recession');
    await nextFrame();
    expect(field('Shock').value).toBe('Recession');
    render(panel(resultsOf(6)), host);
    pickNow(field('Shock'), 'Recession');
    await nextFrame();
    expect(field('Shock').value).toBe('Recession');
    // The new run itself still starts the panel afresh.
    expect(field('To').value).toBe('2026-06');
  });

  it('starts afresh for a new run', async () => {
    show();
    setValue(field('Shock'), 'Recession');
    setValue(field('To'), '2026-02');
    await ask();
    show({ results: resultsOf(6) });
    expect(field('Shock').value).toBe('Pay stops');
    expect(field('To').value).toBe('2026-06');
    expect(host.querySelector('.worst-timing__answer')).toBeNull();
  });

  it('puts a refusal beside the button, in the engine’s words', async () => {
    show({ run: () => Promise.reject(new EngineError('The range starts in 2027-02, after it ends in 2027-01.')) });
    setValue(field('From'), '2027-02');
    expect(status()).toBe('Runs “as planned” once for each start month in the range. Your plan stays as it is.');
    await ask();
    expect(textOf('.worst-timing__ask [role="alert"]')).toBe('The range starts in 2027-02, after it ends in 2027-01.');
    expect(status()).toContain('Runs “as planned” once');
  });

  it('says when the optimizer’s values are in use', () => {
    const adjusted = [{ original: 1, value: 2 }] as unknown as ForecastResults['metrics'][number]['optimizations'];
    show({ optimizerRan: true, results: resultsOf(4, { optimizations: adjusted }) });
    expect(host.textContent).toContain('This uses the adjusted values from this forecast.');
  });

  it('is left out without shocks or guardrails, and says when none reaches the scenario', () => {
    show({ results: resultsOf(4, { shocks: [] }) });
    expect(host.textContent).toBe('');
    show({ results: resultsOf(4, { guardrails: [] }) });
    expect(host.textContent).toBe('');
    show({ results: resultsOf(4, { shocks: [shock('Nothing here', [0])] }) });
    expect(host.textContent).toContain('No shock names anything this scenario has.');
    show({ results: resultsOf(4, { guardrails: [{ name: 'Later', kind: 'cashFloor', result: 'doesNotApply' }] }) });
    expect(host.textContent).toContain('No guardrail applies to this scenario.');
  });
});
