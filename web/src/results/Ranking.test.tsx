import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EngineError,
  type BreakingPointAnswer,
  type BreakingPointRequest,
  type ForecastResults,
  type GuardrailResult,
} from '../engine/types';
import { nextFrame, pickNow } from '../test/firstFrame';
import { Ranking } from './Ranking';

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

function resultsWith(guardrails: GuardrailResult[], adjusted = false): ForecastResults {
  return {
    version: 'test',
    scenarios: ['as planned'],
    rows: [{ date: '2026-01', values: [{ liquid: 1, total: 2, notes: [] }] }],
    csv: '',
    metrics: [{
      guardrails,
      optimizations: adjusted
        ? [{ targetName: 'Rent', field: 'amount', original: -2100, value: -2000, originalDisplay: '-$2,100.00', valueDisplay: '-$2,000.00', iterations: 3, converged: true }]
        : null,
      breakingPointTargets: [
        { id: 'event-1', name: 'Pay', kind: 'eventAmount', value: 5000, ranking: { limit: 0, increment: 50 } },
        { id: 'event-2', name: 'Rent', kind: 'eventAmount', value: -2000, ranking: { limit: -4000, increment: 20 } },
        { id: 'event-3', name: 'Placeholder', kind: 'eventAmount', value: 0, notRanked: 'Its amount is 0, so there is no percent to measure.' },
        { id: 'investment-1', name: 'Fund', kind: 'investmentReturn', value: 7, ranking: { limit: -10, increment: 0.1 } },
        { id: 'cash', name: 'Cash interest rate', kind: 'cashRate', value: 2, ranking: { limit: 0, increment: 0.1 } },
      ],
    }],
    comparisons: [],
    warnings: [],
    configYaml: '',
  };
}

const holding: GuardrailResult[] = [
  { name: 'Cushion', kind: 'cashFloor', result: 'holds', tightestDate: '2026-01', margin: 10 },
  { name: 'Later', kind: 'cashFloor', result: 'doesNotApply' },
];

function answerFor(request: BreakingPointRequest): BreakingPointAnswer {
  const base = {
    scenario: 0, target: request.target, guardrail: request.guardrail, direction: request.direction,
    limit: request.limit, increment: request.increment,
  };
  switch (request.target) {
    case 'event-1':
      return { ...base, configured: 5000, outcome: 'firstFailure', value: 4250, distance: 750, percent: 15, firstBreachDate: '2027-03' };
    case 'event-2':
      return { ...base, configured: -2000, outcome: 'firstFailure', value: -2600, distance: 600, percent: 30, firstBreachDate: '2027-05' };
    case 'investment-1':
      return { ...base, configured: 7, outcome: 'firstFailure', value: 3.2, distance: 3.8, firstBreachDate: '2031-01' };
    default:
      return { ...base, configured: 2, outcome: 'holdsThroughLimit' };
  }
}

/** A run whose answers the test releases one at a time. */
function stepper() {
  const asked: BreakingPointRequest[] = [];
  const pending: (() => void)[] = [];
  const run = vi.fn((request: BreakingPointRequest) => {
    asked.push(request);
    return new Promise<BreakingPointAnswer>((resolve) => pending.push(() => resolve(answerFor(request))));
  });
  const release = async () => {
    await act(async () => { pending.shift()?.(); });
    await act(async () => { await Promise.resolve(); });
  };
  return { asked, run, release };
}

const text = () => host.textContent ?? '';
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
const status = () => host.querySelector('.ranking__ask [role="status"]')?.textContent;
const rows = (list: string) =>
  [...host.querySelectorAll(`[aria-label="${list}"] li`)].map((li) => li.querySelector('strong')?.textContent);

const planAsRun = { name: 'as run' };
// One results object, so a rerender clears the ranking only through the change under test.
const asRun = resultsWith(holding);

async function show(props: Partial<Parameters<typeof Ranking>[0]> & { run: Parameters<typeof Ranking>[0]['run'] }) {
  await act(async () => {
    render(<Ranking results={asRun} scenario={0} optimizerRan={false} plan={planAsRun} {...props} />, host);
  });
}

async function click(name: string) {
  await act(async () => { button(name)!.click(); });
}

describe('Ranking', () => {
  it('keeps a guardrail picked before the next frame, on appearing and after a new run', async () => {
    const two = (): ForecastResults =>
      resultsWith([holding[0]!, { name: 'Reserve', kind: 'cashFloor', result: 'holds', tightestDate: '2026-01', margin: 5 }]);
    const panel = (results: ForecastResults) => (
      <Ranking results={results} scenario={0} optimizerRan={false} plan={planAsRun} run={stepper().run} />
    );
    const picker = () => host.querySelector('select')!;
    render(panel(two()), host);
    pickNow(picker(), 'Reserve');
    await nextFrame();
    expect(picker().value).toBe('Reserve');
    render(panel(two()), host);
    pickNow(picker(), 'Reserve');
    await nextFrame();
    expect(picker().value).toBe('Reserve');
  });

  it('searches each assumption in turn, reporting progress, and ranks each kind on its own', async () => {
    const { asked, run, release } = stepper();
    await show({ run });
    expect([...host.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Cushion']);
    expect(rows('Event amounts')).toEqual([]);

    await click('Rank assumptions');
    expect(status()).toBe('0 of 4 assumptions searched');
    expect(button('Rank assumptions')!.disabled).toBe(true);
    expect(asked[0]).toEqual({
      scenario: 'as planned', target: 'event-1', guardrail: 'Cushion',
      direction: 'decrease', limit: 0, increment: 50, maxSteps: 5000,
    });
    // The unranked appear from the start, with their reason.
    expect(rows('Event amounts')).toEqual(['Placeholder']);
    expect(text()).toContain('Not ranked. Its amount is 0, so there is no percent to measure.');

    await release();
    expect(status()).toBe('1 of 4 assumptions searched');
    expect(rows('Event amounts')).toEqual(['Pay', 'Placeholder']);
    await release();
    await release();
    await release();
    expect(asked.map((request) => request.target)).toEqual(['event-1', 'event-2', 'investment-1', 'cash']);
    expect(status()).toBe('All 4 assumptions searched.');
    expect(button('Stop')).toBeUndefined();

    // 15% of the income ranks ahead of 30% of the expense, though it is more dollars.
    expect(rows('Event amounts')).toEqual(['Pay', 'Rent', 'Placeholder']);
    expect(rows('Rates')).toEqual(['Fund (annual return)', 'Cash interest rate']);
    // Only a first failure carries a rank number.
    expect(host.querySelectorAll('[aria-label="Event amounts"] li.is-unnumbered')).toHaveLength(1);
    expect(host.querySelectorAll('[aria-label="Rates"] li.is-unnumbered')).toHaveLength(1);
    expect(text()).toContain('Breaks at $4,250.00, 15% from the planned $5,000.00. Cushion first breaks in 2027-03.');
    expect(text()).toContain('Breaks at -$2,600.00, 30% from the planned -$2,000.00.');
    expect(text()).toContain('Breaks at 3.2%, 3.8 points below the planned 7%. Cushion first breaks in 2031-01.');
    expect(text()).toContain('Holds through 0%, from the planned 2%.');
  });

  it('stops between assumptions, keeping what finished and saying the ranking is incomplete', async () => {
    const { asked, run, release } = stepper();
    await show({ run });
    await click('Rank assumptions');
    await release();
    await click('Stop');
    expect(status()).toBe('Stopped after 1 of 4 assumptions. The ranking is incomplete.');
    await release();
    expect(asked).toHaveLength(2);
    expect(rows('Event amounts')).toEqual(['Pay', 'Placeholder']);
    expect(button('Rank assumptions')!.disabled).toBe(false);
  });

  it('reports a guardrail that already breaks once, with no lists', async () => {
    const run = vi.fn();
    await show({
      run,
      results: resultsWith([{ name: 'Cushion', kind: 'cashFloor', result: 'breaks', firstBreachDate: '2026-04', tightestDate: '2026-05', margin: -3 }]),
    });
    await click('Rank assumptions');
    expect(run).not.toHaveBeenCalled();
    expect(text()).toContain('Cushion already breaks in 2026-04 at the forecast values, so no assumption is ranked.');
    expect(host.querySelector('[aria-label="Event amounts"]')).toBeNull();
  });

  it('clears the ranking when the plan is edited, and stops searching', async () => {
    const { asked, run, release } = stepper();
    await show({ run });
    await click('Rank assumptions');
    await release();
    await show({ run, plan: { name: 'edited' } });
    expect(rows('Event amounts')).toEqual([]);
    expect(status()).not.toContain('of 4');
    await release();
    expect(asked).toHaveLength(2);
    expect(rows('Event amounts')).toEqual([]);
  });

  it('clears a ranking of outdated results when the plan is edited again', async () => {
    const run = vi.fn(async (request: BreakingPointRequest) => answerFor(request));
    const edited = { name: 'edited' };
    await show({ run, plan: edited });
    await click('Rank assumptions');
    await act(async () => { await Promise.resolve(); });
    expect(status()).toBe('All 4 assumptions searched.');
    expect(rows('Event amounts')).toEqual(['Pay', 'Rent', 'Placeholder']);

    await show({ run, plan: edited });
    expect(rows('Event amounts')).toEqual(['Pay', 'Rent', 'Placeholder']);
    await show({ run, plan: { name: 'edited again' } });
    expect(rows('Event amounts')).toEqual([]);
    expect(status()).toBe('Searches every assumption downward, one at a time.');
  });

  it('shows a failed search beside the button and keeps the finished answers', async () => {
    let calls = 0;
    const run = vi.fn(async (request: BreakingPointRequest) => {
      calls += 1;
      if (calls === 2) throw new EngineError('The engine is not available.');
      return answerFor(request);
    });
    await show({ run });
    await click('Rank assumptions');
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector('.ranking__ask [role="alert"]')?.textContent).toBe('The engine is not available.');
    expect(status()).toBe('Stopped after 1 of 4 assumptions. The ranking is incomplete.');
    expect(rows('Event amounts')).toEqual(['Pay', 'Placeholder']);
  });

  it('says it starts from the optimizer’s adjusted values', async () => {
    await show({ run: vi.fn(), optimizerRan: true, results: resultsWith(holding, true) });
    expect(text()).toContain('The ranking starts from the adjusted values from this forecast.');
  });
});
