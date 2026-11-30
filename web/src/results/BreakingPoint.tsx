import { useEffect, useId, useRef, useState } from 'preact/hooks';
import {
  EngineError,
  type BreakingPointAnswer,
  type BreakingPointRequest,
  type BreakingPointTarget,
  type ForecastResults,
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

const defaultMaximum = '500';

function targetLabel(target: BreakingPointTarget): string {
  if (target.kind === 'eventAmount') return `${target.name} (amount)`;
  if (target.kind === 'investmentReturn') return `${target.name} (annual return)`;
  return target.name;
}

export function valueLabel(value: number, kind: BreakingPointTarget['kind']): string {
  if (kind !== 'eventAmount') return `${value}%`;
  if (Math.abs(value) < 1e21 && Number(value.toFixed(2)) === value) return formatMoney(value);
  return `${value < 0 ? '-' : ''}$${Math.abs(value)}`;
}

function defaultDirection(target: BreakingPointTarget | undefined): Direction {
  return target?.kind === 'cashRate' && target.value === 0 ? 'increase' : 'decrease';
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
  const usedAdjustments = metrics?.optimizations?.some((adjustment) => adjustment.original !== adjustment.value);
  const guardrails = metrics?.guardrails?.filter((g) => g.result !== 'doesNotApply') ?? [];
  const [targetId, setTargetId] = useState(targets[0]?.id);
  const [guardrailName, setGuardrailName] = useState(guardrails[0]?.name);
  const [direction, setDirection] = useState<Direction>(() => defaultDirection(targets[0]));
  const [limit, setLimit] = useState('');
  const [increment, setIncrement] = useState('');
  const [maximum, setMaximum] = useState(defaultMaximum);
  const [submitted, setSubmitted] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({ state: 'idle' });
  const generation = useRef(0);
  const target = targets.find((t) => t.id === targetId) ?? targets[0];
  const guardrail = guardrails.find((g) => g.name === guardrailName) ?? guardrails[0];

  const clearAnswer = () => {
    generation.current += 1;
    setOutcome({ state: 'idle' });
  };

  const resetRange = (next: BreakingPointTarget | undefined) => {
    setDirection(defaultDirection(next));
    setLimit('');
    setIncrement('');
    setSubmitted(false);
    clearAnswer();
  };

  useEffect(() => {
    setTargetId(targets[0]?.id);
    setGuardrailName(guardrails[0]?.name);
    setMaximum(defaultMaximum);
    resetRange(targets[0]);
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
    if (!target || !guardrail || limitValue === null || incrementValue === null || maxSteps === null) return;
    const mine = generation.current;
    setOutcome({ state: 'running' });
    try {
      const answer = await run({
        scenario: results.scenarios[scenario]!, target: target.id, guardrail: guardrail.name,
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
      {target && guardrail ? (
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
                id={`${base}-target`} class="input" value={target.id}
                aria-describedby={`${base}-value`}
                onChange={(event) => {
                  const id = event.currentTarget.value;
                  setTargetId(id);
                  resetRange(targets.find((item) => item.id === id));
                }}
              >
                {targets.map((item) => <option key={item.id} value={item.id}>{targetLabel(item)}</option>)}
              </select>
              <p class="breaking-point__hint" id={`${base}-value`}>Forecast value: {valueLabel(target.value, target.kind)}</p>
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
                <option value="decrease">Decrease</option>
                <option value="increase">Increase</option>
              </select>
            </div>
            <SearchNumber
              id={`${base}-limit`} label="Limit" value={limit} error={limitError}
              inputMode={target.kind === 'cashRate' ? 'decimal' : 'text'} hint={target.kind === 'eventAmount' ? 'Dollars' : 'Percent'}
              onInput={(value) => { setLimit(value); clearAnswer(); }}
            />
            <SearchNumber
              id={`${base}-increment`} label="Increment" value={increment} error={incrementError}
              hint={target.kind === 'eventAmount' ? 'Dollars' : 'Percentage points'}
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
          {outcome.state === 'done' ? <Answer answer={outcome.answer} kind={target.kind} /> : null}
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
  return (
    <div class="breaking-point__answer" role="status">
      {answer.outcome === 'firstFailure' ? (
        <>
          <p><strong>First tested failure at {valueLabel(answer.value, kind)}</strong></p>
          <p>
            {kind === 'eventAmount' ? valueLabel(answer.distance, kind) : `${answer.distance} percentage ${answer.distance === 1 ? 'point' : 'points'}`}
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
