import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  EngineError,
  type BreakingPointAnswer,
  type BreakingPointRequest,
  type BreakingPointTarget,
  type ForecastResults,
} from '../engine/types';
import { valueLabel } from './BreakingPoint';
import { rankingLists, rankingRequest, type RankingRow } from './rankingOrder';

interface Props {
  results: ForecastResults;
  scenario: number;
  optimizerRan: boolean;
  /** The plan as it stands in the editor: any edit to it clears the ranking. */
  plan: unknown;
  run: (request: BreakingPointRequest) => Promise<BreakingPointAnswer>;
}

type Progress =
  | { state: 'idle' }
  | { state: 'running' | 'stopped'; done: number; total: number }
  | { state: 'finished'; total: number }
  | { state: 'breaks'; guardrail: string; date: string };

function assumptions(count: number): string {
  return count === 1 ? 'assumption' : 'assumptions';
}

function statusLine(progress: Progress): string {
  switch (progress.state) {
    case 'running':
      return `${progress.done} of ${progress.total} ${assumptions(progress.total)} searched`;
    case 'stopped':
      return `Stopped after ${progress.done} of ${progress.total} ${assumptions(progress.total)}. The ranking is incomplete.`;
    case 'finished':
      return progress.total === 1 ? 'The 1 assumption was searched.' : `All ${progress.total} assumptions searched.`;
    default:
      return 'Searches every assumption downward, one at a time.';
  }
}

export function Ranking({ results, scenario, optimizerRan, plan, run }: Props) {
  const base = useId();
  const metrics = results.metrics[scenario];
  const targets = metrics?.breakingPointTargets ?? [];
  const guardrails = metrics?.guardrails?.filter((g) => g.result !== 'doesNotApply') ?? [];
  const usedAdjustments = metrics?.optimizations?.some((adjustment) => adjustment.original !== adjustment.value);
  const [guardrailName, setGuardrailName] = useState(guardrails[0]?.name);
  const [progress, setProgress] = useState<Progress>({ state: 'idle' });
  const [answers, setAnswers] = useState<ReadonlyMap<string, BreakingPointAnswer>>(new Map());
  const [error, setError] = useState('');
  const generation = useRef(0);
  const rankedPlan = useRef(plan);
  const guardrail = guardrails.find((g) => g.name === guardrailName) ?? guardrails[0];

  const clear = () => {
    generation.current += 1;
    setProgress({ state: 'idle' });
    setAnswers(new Map());
    setError('');
  };

  // A new run, or another scenario, starts afresh, before a pick can be made.
  useLayoutEffect(() => {
    setGuardrailName(guardrails[0]?.name);
    clear();
    return () => { generation.current += 1; };
  }, [results, scenario]);

  // An edit clears the ranking even when the results were already outdated.
  useLayoutEffect(() => {
    if (plan === rankedPlan.current) return;
    rankedPlan.current = plan;
    clear();
  }, [plan]);

  if (!guardrail || targets.length === 0) return null;

  const rank = async () => {
    clear();
    const mine = generation.current;
    if (guardrail.result === 'breaks') {
      setProgress({ state: 'breaks', guardrail: guardrail.name, date: guardrail.firstBreachDate ?? '' });
      return;
    }
    const scenarioName = results.scenarios[scenario]!;
    const queue = targets.flatMap((target) => {
      const request = rankingRequest(scenarioName, target, guardrail.name);
      return request ? [request] : [];
    });
    const found = new Map<string, BreakingPointAnswer>();
    setProgress({ state: 'running', done: 0, total: queue.length });
    for (const request of queue) {
      let answer: BreakingPointAnswer;
      try {
        answer = await run(request);
      } catch (failure: unknown) {
        if (generation.current !== mine) return;
        setError(failure instanceof EngineError ? failure.message : `The search failed. ${String(failure)}`);
        setProgress({ state: 'stopped', done: found.size, total: queue.length });
        return;
      }
      if (generation.current !== mine) return;
      if (answer.outcome === 'alreadyBreaks') {
        setAnswers(new Map());
        setProgress({ state: 'breaks', guardrail: guardrail.name, date: answer.firstBreachDate });
        return;
      }
      found.set(request.target, answer);
      setAnswers(new Map(found));
      setProgress({ state: 'running', done: found.size, total: queue.length });
    }
    setProgress({ state: 'finished', total: queue.length });
  };

  const stop = () => {
    generation.current += 1;
    setProgress((now) => (now.state === 'running' ? { ...now, state: 'stopped' } : now));
  };

  const running = progress.state === 'running';
  const listed = progress.state === 'running' || progress.state === 'stopped' || progress.state === 'finished';
  const lists = listed ? rankingLists(targets, answers) : null;

  return (
    <section class="ranking" aria-labelledby={`${base}-title`}>
      <div class="results__section-heading">
        <h3 id={`${base}-title`}>Rank assumptions</h3>
        <p>See which assumption of each kind can move least before a guardrail breaks.</p>
      </div>
      <div class="results__projection">
        {optimizerRan && usedAdjustments ? (
          <p class="breaking-point__optimizer">The ranking starts from the adjusted values from this forecast.</p>
        ) : null}
        <div class="ranking__fields">
          <div class="field">
            <label class="field__label" for={`${base}-guardrail`}>Guardrail</label>
            <select id={`${base}-guardrail`} class="input" value={guardrail.name} onChange={(event) => {
              setGuardrailName(event.currentTarget.value);
              clear();
            }}>
              {guardrails.map(({ name }) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
        </div>
        <p class="breaking-point__hint">
          Each amount falls by 1% steps until an income reaches $0 or an expense doubles; returns fall by 0.1
          point to -10% and the cash interest rate to 0%. Amounts are compared by percent, rates by points.
        </p>
        <div class="ranking__ask">
          <button class="btn btn--small" type="button" disabled={running} onClick={() => { void rank(); }}>
            Rank assumptions
          </button>
          {running ? <button class="btn btn--small btn--quiet" type="button" onClick={stop}>Stop</button> : null}
          <p role="status">{statusLine(progress)}</p>
          {error ? <p role="alert" class="flip__error">{error}</p> : null}
        </div>
        {progress.state === 'breaks' ? (
          <p class="ranking__breaks" role="status">
            {progress.guardrail} already breaks in {progress.date} at the forecast values, so no assumption is ranked.
          </p>
        ) : null}
        {lists ? (
          <div class="ranking__lists">
            <RankingList title="Event amounts" rows={lists.amounts} guardrail={guardrail.name} />
            <RankingList title="Rates" rows={lists.rates} guardrail={guardrail.name} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function rowName(target: BreakingPointTarget): string {
  return target.kind === 'investmentReturn' ? `${target.name} (annual return)` : target.name;
}

// An assumption's first failure always has a distance.
function points(value: number | undefined): string {
  return `${value} ${value === 1 ? 'point' : 'points'}`;
}

function rowDetail({ target, answer }: RankingRow, guardrail: string): string {
  const planned = valueLabel(target.value, target.kind);
  if (!answer) return `Not ranked. ${target.notRanked ?? ''}`.trim();
  if (answer.outcome === 'firstFailure') {
    const breaks = `${guardrail} first breaks in ${answer.firstBreachDate}.`;
    const value = valueLabel(answer.value, target.kind);
    return target.kind === 'eventAmount'
      ? `Breaks at ${value}, ${answer.percent}% from the planned ${planned}. ${breaks}`
      : `Breaks at ${value}, ${points(answer.distance)} below the planned ${planned}. ${breaks}`;
  }
  if (answer.outcome === 'holdsThroughLimit') {
    return `Holds through ${valueLabel(answer.limit, target.kind)}, from the planned ${planned}.`;
  }
  return '';
}

function rowMeasure({ target, answer }: RankingRow): string {
  if (answer?.outcome !== 'firstFailure') return '';
  return target.kind === 'eventAmount' ? `${answer.percent}%` : points(answer.distance);
}

function RankingList({ title, rows, guardrail }: { title: string; rows: RankingRow[]; guardrail: string }) {
  if (rows.length === 0) return null;
  return (
    <div class="ranking__kind">
      <h4>{title}</h4>
      <ol class="ranking__list" aria-label={title}>
        {rows.map((row) => (
          <li key={row.target.id} class={row.answer?.outcome === 'firstFailure' ? undefined : 'is-unnumbered'}>
            <p class="ranking__row">
              <strong>{rowName(row.target)}</strong>
              {rowMeasure(row) ? <span class="ranking__measure">{rowMeasure(row)}</span> : null}
            </p>
            <p class="ranking__detail">{rowDetail(row, guardrail)}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
