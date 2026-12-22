import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks';
import { HelpTip } from '../components/HelpTip';
import { MonthField } from '../components/fields';
import { HELP, type Help } from '../config/help';
import { monthIndex } from '../config/month';
import {
  EngineError,
  type ForecastResults,
  type GuardrailResult,
  type MonthSpan,
  type Reading,
  type Readings,
  type StartMonthOutcome,
  type WorstTimingAnswer,
  type WorstTimingRequest,
} from '../engine/types';
import { OutcomeText, RunGuardrails } from './Guardrails';
import { inReading, pick } from './reading';
import { spans } from './spans';
import { StartMonthChart } from './StartMonthChart';

/** The most start months the engine tries at a time; a longer plan starts with its first ones. */
const MOST_START_MONTHS = 600;

interface Props {
  /** The run's results, in nominal dollars. */
  results: ForecastResults;
  /** How to read the amounts; nominal by default. */
  reading?: Reading;
  /** The scenario's position in the results. */
  scenario: number;
  /** How many effects each of the plan's shocks has, in its order. */
  effectCounts: readonly number[];
  optimizerRan: boolean;
  /** Asks the engine, against the plan these results came from. */
  run: (request: WorstTimingRequest) => Promise<Readings<WorstTimingAnswer>>;
}

type Outcome =
  | { state: 'idle' | 'running' }
  | { state: 'failed'; message: string }
  | { state: 'done'; answer: Readings<WorstTimingAnswer> };

function countOf(span: MonthSpan): number {
  const from = monthIndex(span.from);
  const to = monthIndex(span.to);
  return from === null || to === null ? 0 : Math.max(0, to - from + 1);
}

const total = (list: MonthSpan[]) => list.reduce((sum, span) => sum + countOf(span), 0);

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The whole plan, or as much of it from its start as can be tried at a time. */
function wholePlan(results: ForecastResults): MonthSpan {
  const from = results.rows[0]?.date ?? '';
  const last = results.rows[Math.min(results.rows.length, MOST_START_MONTHS) - 1]?.date ?? '';
  return { from, to: last };
}

/**
 * In which start month one of the plan's shocks hurts one guardrail of this
 * scenario most, as the engine works it out on the plan these results came
 * from. Asking changes nothing in the plan.
 */
export function WorstTiming({ results, reading = 'nominal', scenario, effectCounts, optimizerRan, run }: Props) {
  const base = useId();
  const metrics = results.metrics[scenario];
  const scenarioName = results.scenarios[scenario] ?? '';
  // A shock none of whose effects names anything here has no timing to try.
  const shocks = (metrics?.shocks ?? [])
    .filter((shock, i) => (shock.unreached ?? []).length < (effectCounts[i] ?? Infinity))
    .map((shock) => shock.name);
  const guardrails = (metrics?.guardrails ?? []).filter((g) => g.result !== 'doesNotApply').map((g) => g.name);

  const [shockName, setShockName] = useState(shocks[0]);
  const [guardrailName, setGuardrailName] = useState(guardrails[0]);
  const [range, setRange] = useState(() => wholePlan(results));
  const [outcome, setOutcome] = useState<Outcome>({ state: 'idle' });
  // Only the latest request may report; an earlier one finishing late is dropped.
  const request = useRef(0);

  const clear = () => {
    request.current += 1;
    setOutcome({ state: 'idle' });
  };

  // A new run, or another scenario, starts afresh. Mounting does not: effects
  // wait for the next frame, and a pick made before then must stay.
  const asked = useRef({ results, scenario });
  useEffect(() => {
    if (asked.current.results === results && asked.current.scenario === scenario) return;
    asked.current = { results, scenario };
    setShockName(shocks[0]);
    setGuardrailName(guardrails[0]);
    setRange(wholePlan(results));
    clear();
  }, [results, scenario]);
  useEffect(() => () => { request.current += 1; }, []);

  if (!metrics?.shocks?.length || !metrics.guardrails?.length) return null;

  const shock = shocks.find((name) => name === shockName) ?? shocks[0];
  const guardrail = guardrails.find((name) => name === guardrailName) ?? guardrails[0];
  const count = countOf(range);
  const adjusted = optimizerRan && metrics.optimizations?.some((o) => o.original !== o.value);

  const ask = async () => {
    if (shock === undefined || guardrail === undefined) return;
    clear();
    const mine = request.current;
    setOutcome({ state: 'running' });
    try {
      const answer = await run({ scenario: scenarioName, shock, guardrail, from: range.from, to: range.to });
      if (request.current === mine) setOutcome({ state: 'done', answer });
    } catch (error: unknown) {
      if (request.current !== mine) return;
      setOutcome({
        state: 'failed',
        message: error instanceof EngineError ? error.message : `Unexpected engine failure: ${String(error)}`,
      });
    }
  };

  return (
    <section class="worst-timing" aria-labelledby={`${base}-title`}>
      <div class="results__section-heading">
        <h3 id={`${base}-title`}>Worst timing</h3>
        <p>The start month in which a shock would hurt one of your guardrails most.</p>
      </div>
      {shock === undefined || guardrail === undefined ? (
        <div class="results__projection">
          {guardrail === undefined ? 'No guardrail applies to this scenario.' : 'No shock names anything this scenario has.'}
        </div>
      ) : (
        <div class="results__projection">
          {adjusted ? <p class="worst-timing__optimizer">This uses the adjusted values from this forecast.</p> : null}
          <div class="worst-timing__form">
            <Picker
              id={`${base}-shock`} label="Shock" help={HELP.worstTimingShock} value={shock} names={shocks}
              onChange={(name) => { setShockName(name); clear(); }}
            />
            <Picker
              id={`${base}-guardrail`} label="Guardrail" help={HELP.worstTimingGuardrail} value={guardrail} names={guardrails}
              onChange={(name) => { setGuardrailName(name); clear(); }}
            />
            <MonthField
              label="From" help={HELP.worstTimingFrom} value={range.from} required
              onChange={(from) => { setRange({ ...range, from }); clear(); }}
            />
            <MonthField
              label="To" help={HELP.worstTimingTo} value={range.to} required
              onChange={(to) => { setRange({ ...range, to }); clear(); }}
            />
          </div>
          <div class="worst-timing__ask">
            <button type="button" class="btn btn--small" disabled={outcome.state === 'running'} onClick={() => { void ask(); }}>
              Find the worst month
            </button>
            <p role="status">
              {outcome.state === 'running'
                ? 'Trying each start month…'
                : `Runs “${scenarioName}” once for each ${count > 0 ? `of ${counted(count, 'start month')}` : 'start month in the range'}. Your plan stays as it is.`}
            </p>
            {outcome.state === 'failed' ? <p role="alert" class="flip__error">{outcome.message}</p> : null}
          </div>
          {outcome.state === 'done' ? (
            <Answer
              answer={pick(outcome.answer, reading)}
              unshocked={inReading(results, reading).metrics[scenario]?.guardrails?.find((g) => g.name === guardrail)}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

function Picker({ id, label, help, value, names, onChange }: {
  id: string;
  label: string;
  help: Help;
  value: string;
  names: string[];
  onChange: (name: string) => void;
}) {
  return (
    <div class="field">
      <div class="field__label">
        <label for={id}>{label}</label>
        <HelpTip id={`${id}-help`} label={label} help={help} />
      </div>
      <select id={id} class="input" value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {names.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
    </div>
  );
}

function Answer({ answer, unshocked }: { answer: WorstTimingAnswer; unshocked: GuardrailResult | undefined }) {
  const definition = useContext(RunGuardrails).find((g) => g.name.trim() === answer.guardrail);
  const tried = answer.months.length;
  const asBad = total(answer.worstMonths);
  const breaking = total(answer.breaks);
  const by = (month: string) => answer.months.find((m) => m.startDate === month);
  const worst = by(answer.worst);
  const mildest = by(answer.mildest);
  const planned = by(answer.configured);
  const same = asBad === tried;
  // Start months can tie and still break, tighten or owe in different months.
  const alike = answer.months.every(
    (m) => m.firstBreachDate === worst?.firstBreachDate && m.tightestDate === worst?.tightestDate && m.owed === worst?.owed,
  );
  const worstLabel = tried === 1 ? answer.worst : !same ? `Worst: ${answer.worst}` : alike ? 'In any of them' : `If it starts in ${answer.worst}`;

  return (
    <div class="worst-timing__answer">
      <p class="worst-timing__headline">
        {tried === 1 ? (
          <>Only one start month was tried: <strong>{answer.worst}</strong>.</>
        ) : same ? (
          `The start month makes no difference to ${answer.guardrail} from ${answer.from} to ${answer.to}.`
        ) : (
          <>
            Worst start month: <strong>{answer.worst}</strong>.
            {asBad > 1 ? ` Every start month in ${spans(answer.worstMonths)} is as bad.` : null}
          </>
        )}
      </p>
      <dl class="worst-timing__rows">
        {worst ? <Row label={worstLabel} result={worst} /> : null}
        {mildest && !same ? <Row label={`Least harmful: ${answer.mildest}`} result={mildest} /> : null}
        {planned && !same ? <Row label={`In your plan: ${answer.configured}`} result={planned} /> : null}
        {unshocked ? <Row label="Without the shock" result={unshocked} /> : null}
      </dl>
      {same ? null : (
        <>
          <p class="worst-timing__breaks">
            {breaking === tried
              ? `${answer.guardrail} breaks whichever of the ${tried} start months ${answer.shock} takes.`
              : breaking === 0
                ? `${answer.guardrail} holds whichever of the ${tried} start months ${answer.shock} takes.`
                : `${answer.guardrail} breaks when ${answer.shock} starts in ${spans(answer.breaks)}, ${breaking} of the ${tried} start months tried.`}
          </p>
          <StartMonthChart answer={answer} definition={definition} />
        </>
      )}
    </div>
  );
}

function Row({ label, result }: { label: string; result: GuardrailResult | StartMonthOutcome }) {
  const breach = 'breachMonths' in result ? result.breachMonths : 0;
  return (
    <div>
      <dt>{label}</dt>{' '}
      <dd>
        <OutcomeText result={result} index={-1} />
        {breach > 0 ? <span class="guardrails__detail"> In breach for {counted(breach, 'month')}</span> : null}
      </dd>
    </div>
  );
}
