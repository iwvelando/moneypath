import { useId, useMemo } from 'preact/hooks';
import type { GuardrailModel } from '../config/types';
import { monthIndex } from '../config/month';
import type { StartMonthOutcome, WorstTimingAnswer } from '../engine/types';
import { formatMoney, formatMoneyShort } from '../util/format';
import { CHART_HEIGHT, ChartAxes, plotOf, useChartWidth, useMonthCursor } from './chartParts';
import { extentOf, segments, valueScale, type Scale, type Series } from './chartScale';

const PAD = { top: 18, right: 24, bottom: 34, left: 72 };

interface Measure {
  label: string;
  of: (outcome: StartMonthOutcome) => number | null;
  /** Whole months rather than dollars. */
  months: boolean;
}

const IN_BREACH: Measure = { label: 'Months in breach', of: (o) => o.breachMonths, months: true };

/**
 * The figure that tells one start month from another. Every breach of an
 * investments-last with no amount has nothing left, and debt that never
 * clears has no months to spare, so those are read by how long they fail.
 */
function measureOf(answer: WorstTimingAnswer, definition: GuardrailModel | undefined): Measure {
  const breaks = answer.breaks.length > 0;
  if (answer.months[0]?.kind === 'debtFree') {
    return breaks ? IN_BREACH : { label: 'Months to spare', of: (o) => o.marginMonths ?? null, months: true };
  }
  if (breaks && definition?.kind === 'lasts' && definition.amount === null) return IN_BREACH;
  return { label: 'Margin', of: (o) => o.margin ?? null, months: false };
}

/** Months are counted whole, so a short axis has no ticks between them. */
function wholeTicks(scale: Scale): Scale {
  return { ...scale, ticks: scale.ticks.filter(Number.isInteger) };
}

/**
 * What a shock does to one guardrail by the month it starts in: one line, the
 * start months that break it tinted, and the worst one marked.
 */
export function StartMonthChart({ answer, definition }: { answer: WorstTimingAnswer; definition?: GuardrailModel }) {
  const { containerRef, width } = useChartWidth();
  const titleId = useId();
  const measure = useMemo(() => measureOf(answer, definition), [answer, definition]);
  const values: Series = useMemo(() => answer.months.map(measure.of), [answer, measure]);
  const dates = answer.months.map((m) => m.startDate);
  const count = dates.length;
  const scale = useMemo(() => {
    const extent = extentOf([values]);
    if (!extent) return null;
    return measure.months ? wholeTicks(valueScale(extent)) : valueScale(extent);
  }, [values, measure]);
  const plot = plotOf(width, PAD, count, scale);
  const { active, handlers } = useMonthCursor(count, plot);
  if (!scale) return null;

  const { plotHeight, plotWidth, x, y } = plot;
  const read = (value: number) => (measure.months ? String(value) : formatMoney(value));
  const first = monthIndex(answer.from) ?? 0;
  const at = (month: string) => (monthIndex(month) ?? first) - first;
  // Each start month is tinted across its own share of the axis.
  const half = count > 1 ? plotWidth / (count - 1) / 2 : 0;
  const left = (i: number) => Math.max(PAD.left, x(i) - half);
  const right = (i: number) => Math.min(PAD.left + plotWidth, x(i) + half);
  const worst = at(answer.worst);
  const worstValue = values[worst] ?? null;
  const chosen = active === null ? null : (answer.months[active] ?? null);
  const value = active === null ? null : (values[active] ?? null);
  const verb = chosen?.result === 'breaks' ? 'breaks' : 'holds';

  return (
    <div class="chart" ref={containerRef}>
      <ul class="chart__legend">
        <li>
          <span class="chart__swatch chart__swatch--total" aria-hidden="true" />
          {measure.label}
        </li>
        {answer.breaks.length > 0 ? (
          <li>
            <span class="chart__swatch chart__swatch--danger" aria-hidden="true" />
            Breaks
          </li>
        ) : null}
        <li>
          <span class="chart__swatch chart__swatch--worst" aria-hidden="true" />
          Worst
        </li>
      </ul>
      <div class="chart__frame">
        <svg
          class="chart__svg"
          viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
          width={width}
          height={CHART_HEIGHT}
          role="img"
          aria-labelledby={titleId}
          {...handlers}
        >
          <title id={titleId}>
            {`${measure.label} of ${answer.guardrail} by the month ${answer.shock} starts, ${answer.from} to ${answer.to}. Use the arrow keys to read individual months.`}
          </title>
          <g aria-hidden="true">
            {answer.breaks.map((span) => (
              <rect
                key={span.from}
                class="chart__danger"
                x={left(at(span.from))}
                y={PAD.top}
                width={Math.max(1.5, right(at(span.to)) - left(at(span.from)))}
                height={plotHeight}
              />
            ))}
          </g>
          <ChartAxes plot={plot} scale={scale} dates={dates} format={measure.months ? String : formatMoneyShort} />
          {segments(values).map((segment, i) => (
            <polyline
              key={i}
              class="chart__line chart__line--total"
              points={segment.map((point) => `${x(point.index)},${y(point.value)}`).join(' ')}
            />
          ))}
          <g aria-hidden="true">
            {worstValue === null ? null : (
              <circle class="chart__dot chart__dot--worst" cx={x(worst)} cy={y(worstValue)} r={5} />
            )}
          </g>
          {active !== null ? (
            <g class="chart__cursor" aria-hidden="true">
              <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={PAD.top + plotHeight} />
              {value !== null ? <circle class="chart__dot chart__dot--total" cx={x(active)} cy={y(value)} r={4} /> : null}
            </g>
          ) : null}
        </svg>
        {active !== null && chosen ? (
          <div
            class="chart__tooltip"
            style={{
              left: `${(x(active) / width) * 100}%`,
              transform: x(active) > width * 0.6 ? 'translateX(-100%) translateX(-12px)' : 'translateX(12px)',
            }}
          >
            <p class="chart__tooltip-date">Starts {chosen.startDate}</p>
            <p>{verb === 'breaks' ? 'Breaks' : 'Holds'}</p>
            <p>
              {measure.label} <strong>{value === null ? '—' : read(value)}</strong>
            </p>
          </div>
        ) : null}
      </div>
      <p class="visually-hidden" role="status" aria-live="polite">
        {chosen
          ? `Starts ${chosen.startDate}: ${verb}, ${measure.label.toLowerCase()} ${value === null ? 'no value' : read(value)}`
          : ''}
      </p>
    </div>
  );
}
