import { useId, useState } from 'preact/hooks';
import type { ForecastResults, GuardrailResult, KeyFigureMetrics, ShockResult } from '../engine/types';
import { pathHasBalance } from './balance';
import { Chart } from './Chart';
import { OutcomeText } from './Guardrails';
import { MoneyCell } from './KeyFigures';
import { ScenarioSample } from './scenarioStyle';

/** What the effects that reach nothing on a path say, in words; null when every effect reaches something. */
export function unreachedText(shock: ShockResult, effects: number | undefined): string | null {
  const unreached = shock.unreached ?? [];
  if (unreached.length === 0) return null;
  if (effects !== undefined && unreached.length === effects) {
    return effects === 1 ? 'Its effect names nothing on this path.' : 'Its effects name nothing on this path.';
  }
  const numbers = unreached.map((j) => String(j + 1));
  const list = numbers.length === 1 ? numbers[0] : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`;
  return `${numbers.length === 1 ? 'Effect' : 'Effects'} ${list} ${numbers.length === 1 ? 'names' : 'name'} nothing on this path.`;
}

interface Row {
  name: string;
  note: string | null;
  keyFigures: KeyFigureMetrics | null | undefined;
  guardrails: GuardrailResult[] | null | undefined;
}

interface ShocksProps {
  /** The run's results, in the reading being shown. */
  results: ForecastResults;
  /** The scenario's position in the results. */
  scenario: number;
  /** How many effects each of the plan's shocks has, in its order, when known. */
  effectCounts?: readonly number[];
  /** Whether the results are read in today's dollars. */
  todaysDollars?: boolean;
  /** Whether a shock of the plan has an inflation change. */
  changesInflation?: boolean;
}

/**
 * What each of the plan's shocks does to one scenario: the scenario as it is,
 * then a row per shock with its figures and guardrails, and the difference a
 * chosen shock makes over time. Every figure is the engine's. Left out when
 * the plan has no shocks.
 */
export function Shocks({ results, scenario, effectCounts = [], todaysDollars = false, changesInflation = false }: ShocksProps) {
  const base = useId();
  const [chosen, setChosen] = useState(0);
  const metrics = results.metrics[scenario];
  const shocks = metrics?.shocks ?? [];
  if (shocks.length === 0) return null;
  const scenarioName = results.scenarios[scenario] ?? '';
  const shown = chosen < shocks.length ? chosen : 0;
  const shock = shocks[shown]!;
  const columns = (metrics?.guardrails ?? []).map((result) => result.name);
  const netWorth = pathHasBalance(results.rows, scenario);

  const rows: Row[] = [
    { name: 'As it is', note: null, keyFigures: metrics?.keyFigures, guardrails: metrics?.guardrails },
    ...shocks.map((s, i) => ({ name: s.name, note: unreachedText(s, effectCounts[i]), keyFigures: s.keyFigures, guardrails: s.guardrails })),
  ];

  return (
    <section class="shocks">
      <div class="results__section-heading">
        <h3>Shocks</h3>
        <p>
          {scenarioName} as it is, and again with each shock of the plan laid over it. The guardrails are the same on
          every row, and nothing here changes the plan.
          {todaysDollars && changesInflation
            ? ' In today’s dollars, a shock with an inflation change is read at its own prices, not the plan’s.'
            : null}
        </p>
      </div>
      <div class="figures__wrap">
        <table class="figures-table guardrails-table shocks-table" role="table">
          <caption class="visually-hidden">What each shock does to {scenarioName}</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">
                Path
              </th>
              <th role="columnheader" scope="col" class="numeric">
                Lowest cash
              </th>
              <th role="columnheader" scope="col" class="numeric">
                Ending total
              </th>
              {netWorth ? (
                <th role="columnheader" scope="col" class="numeric">
                  Ending net worth
                </th>
              ) : null}
              {columns.map((column, i) => (
                <th key={i} role="columnheader" scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((row, r) => (
              <tr key={r} role="row" class="figures-table__row">
                <th role="rowheader" scope="row">
                  <span class="figures-table__scenario">
                    {r === 0 ? <ScenarioSample index={scenario} /> : null}
                    <span>{row.name}</span>
                  </span>
                  {row.note ? <span class="shocks__note"> {row.note}</span> : null}
                </th>
                <MoneyCell
                  label="Lowest cash"
                  value={row.keyFigures?.lowestCash}
                  detail={row.keyFigures ? `in ${row.keyFigures.lowestCashDate}` : undefined}
                />
                <MoneyCell label="Ending total" value={row.keyFigures?.endingTotal} />
                {netWorth ? <MoneyCell label="Ending net worth" value={row.keyFigures?.endingNetWorth} /> : null}
                {columns.map((column, i) => {
                  const result = row.guardrails?.[i];
                  return (
                    <td key={i} role="cell">
                      <span class="figures-table__label" aria-hidden="true">
                        {column}
                      </span>{' '}
                      {result ? <OutcomeText result={result} index={i} /> : <span>—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="results__projection">
        <div class="difference__pickers">
          <label for={`${base}-shock`}>
            <span>Difference with</span>
            <select
              id={`${base}-shock`}
              class="input"
              value={String(shown)}
              onChange={(event) => setChosen(Number((event.currentTarget as HTMLSelectElement).value))}
            >
              {shocks.map((s, i) => (
                <option key={i} value={String(i)}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p class="difference__reading">
          Below zero, {scenarioName} is worse off with {shock.name} than without it; above zero, better off.
        </p>
        <Chart
          dates={results.rows.map((row) => row.date)}
          liquid={shock.cash.difference}
          total={shock.total.difference}
          netWorth={netWorth ? shock.netWorth.difference : undefined}
          scenarioName={shock.name}
          subject={`of ${scenarioName} with ${shock.name} minus as it is`}
        />
      </div>
    </section>
  );
}

/**
 * One row per scenario and one column per shock: whether the shock breaks a
 * guardrail there, and which. Left out when the plan has no shocks.
 */
export function ShockOverview({ results }: { results: ForecastResults }) {
  const names = (results.metrics.find((m) => (m?.shocks ?? []).length > 0)?.shocks ?? []).map((s) => s.name);
  if (names.length === 0) return null;
  return (
    <section class="shocks">
      <div class="results__section-heading">
        <h3>Shocks</h3>
        <p>Which guardrails each shock of the plan breaks on each scenario. Open a scenario for its figures.</p>
      </div>
      <div class="figures__wrap">
        <table class="figures-table guardrails-table shocks-table" role="table">
          <caption class="visually-hidden">The guardrails each shock breaks on each scenario</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">
                Scenario
              </th>
              {names.map((name, i) => (
                <th key={i} role="columnheader" scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {results.scenarios.map((scenario, s) => (
              <tr key={s} role="row" class="figures-table__row">
                <th role="rowheader" scope="row">
                  <span class="figures-table__scenario">
                    <ScenarioSample index={s} />
                    <span>{scenario}</span>
                  </span>
                </th>
                {names.map((name, i) => {
                  const shock = results.metrics[s]?.shocks?.[i];
                  const broken = (shock?.guardrails ?? []).filter((g) => g.result === 'breaks').map((g) => g.name);
                  return (
                    <td key={i} role="cell">
                      <span class="figures-table__label" aria-hidden="true">
                        {name}
                      </span>{' '}
                      {!shock ? (
                        <span>—</span>
                      ) : broken.length > 0 ? (
                        <span class="guardrails__outcome is-negative">Breaks {broken.join(', ')}</span>
                      ) : (shock.guardrails ?? []).length > 0 ? (
                        <span class="guardrails__outcome is-positive">No guardrail breaks</span>
                      ) : (
                        <span>No guardrails to break</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
