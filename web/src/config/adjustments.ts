/**
 * Moving the optimizer's chosen values into the plan.
 *
 * A forecast never edits the plan by itself: the optimizer reports what it
 * would change, and the plan keeps the user's own numbers until they say
 * otherwise. This module is the "say otherwise".
 *
 * Matching a reported adjustment back to an event is positional, in the plan
 * that was run. The engine walks active scenarios in order and, inside each,
 * the events carrying an optimize block in order, so the nth adjustment
 * reported for a scenario is that scenario's nth optimize-carrying event.
 * Names cannot do this job: scenario names are unique but event names are not.
 * The plan on screen can have moved on since, so there the event is found by
 * its id and never by a position another event may have taken.
 */

import type { ForecastResults, OptimizationSummary } from '../engine/types';
import type { ConfigModel, EventModel, ScenarioModel } from './types';

export interface Adjustment {
  /** The scenario the engine reported this under; scenario names are unique. */
  scenarioName: string;
  /** Position among that scenario's adjustments, in the engine's own order. */
  ordinal: number;
  summary: OptimizationSummary;
}

export function adjustmentsOf(results: ForecastResults): Adjustment[] {
  const out: Adjustment[] = [];
  results.scenarios.forEach((scenarioName, index) => {
    const summaries = results.metrics[index]?.optimizations ?? [];
    summaries.forEach((summary, ordinal) => {
      out.push({ scenarioName, ordinal, summary });
    });
  });
  return out;
}

/** The event an adjustment refers to, as `config` has it, or null if the plan has moved on. */
function targetOf(config: ConfigModel, adjustment: Adjustment, ran: ConfigModel): EventModel | null {
  // The engine is given trimmed names, and reports them.
  const id = ran.scenarios
    .find((candidate) => candidate.active && candidate.name.trim() === adjustment.scenarioName.trim())
    ?.events.filter((event) => event.optimize !== null)[adjustment.ordinal]?.id;
  if (id === undefined) return null;
  const event = config.scenarios.flatMap((scenario) => scenario.events).find((candidate) => candidate.id === id);
  if (!event || !event.optimize) return null;
  // The optimize block may have been retargeted since the run; writing the
  // chosen value into a field nobody asked about would be worse than nothing.
  return event.optimize.field === adjustment.summary.field ? event : null;
}

/** The event with the adjustment's chosen value written into its field. */
function adjusted(event: EventModel, summary: OptimizationSummary): EventModel {
  // A one-off moves as a whole: the month is both its start and its end.
  if (summary.oneOff) return { ...event, startDate: summary.valueDisplay, endDate: summary.valueDisplay };
  switch (summary.field) {
    case 'amount':
      return { ...event, amount: summary.value };
    case 'frequency':
      return { ...event, frequency: Math.round(summary.value) };
    case 'startDate':
      // Dates travel as a month index; only the display form is a date.
      return { ...event, startDate: summary.valueDisplay };
    default:
      return { ...event, endDate: summary.valueDisplay };
  }
}

/**
 * `unchanged` — the optimizer kept the configured value, so there was never
 *   anything to apply. Checked first: after applying and running again, the
 *   plan holds the value, but this run chose nothing.
 * `pending` — the plan still holds the user's value.
 * `applied` — the plan already carries the chosen one.
 * `edited` — it moves a one-off event as a whole, and the event's months were
 *   changed since the run. Applying it would write over both.
 * `missing` — the event it referred to is gone or now optimizes another field,
 *   so there is nothing to write it into.
 */
export type AdjustmentStatus = 'unchanged' | 'pending' | 'applied' | 'edited' | 'missing';

/**
 * Whether an event's months are no longer those of the run. One left out is
 * the plan's own, so an edit to the plan's months moves it too.
 */
function monthsEdited(config: ConfigModel, event: EventModel, ran: ConfigModel): boolean {
  const months = (plan: ConfigModel, of: EventModel) =>
    `${of.startDate.trim() || plan.simulation.startDate.trim()} ${of.endDate.trim() || plan.simulation.endDate.trim()}`;
  const before = ran.scenarios.flatMap((scenario) => scenario.events).find((candidate) => candidate.id === event.id);
  return before !== undefined && months(config, event) !== months(ran, before);
}

/** `ran` is the plan the adjustment was reported on, when `config` was edited since. */
export function adjustmentStatus(config: ConfigModel, adjustment: Adjustment, ran = config): AdjustmentStatus {
  if (adjustment.summary.value === adjustment.summary.original) return 'unchanged';
  const event = targetOf(config, adjustment, ran);
  if (!event) return 'missing';
  const next = adjusted(event, adjustment.summary);
  const same =
    next.amount === event.amount &&
    next.frequency === event.frequency &&
    next.startDate === event.startDate &&
    next.endDate === event.endDate;
  if (same) return 'applied';
  return adjustment.summary.oneOff && monthsEdited(config, event, ran) ? 'edited' : 'pending';
}

export function applyAdjustment(config: ConfigModel, adjustment: Adjustment, ran = config): ConfigModel {
  const event = targetOf(config, adjustment, ran);
  if (!event || (adjustment.summary.oneOff && monthsEdited(config, event, ran))) return config;
  const next = adjusted(event, adjustment.summary);
  return {
    ...config,
    scenarios: config.scenarios.map((scenario): ScenarioModel => {
      if (!scenario.events.includes(event)) return scenario;
      return {
        ...scenario,
        events: scenario.events.map((candidate) => (candidate === event ? next : candidate)),
      };
    }),
  };
}

export function applyAdjustments(config: ConfigModel, adjustments: Adjustment[], ran = config): ConfigModel {
  return adjustments.reduce((plan, adjustment) => applyAdjustment(plan, adjustment, ran), config);
}
