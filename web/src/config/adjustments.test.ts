import { describe, expect, it } from 'vitest';
import { adjustmentStatus, adjustmentsOf, applyAdjustment, applyAdjustments } from './adjustments';
import type { ConfigModel, EventModel, OptimizeField, ScenarioModel } from './types';
import type { ForecastResults, OptimizationSummary } from '../engine/types';

function event(id: string, extra: Partial<EventModel> = {}): EventModel {
  return {
    id,
    name: id,
    amount: null,
    growth: { mode: 'fixed', rate: null },
    percentage: null,
    frequency: null,
    startDate: '',
    endDate: '',
    optimize: null,
    ...extra,
  };
}

function optimizedEvent(id: string, field: OptimizeField, extra: Partial<EventModel> = {}): EventModel {
  return event(id, {
    optimize: {
      field,
      min: -500,
      max: 0,
      minDate: '',
      maxDate: '',
      tolerance: null,
      maxIterations: null,
      guardrail: '',
    },
    ...extra,
  });
}

function scenario(name: string, events: EventModel[], active = true): ScenarioModel {
  return { id: `sc-${name}`, name, active, select: {}, events, loans: [], investments: [], assets: [] };
}

function config(scenarios: ScenarioModel[]): ConfigModel {
  return {
    simulation: { startDate: '2025-01', endDate: '2026-12', startingCash: 5000, cashInterestRate: null, inflationRate: null, emergencyFundMonths: 3 },
    guardrails: [],
    shocks: [],
    common: { events: [], loans: [], investments: [], assets: [] },
    choices: [],
    scenarios,
  };
}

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

function results(scenarios: string[], optimizations: OptimizationSummary[][]): ForecastResults {
  return {
    version: 'test',
    scenarios,
    rows: [],
    csv: '',
    metrics: optimizations.map((list) => ({ optimizations: list })),
    warnings: [],
    configYaml: '',
  };
}

describe('adjustmentsOf', () => {
  it('pairs each adjustment with its scenario and its position in that scenario', () => {
    const list = adjustmentsOf(results(['a', 'b'], [[summary()], [summary(), summary()]]));
    expect(list.map((a) => [a.scenarioName, a.ordinal])).toEqual([
      ['a', 0],
      ['b', 0],
      ['b', 1],
    ]);
  });

  it('is empty when the run had no optimizer', () => {
    expect(adjustmentsOf(results(['a'], [[]]))).toEqual([]);
  });
});

describe('applyAdjustment', () => {
  it('writes a chosen amount into the target event', () => {
    const before = config([scenario('plan', [event('income'), optimizedEvent('expense', 'amount')])]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    const after = applyAdjustment(before, adjustment!);
    expect(after.scenarios[0]!.events[1]!.amount).toBe(-184.72);
    // Untouched events keep their identity.
    expect(after.scenarios[0]!.events[0]).toBe(before.scenarios[0]!.events[0]);
  });

  it('does not mutate the config it is given', () => {
    const before = config([scenario('plan', [optimizedEvent('expense', 'amount')])]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    applyAdjustment(before, adjustment!);
    expect(before.scenarios[0]!.events[0]!.amount).toBeNull();
  });

  it('uses position, not name, to pick between events that share a name', () => {
    const before = config([
      scenario('plan', [
        optimizedEvent('first', 'amount', { name: 'New expense' }),
        optimizedEvent('second', 'amount', { name: 'New expense' }),
      ]),
    ]);
    const list = adjustmentsOf(results(['plan'], [[summary(), summary({ value: -42 })]]));
    const after = applyAdjustments(before, list);
    expect(after.scenarios[0]!.events[0]!.amount).toBe(-184.72);
    expect(after.scenarios[0]!.events[1]!.amount).toBe(-42);
  });

  it('writes the display form for date fields, which the raw value cannot express', () => {
    const before = config([scenario('plan', [optimizedEvent('income', 'endDate')])]);
    const [adjustment] = adjustmentsOf(
      results(['plan'], [[summary({ field: 'endDate', value: 24317, valueDisplay: '2026-06' })]]),
    );
    const after = applyAdjustment(before, adjustment!);
    expect(after.scenarios[0]!.events[0]!.endDate).toBe('2026-06');
  });

  it('rounds a chosen frequency to a whole number of months', () => {
    const before = config([scenario('plan', [optimizedEvent('income', 'frequency')])]);
    const [adjustment] = adjustmentsOf(
      results(['plan'], [[summary({ field: 'frequency', value: 3, valueDisplay: '3' })]]),
    );
    const after = applyAdjustment(before, adjustment!);
    expect(after.scenarios[0]!.events[0]!.frequency).toBe(3);
  });

  it('skips inactive scenarios, which the optimizer never reports on', () => {
    const before = config([
      scenario('skipped', [optimizedEvent('ghost', 'amount')], false),
      scenario('plan', [optimizedEvent('expense', 'amount')]),
    ]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    const after = applyAdjustment(before, adjustment!);
    expect(after.scenarios[0]!.events[0]!.amount).toBeNull();
    expect(after.scenarios[1]!.events[0]!.amount).toBe(-184.72);
  });

  it('leaves the plan alone when the target is gone', () => {
    const before = config([scenario('plan', [event('expense')])]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    expect(applyAdjustment(before, adjustment!)).toBe(before);
  });

  it('leaves the plan alone when the optimize block now targets another field', () => {
    const before = config([scenario('plan', [optimizedEvent('expense', 'frequency')])]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    expect(applyAdjustment(before, adjustment!)).toBe(before);
  });
});

describe('adjustmentStatus', () => {
  it('is pending before applying and applied after', () => {
    const before = config([scenario('plan', [optimizedEvent('expense', 'amount')])]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    expect(adjustmentStatus(before, adjustment!)).toBe('pending');
    expect(adjustmentStatus(applyAdjustment(before, adjustment!), adjustment!)).toBe('applied');
  });

  it('is unchanged when the optimizer kept the configured value', () => {
    // A rerun after applying: the plan holds the value, but this run chose
    // nothing, so there is no application to report.
    const before = config([scenario('plan', [optimizedEvent('expense', 'amount', { amount: -184.72 })])]);
    const [adjustment] = adjustmentsOf(
      results(['plan'], [[summary({ original: -184.72, originalDisplay: '-$184.72', iterations: 0 })]]),
    );
    expect(adjustmentStatus(before, adjustment!)).toBe('unchanged');
  });

  it('is missing when the event it referred to is gone', () => {
    const before = config([scenario('plan', [event('expense')])]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    expect(adjustmentStatus(before, adjustment!)).toBe('missing');
  });

  it('is missing when the optimize block now targets another field', () => {
    const before = config([scenario('plan', [optimizedEvent('expense', 'frequency')])]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary()]]));
    expect(adjustmentStatus(before, adjustment!)).toBe('missing');
  });
});

describe('a plan edited since the run', () => {
  const ran = config([
    scenario('plan', [
      optimizedEvent('trip', 'amount', { name: 'Trip', amount: -100 }),
      optimizedEvent('books', 'amount', { name: 'Books', amount: -25 }),
    ]),
  ]);
  const [trip, books] = adjustmentsOf(results(['plan'], [[summary({ value: -300 }), summary({ value: -50 })]]));

  it('never gives one event’s value to another that moved into its place', () => {
    const edited = config([scenario('plan', ran.scenarios[0]!.events.slice(1))]);
    expect(adjustmentStatus(edited, trip!, ran)).toBe('missing');
    expect(applyAdjustment(edited, trip!, ran)).toBe(edited);
    // The event that is still there takes its own.
    expect(adjustmentStatus(edited, books!, ran)).toBe('pending');
    expect(applyAdjustments(edited, [trip!, books!], ran).scenarios[0]!.events[0]!.amount).toBe(-50);
  });

  it('follows an event whose scenario was renamed or whose neighbors changed', () => {
    const edited = config([
      scenario('another name', [optimizedEvent('new', 'amount', { amount: -5 }), ...ran.scenarios[0]!.events]),
    ]);
    const after = applyAdjustments(edited, [trip!, books!], ran);
    expect(after.scenarios[0]!.events.map((e) => e.amount)).toEqual([-5, -300, -50]);
    expect(adjustmentStatus(after, trip!, ran)).toBe('applied');
  });
});

describe('a one-off event', () => {
  const chosen = { field: 'startDate' as const, oneOff: true, original: 24324, value: 24326, valueDisplay: '2027-03' };

  it('takes the chosen month as both its start and its end', () => {
    for (const field of ['startDate', 'endDate'] as const) {
      const before = config([
        scenario('plan', [optimizedEvent('roof', field, { startDate: '2027-01', endDate: '2027-01' })]),
      ]);
      const [adjustment] = adjustmentsOf(results(['plan'], [[summary({ ...chosen, field })]]));
      expect(adjustmentStatus(before, adjustment!)).toBe('pending');
      const after = applyAdjustment(before, adjustment!);
      expect(after.scenarios[0]!.events[0]).toMatchObject({ startDate: '2027-03', endDate: '2027-03' });
      expect(adjustmentStatus(after, adjustment!)).toBe('applied');
    }
  });

  const roof = (dates: { startDate: string; endDate: string }, end = '2027-04'): ConfigModel => {
    const plan = config([scenario('plan', [optimizedEvent('roof', 'startDate', dates), optimizedEvent('books', 'amount')])]);
    return { ...plan, simulation: { ...plan.simulation, startDate: '2027-01', endDate: end } };
  };
  const both = adjustmentsOf(results(['plan'], [[summary(chosen), summary({ value: -42 })]]));

  it('is left alone, one at a time or all together, once either of its months was edited', () => {
    const ran = roof({ startDate: '2027-01', endDate: '2027-01' });
    for (const dates of [
      { startDate: '2027-01', endDate: '2027-04' },
      { startDate: '2027-02', endDate: '2027-01' },
      { startDate: '2027-01', endDate: '' },
    ]) {
      const edited = roof(dates);
      expect(adjustmentStatus(edited, both[0]!, ran)).toBe('edited');
      expect(applyAdjustment(edited, both[0]!, ran)).toBe(edited);
      const after = applyAdjustments(edited, both, ran).scenarios[0]!.events;
      expect(after[0]).toMatchObject(dates);
      expect(after[1]!.amount).toBe(-42);
    }
  });

  it('is left alone when the plan’s end moved under a month it leaves out', () => {
    const dates = { startDate: '2027-04', endDate: '' };
    expect(adjustmentStatus(roof(dates, '2027-06'), both[0]!, roof(dates))).toBe('edited');
    expect(adjustmentStatus(roof(dates), both[0]!, roof(dates))).toBe('pending');
  });

  it('still applies after an unrelated edit, and reads as applied once both months match', () => {
    const ran = roof({ startDate: '2027-01', endDate: '2027-01' });
    const edited = roof({ startDate: '2027-01', endDate: '2027-01' });
    edited.scenarios[0]!.events[0]!.amount = -7;
    expect(adjustmentStatus(edited, both[0]!, ran)).toBe('pending');
    expect(adjustmentStatus(roof({ startDate: '2027-03', endDate: '2027-03' }), both[0]!, ran)).toBe('applied');
  });

  it('is not applied while only one of its months is the chosen one', () => {
    const half = config([
      scenario('plan', [optimizedEvent('roof', 'startDate', { startDate: '2027-03', endDate: '2027-01' })]),
    ]);
    const [adjustment] = adjustmentsOf(results(['plan'], [[summary(chosen)]]));
    expect(adjustmentStatus(half, adjustment!)).toBe('pending');
  });
});
