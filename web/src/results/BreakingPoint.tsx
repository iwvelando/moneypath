import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  EngineError,
  type BreakingPointAnswer,
  type BreakingPointRequest,
  type BreakingPointTarget,
  type ForecastResults,
  type ShockSizeTarget,
} from '../engine/types';
import { formatMoney } from '../util/format';

interface Props {
  results: ForecastResults;
  scenario: number;
  optimizerRan: boolean;
  run: (request: BreakingPointRequest) => Promise<BreakingPointAnswer>;
}

type Outcome =
  | { state: 'idle' | 'running' }
  | { state: 'error'; message: string }
  | { state: 'done'; answer: BreakingPointAnswer };

type Direction = BreakingPointRequest['direction'];

/** What a search moves: a forecast assumption or the size of a shock. */
type Subject =
  | { shock: false; target: BreakingPointTarget }
  | { shock: true; target: ShockSizeTarget };

const defaultMaximum = '500';

function targetLabel(target: BreakingPointTarget): string {
  if (target.kind === 'eventAmount') return `${target.name} (amount)`;
  if (target.kind === 'investmentReturn') return `${target.name} (annual return)`;
  return target.name;
}

const effectNoun: Record<ShockSizeTarget['kind'], string> = {
  events: 'events change',
  marketFall: 'market fall',
  returns: 'returns change',
  inflation: 'inflation change',
};

const sizeNoun: Record<ShockSizeTarget['size'], string> = {
  percent: 'percent',
  drop: 'drop',
  annualReturnRate: 'rate',
  inflationRate: 'rate',
  months: 'months',
};

/** A shock size by its shock and effect, numbering effects of one kind when a shock has several. */
function shockSizeLabel(target: ShockSizeTarget, all: ShockSizeTarget[]): string {
  const alike = [...new Set(all.filter((other) => other.shock === target.shock && other.kind === target.kind).map((other) => other.effect))];
  const effect = alike.length > 1 ? `${effectNoun[target.kind]} ${alike.indexOf(target.effect) + 1}` : effectNoun[target.kind];
  return `${target.shock}: ${effect} (${sizeNoun[target.size]})`;
}

function months(value: number): string {
  return `${value} ${value === 1 ? 'month' : 'months'}`;
}

function sizeLabel(value: number, size: ShockSizeTarget['size']): string {
  return size === 'months' ? months(value) : `${value}%`;
}

/** Where a shock size's search starts, and the size as written, for reference. */
function startHint(target: ShockSizeTarget): string {
  const start = sizeLabel(target.start, target.size);
  const written = sizeLabel(target.value, target.size);
  switch (target.size) {
    case 'percent':
      return `Starts at ${start}, no change. This shock uses ${written}.`;
    case 'drop':
      return `Starts at ${start}, no fall. This shock uses a ${written} fall.`;
    case 'months':
      return `Starts at ${start}. This shock lasts ${written}.`;
    case 'inflationRate':
      return `Starts at ${start}, the plan’s inflation rate. This shock uses ${written}.`;
    case 'annualReturnRate':
      return target.measuresDistance
        ? `Starts at ${start}, the own rate of the investments it reaches. This shock uses ${written}.`
        : `Starts at ${start}, the highest own rate among the investments it reaches. Their own rates differ, so no distance is given. This shock uses ${written}.`;
  }
}

/** What a distance is measured from, as the answer names it. */
function origin(target: ShockSizeTarget): string {
  switch (target.size) {
    case 'percent':
      return 'no change';
    case 'drop':
      return 'no fall';
    case 'months':
      return 'none';
    case 'inflationRate':
      return `the plan’s ${sizeLabel(target.start, target.size)}`;
    case 'annualReturnRate':
      return `the own rate of ${sizeLabel(target.start, target.size)}`;
  }
}

function points(value: number): string {
  return `${value} percentage ${value === 1 ? 'point' : 'points'}`;
}

/** The directions a search may take: a fall and months only grow, and returns only fall. */
function directionsFor(subject: Subject | undefined): Direction[] {
  if (!subject?.shock) return ['decrease', 'increase'];
  const { size } = subject.target;
  if (size === 'drop' || size === 'months') return ['increase'];
  if (size === 'annualReturnRate') return ['decrease'];
  return ['decrease', 'increase'];
}

function unitsOf(subject: Subject): { limit: string; increment: string; inputMode: 'decimal' | 'numeric' | 'text' } {
  if (!subject.shock) {
    const { kind } = subject.target;
    return {
      limit: kind === 'eventAmount' ? 'Dollars' : 'Percent',
      increment: kind === 'eventAmount' ? 'Dollars' : 'Percentage points',
      inputMode: kind === 'cashRate' ? 'decimal' : 'text',
    };
  }
  switch (subject.target.size) {
    case 'months':
      return { limit: 'Months', increment: 'Months', inputMode: 'numeric' };
    case 'drop':
      return { limit: 'Percent', increment: 'Percent', inputMode: 'decimal' };
    case 'percent':
      return { limit: 'Percent', increment: 'Percent', inputMode: 'text' };
    default:
      return { limit: 'Percent', increment: 'Percentage points', inputMode: 'text' };
  }
}

export function valueLabel(value: number, kind: BreakingPointTarget['kind']): string {
  if (kind !== 'eventAmount') return `${value}%`;
  if (Math.abs(value) < 1e21 && Number(value.toFixed(2)) === value) return formatMoney(value);
  return `${value < 0 ? '-' : ''}$${Math.abs(value)}`;
}

function defaultDirection(subject: Subject | undefined): Direction {
  if (subject?.shock) {
    const allowed = directionsFor(subject);
    if (allowed.length === 1) return allowed[0]!;
    // Toward the size as written.
    return subject.target.value < subject.target.start ? 'decrease' : 'increase';
  }
  return subject?.target.kind === 'cashRate' && subject.target.value === 0 ? 'increase' : 'decrease';
}

function numberFrom(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function BreakingPoint({ results, scenario, optimizerRan, run }: Props) {
  const base = useId();
  const metrics = results.metrics[scenario];
  const targets = metrics?.breakingPointTargets ?? [];
  const shockSizes = metrics?.shockSizeTargets ?? [];
  const subjects: Subject[] = [
    ...targets.map((target): Subject => ({ shock: false, target })),
    ...shockSizes.map((target): Subject => ({ shock: true, target })),
  ];
  const usedAdjustments = metrics?.optimizations?.some((adjustment) => adjustment.original !== adjustment.value);
  const guardrails = metrics?.guardrails?.filter((g) => g.result !== 'doesNotApply') ?? [];
  const [targetId, setTargetId] = useState(targets[0]?.id);
  const [guardrailName, setGuardrailName] = useState(guardrails[0]?.name);
  const [direction, setDirection] = useState<Direction>(() => defaultDirection(subjects[0]));
  const [limit, setLimit] = useState('');
  const [increment, setIncrement] = useState('');
  const [maximum, setMaximum] = useState(defaultMaximum);
  const [submitted, setSubmitted] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({ state: 'idle' });
  const generation = useRef(0);
  const subject = subjects.find((s) => s.target.id === targetId) ?? subjects[0];
  const guardrail = guardrails.find((g) => g.name === guardrailName) ?? guardrails[0];

  const clearAnswer = () => {
    generation.current += 1;
    setOutcome({ state: 'idle' });
  };

  const resetRange = (next: Subject | undefined) => {
    setDirection(defaultDirection(next));
    setLimit('');
    setIncrement('');
    setSubmitted(false);
    clearAnswer();
  };

  // A new run, or another scenario, starts afresh, before a pick can be made.
  useLayoutEffect(() => {
    setTargetId(subjects[0]?.target.id);
    setGuardrailName(guardrails[0]?.name);
    setMaximum(defaultMaximum);
    resetRange(subjects[0]);
    return () => { generation.current += 1; };
  }, [results, scenario]);

  const limitValue = numberFrom(limit);
  const incrementValue = numberFrom(increment);
  const maxSteps = numberFrom(maximum);
  const limitError = limitValue === null && (submitted || limit.trim() !== '') ? 'Enter a number for the limit.' : '';
  const maximumError = maxSteps === null && (submitted || maximum.trim() !== '') ? 'Enter a number for the maximum.' : '';
  const incrementError = incrementValue === null && (submitted || increment.trim() !== '') ? 'Enter a number for the increment.' : '';

  const ask = async () => {
    clearAnswer();
    setSubmitted(true);
    if (!subject || !guardrail || limitValue === null || incrementValue === null || maxSteps === null) return;
    const mine = generation.current;
    setOutcome({ state: 'running' });
    try {
      const answer = await run({
        scenario: results.scenarios[scenario]!, target: subject.target.id, guardrail: guardrail.name,
        direction, limit: limitValue, increment: incrementValue, maxSteps,
      });
      if (generation.current === mine) setOutcome({ state: 'done', answer });
    } catch (error: unknown) {
      if (generation.current === mine) {
        setOutcome({
          state: 'error',
          message: error instanceof EngineError ? error.message : `The search failed. ${String(error)}`,
        });
      }
    }
  };

  return (
    <section class="breaking-point" aria-labelledby={`${base}-title`}>
      <div class="results__section-heading">
        <h3 id={`${base}-title`}>Breaking point</h3>
        <p>See how far one assumption can move before a guardrail breaks.</p>
      </div>
      {subject && guardrail ? (
        <form class="results__projection" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
          {optimizerRan ? (
            <p class="breaking-point__optimizer">
              {usedAdjustments
                ? 'This search uses the adjusted values from this forecast. With the optimizer off, apply the adjustments to reproduce this starting point.'
                : 'The optimizer ran for this forecast and kept this scenario’s configured values.'}
            </p>
          ) : null}
          <div class="breaking-point__fields">
            <div class="field field--wide">
              <label class="field__label" for={`${base}-target`}>Assumption</label>
              <select
                id={`${base}-target`} class="input" value={subject.target.id}
                aria-describedby={`${base}-value`}
                onChange={(event) => {
                  const id = event.currentTarget.value;
                  setTargetId(id);
                  resetRange(subjects.find((item) => item.target.id === id));
                }}
              >
                {shockSizes.length ? (
                  <>
                    <optgroup label="Assumptions">
                      {targets.map((item) => <option key={item.id} value={item.id}>{targetLabel(item)}</option>)}
                    </optgroup>
                    <optgroup label="Shock sizes">
                      {shockSizes.map((item) => <option key={item.id} value={item.id}>{shockSizeLabel(item, shockSizes)}</option>)}
                    </optgroup>
                  </>
                ) : targets.map((item) => <option key={item.id} value={item.id}>{targetLabel(item)}</option>)}
              </select>
              <p class="breaking-point__hint" id={`${base}-value`}>
                {subject.shock ? startHint(subject.target) : `Forecast value: ${valueLabel(subject.target.value, subject.target.kind)}`}
              </p>
            </div>
            <div class="field">
              <label class="field__label" for={`${base}-guardrail`}>Guardrail</label>
              <select id={`${base}-guardrail`} class="input" value={guardrail.name} onChange={(event) => {
                setGuardrailName(event.currentTarget.value);
                clearAnswer();
              }}>
                {guardrails.map(({ name }) => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>
            <div class="field">
              <label class="field__label" for={`${base}-direction`}>Direction</label>
              <select id={`${base}-direction`} class="input" value={direction} onChange={(event) => {
                setDirection(event.currentTarget.value === 'increase' ? 'increase' : 'decrease');
                clearAnswer();
              }}>
                {directionsFor(subject).map((way) => (
                  <option key={way} value={way}>{way === 'decrease' ? 'Decrease' : 'Increase'}</option>
                ))}
              </select>
            </div>
            <SearchNumber
              id={`${base}-limit`} label="Limit" value={limit} error={limitError}
              inputMode={unitsOf(subject).inputMode} hint={unitsOf(subject).limit}
              onInput={(value) => { setLimit(value); clearAnswer(); }}
            />
            <SearchNumber
              id={`${base}-increment`} label="Increment" value={increment} error={incrementError}
              hint={unitsOf(subject).increment}
              onInput={(value) => { setIncrement(value); clearAnswer(); }}
            />
            <SearchNumber
              id={`${base}-maximum`} label="Maximum values" value={maximum} error={maximumError}
              inputMode="numeric" hint="From 1 to 5,000. Larger searches may take longer."
              onInput={(value) => { setMaximum(value); clearAnswer(); }}
            />
          </div>
          <div class="breaking-point__ask">
            <button class="btn btn--small" type="submit" disabled={outcome.state === 'running'}>
              Find the breaking point
            </button>
            <p role="status">
              {outcome.state === 'running'
                ? 'Testing values…'
                : 'Stops at the first failure or the limit.'}
            </p>
            {outcome.state === 'error' ? <p role="alert" class="flip__error">{outcome.message}</p> : null}
          </div>
          {outcome.state === 'done'
            ? subject.shock
              ? <ShockSizeAnswer answer={outcome.answer} target={subject.target} />
              : <Answer answer={outcome.answer} kind={subject.target.kind} />
            : null}
        </form>
      ) : (
        <div class="results__projection">No guardrail applies to this scenario.</div>
      )}
    </section>
  );
}

function SearchNumber({ id, label, value, error, inputMode = 'decimal', hint, onInput }: {
  id: string;
  label: string;
  value: string;
  error: string;
  inputMode?: 'decimal' | 'numeric' | 'text';
  hint: string;
  onInput: (value: string) => void;
}) {
  return (
    <div class="field">
      <label class="field__label" for={id}>{label}</label>
      <input
        id={id} class={error ? 'input is-invalid' : 'input'} type="text"
        inputMode={inputMode} autoComplete="off" value={value}
        aria-invalid={!!error || undefined} aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        onInput={(event) => onInput(event.currentTarget.value)}
      />
      <p class="breaking-point__hint" id={`${id}-hint`}>{hint}</p>
      {error ? <p id={`${id}-error`} class="breaking-point__field-error" role="alert">{error}</p> : null}
    </div>
  );
}

function Answer({ answer, kind }: { answer: BreakingPointAnswer; kind: BreakingPointTarget['kind'] }) {
  const configured = valueLabel(answer.configured, kind);
  // An assumption's first failure always has a distance.
  const distance = answer.outcome === 'firstFailure' ? answer.distance ?? 0 : 0;
  return (
    <div class="breaking-point__answer" role="status">
      {answer.outcome === 'firstFailure' ? (
        <>
          <p><strong>First tested failure at {valueLabel(answer.value, kind)}</strong></p>
          <p>
            {kind === 'eventAmount' ? valueLabel(distance, kind) : points(distance)}
            {' '}from {configured}. {answer.guardrail} breaks in {answer.firstBreachDate}.
          </p>
        </>
      ) : answer.outcome === 'alreadyBreaks' ? (
        <p>{answer.guardrail} already breaks in {answer.firstBreachDate} at the forecast value of {configured}.</p>
      ) : (
        <p>{answer.guardrail} held at every tested value through {valueLabel(answer.limit, kind)}.</p>
      )}
    </div>
  );
}

function ShockSizeAnswer({ answer, target }: { answer: BreakingPointAnswer; target: ShockSizeTarget }) {
  const label = (value: number) => sizeLabel(value, target.size);
  const distance = (value: number) => (target.size === 'annualReturnRate' || target.size === 'inflationRate' ? points(value) : label(value));
  return (
    <div class="breaking-point__answer" role="status">
      {answer.outcome === 'firstFailure' ? (
        <>
          <p><strong>First tested failure at {label(answer.value)}</strong></p>
          <p>
            {answer.distance === undefined ? '' : `${distance(answer.distance)} from ${origin(target)}. `}
            {answer.guardrail} breaks in {answer.firstBreachDate}.
          </p>
        </>
      ) : answer.outcome === 'alreadyBreaks' ? (
        <p>{answer.guardrail} already breaks in {answer.firstBreachDate} at the starting value of {label(target.start)}.</p>
      ) : (
        <p>{answer.guardrail} held at every tested value through {label(answer.limit)}.</p>
      )}
    </div>
  );
}
