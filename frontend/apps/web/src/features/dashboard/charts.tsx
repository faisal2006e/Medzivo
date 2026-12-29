import { useEffect, useId, useRef, useState } from 'react';
import { isRtl } from '@/i18n';

/** The width a chart has to draw in, followed as the window (or the sidebar) changes it. */
function useWidth(fallback = 640) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * The charts of the dashboard and the reports, drawn in-house as SVG and HTML: two
 * shapes do not need a chart library. Each one also carries its numbers
 * as a table for a screen reader, and every bar says its value on hover.
 * Values arrive as decimal strings; floats are fine here: they only decide
 * how tall a bar is, never what a figure says.
 */

export type SeriesTone = 'pen' | 'plum' | 'mark' | 'flag' | 'graphite';

const FILL: Record<SeriesTone, string> = {
  pen: 'fill-pen-500',
  plum: 'fill-plum-500',
  mark: 'fill-mark-500',
  flag: 'fill-flag-400',
  graphite: 'fill-graphite-300',
};

const SWATCH: Record<SeriesTone, string> = {
  pen: 'bg-pen-500',
  plum: 'bg-plum-500',
  mark: 'bg-mark-500',
  flag: 'bg-flag-400',
  graphite: 'bg-graphite-300',
};

/** A bar with words on it: pale enough to read through. */
const TINT: Record<SeriesTone, string> = {
  pen: 'bg-pen-100',
  plum: 'bg-plum-100',
  mark: 'bg-mark-100',
  flag: 'bg-flag-100',
  graphite: 'bg-graphite-100',
};

export interface ChartSeries {
  name: string;
  tone: SeriesTone;
}

export interface ColumnPoint {
  key: string;
  /** Under the column: "14 Sep", "Sep". */
  label: string;
  /** One value per series. */
  values: number[];
}

const HEIGHT = 200;
const AXIS = 28;
/** Room for the axis figures: three digits, or more where the figures are longer. */
const LEFT = 36;
/** The widest a column gets, in px. */
const WIDEST = 48;
const PER_CHARACTER = 6.4;
const TOP = 8;

/** A nice round step for about four gridlines between 0 and `max`. */
function niceStep(max: number, whole: boolean): number {
  if (max <= 0) return 1;
  // Three patients are drawn on lines at 1, 2 and 3, never at 0.5.
  if (whole && max < 4) return 1;
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10]
    .map((m) => m * power)
    .find((candidate) => candidate >= rough && (!whole || Number.isInteger(candidate)));
  return step ?? 10 * power;
}

/**
 * Columns over time — one series, or two side by side (sales against
 * purchases). Negative values hang below the line: a day of refunds is not
 * drawn as a day of nothing.
 */
export function ColumnChart({
  points,
  series,
  formatValue,
  formatAxis = formatValue,
  caption,
}: {
  points: ColumnPoint[];
  series: ChartSeries[];
  /** A value in full: the tooltips and the table. */
  formatValue: (value: number) => string;
  /** A gridline's figure, rounder. */
  formatAxis?: (value: number) => string;
  caption: string;
}) {
  const id = useId();
  const [frame, available] = useWidth();
  const values = points.flatMap((point) => point.values);
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const step = niceStep(Math.max(top, -bottom), values.every(Number.isInteger));
  const high = Math.ceil(top / step) * step || step;
  const low = Math.floor(bottom / step) * step;
  const ticks: number[] = [];
  for (let tick = low; tick <= high + step / 2; tick += step) ticks.push(tick);
  const left = Math.max(
    LEFT,
    Math.ceil(Math.max(...ticks.map((tick) => formatAxis(tick).length)) * PER_CHARACTER) + 8,
  );
  // Columns share the width they have; below 8px each the chart scrolls instead of squeezing.
  const slot = Math.max(8, (available - left - 8) / Math.max(points.length, 1));
  const width = Math.max(available, left + slot * points.length + 8);
  const plot = HEIGHT - TOP - AXIS;
  const y = (value: number) => TOP + ((high - value) / (high - low)) * plot;
  // Labels no closer than about 56px: every day of a month would be a smear.
  const labelEvery = Math.max(1, Math.ceil(56 / slot));
  // Few points on a wide chart are still columns, not blocks: each stands in the middle of its place.
  const barWidth = Math.min(
    WIDEST,
    Math.max(3, (slot - Math.min(3, slot * 0.15) * 2) / series.length),
  );
  const inset = (slot - barWidth * series.length) / 2;
  // Where it scrolls it starts at its end: the latest days are what one looks for.
  useEffect(() => {
    const box = frame.current;
    box?.scrollTo?.({ left: isRtl() ? -box.scrollWidth : box.scrollWidth });
  }, [frame, width]);

  return (
    <figure className="min-w-0">
      <div ref={frame} className="relative overflow-x-auto">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          className="block"
          // An inline chart is one image to a screen reader (its numbers are in the table below);
          // an <img> could not draw it.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          role="img"
          aria-labelledby={`${id}-caption`}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width}
                y1={y(tick)}
                y2={y(tick)}
                className={tick === 0 ? 'stroke-graphite-300' : 'stroke-rule-subtle'}
                strokeWidth={1}
              />
              <text
                x={left - 6}
                y={y(tick)}
                dy="0.32em"
                textAnchor="end"
                className="fill-graphite-500 text-2xs tabular-nums"
              >
                {formatAxis(tick)}
              </text>
            </g>
          ))}
          {points.map((point, index) => {
            const x = left + index * slot + inset;
            return (
              <g key={point.key}>
                {point.values.map((value, seriesIndex) => {
                  const tone = series[seriesIndex]?.tone ?? 'pen';
                  const from = y(Math.max(0, value));
                  const to = y(Math.min(0, value));
                  return (
                    <rect
                      key={seriesIndex}
                      x={x + seriesIndex * barWidth}
                      y={from}
                      width={Math.max(1, barWidth - 1)}
                      height={Math.max(value === 0 ? 0 : 1, to - from)}
                      rx={1}
                      className={`${FILL[tone]} ${value < 0 ? 'opacity-60' : ''}`}
                    >
                      <title>{`${point.label} · ${series[seriesIndex]?.name ?? ''}: ${formatValue(value)}`}</title>
                    </rect>
                  );
                })}
                {index % labelEvery === 0 ? (
                  <text
                    x={x + (slot - inset * 2) / 2}
                    y={HEIGHT - AXIS + 16}
                    textAnchor="middle"
                    className="fill-graphite-500 text-2xs"
                  >
                    {point.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption
        id={`${id}-caption`}
        className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-graphite-500"
      >
        <span className="sr-only">{caption}</span>
        {series.length > 1
          ? series.map((item) => (
              <span key={item.name} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={`size-2.5 rounded-sm ${SWATCH[item.tone]}`} />
                {item.name}
              </span>
            ))
          : null}
      </figcaption>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{caption}</th>
            {series.map((item) => (
              <th key={item.name} scope="col">
                {item.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.key}>
              <th scope="row">{point.label}</th>
              {point.values.map((value, index) => (
                <td key={index}>{formatValue(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export interface BarItem {
  key: string;
  label: string;
  hint?: string;
  value: number;
  /** The figure written beside the bar. */
  display: string;
}

/** Ranked horizontal bars, each behind its own name, as a list a screen reader reads as one. */
export function BarList({
  items,
  tone = 'pen',
  label,
}: {
  items: BarItem[];
  tone?: SeriesTone;
  label: string;
}) {
  const max = Math.max(0, ...items.map((item) => item.value));
  return (
    <ol aria-label={label} className="space-y-1">
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-3 text-sm">
          <span className="relative min-w-0 flex-1 px-2 py-1">
            <span
              aria-hidden
              className={`absolute inset-y-0 start-0 rounded-sm ${TINT[tone]}`}
              // A sliver for a small share; nothing at all for nothing.
              style={{
                width: `${max > 0 && item.value > 0 ? Math.max(2, (item.value / max) * 100) : 0}%`,
              }}
            />
            <span className="relative block truncate text-ink">
              {item.label}
              {item.hint ? (
                <span className="ms-1.5 text-xs text-graphite-600">{item.hint}</span>
              ) : null}
            </span>
          </span>
          <span className="shrink-0 text-ink tabular-nums">{item.display}</span>
        </li>
      ))}
    </ol>
  );
}
