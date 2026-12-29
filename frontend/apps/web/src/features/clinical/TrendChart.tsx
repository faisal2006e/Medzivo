import { useId, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormat } from '@/utils/format';

export interface TrendSeries {
  label: string;
  tone: 'pen' | 'graphite';
  points: { at: string; value: number }[];
}

const STROKE = { pen: 'text-pen-600', graphite: 'text-graphite-500' } as const;
const WIDTH = 320;
const HEIGHT = 120;
const PAD = { top: 12, right: 40, bottom: 20, left: 34 };
const iso = (time: number) => new Date(time).toISOString();

/**
 * One measurement over time: a thin line per series, its last figure beside its end, and the figure
 * under the pointer. Only figures that were recorded are drawn; nothing here says whether they are
 * good or bad — that is the clinician's to say (spec §6).
 */
export function TrendChart({
  title,
  unit,
  series,
  low,
  high,
}: {
  title: string;
  unit: string;
  series: TrendSeries[];
  /** The laboratory's own reference range, drawn as a band, when there is one. */
  low?: number | null;
  high?: number | null;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const titleId = useId();
  const [near, setNear] = useState<number | null>(null);

  const drawn = series
    .map((one) => ({
      ...one,
      points: one.points
        .map((point) => ({ x: Date.parse(point.at), y: point.value, at: point.at }))
        .toSorted((a, b) => a.x - b.x),
    }))
    .filter((one) => one.points.length > 0);
  const all = drawn.flatMap((one) => one.points);
  if (all.length === 0) return null;

  const times = [...new Set(all.map((point) => point.x))].toSorted((a, b) => a - b);
  const [x0, x1] = [times[0]!, times.at(-1)!];
  const values = [
    ...all.map((point) => point.y),
    ...(typeof low === 'number' ? [low] : []),
    ...(typeof high === 'number' ? [high] : []),
  ];
  const least = Math.min(...values);
  const most = Math.max(...values);
  const slack = (most - least || Math.abs(most) * 0.1 || 1) * 0.12;
  const [y0, y1] = [least - slack, most + slack];
  const x = (time: number) =>
    x1 === x0
      ? (PAD.left + WIDTH - PAD.right) / 2
      : PAD.left + ((time - x0) / (x1 - x0)) * (WIDTH - PAD.left - PAD.right);
  const y = (value: number) =>
    PAD.top + ((y1 - value) / (y1 - y0)) * (HEIGHT - PAD.top - PAD.bottom);
  // Readings of one day are told apart by the hour, not by the same date twice.

  const sameDay = x0 !== x1 && format.dayOf(iso(x0)) === format.dayOf(iso(x1));
  const when = (time: number) => (sameDay ? format.time(iso(time)) : format.shortDate(iso(time)));
  const say = (value: number) => format.number(value, { decimals: Number.isInteger(value) ? 0 : 1 });

  const follow = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * WIDTH;
    setNear(times.reduce((best, time) => (Math.abs(x(time) - at) < Math.abs(x(best) - at) ? time : best)));
  };
  const shown = near === null ? [] : drawn.flatMap((one) => {
    const point = one.points.findLast((entry) => entry.x === near);
    return point ? [{ label: one.label, tone: one.tone, ...point }] : [];
  });

  return (
    <figure className="min-w-0">
      <figcaption id={titleId} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-medium text-ink">
          {title} <span className="font-normal text-graphite-500">{unit}</span>
        </span>
        <span className="text-xs text-graphite-500" aria-live="polite">
          {shown.length > 0
            ? `${shown.map((point) => (drawn.length > 1 ? `${point.label} ${say(point.y)}` : say(point.y))).join(' · ')} · ${format.dateTime(shown[0]!.at)}`
            : t('clinical.readings', { count: times.length })}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="img"
        aria-labelledby={titleId}
        className="mt-1 w-full touch-pan-y"
        onPointerMove={follow}
        onPointerLeave={() => setNear(null)}
      >
        {typeof low === 'number' && typeof high === 'number' ? (
          <rect
            x={PAD.left}
            width={WIDTH - PAD.left - PAD.right}
            y={y(high)}
            height={Math.max(1, y(low) - y(high))}
            className="fill-graphite-100"
          />
        ) : null}
        {[least, most].map((value, index) =>
          index === 1 && most === least ? null : (
            <g key={index}>
              <line
                x1={PAD.left}
                x2={WIDTH - PAD.right}
                y1={y(value)}
                y2={y(value)}
                className="stroke-rule"
              />
              <text
                x={PAD.left - 6}
                y={y(value) + 3}
                textAnchor="end"
                className="fill-graphite-500 text-2xs"
              >
                {say(value)}
              </text>
            </g>
          ),
        )}
        {near !== null ? (
          <line x1={x(near)} x2={x(near)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="stroke-rule-strong" />
        ) : null}
        {drawn.map((one) => {
          const last = one.points.at(-1)!;
          return (
            <g key={one.label} className={STROKE[one.tone]}>
              <polyline
                points={one.points.map((point) => `${x(point.x)},${y(point.y)}`).join(' ')}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <circle cx={x(last.x)} cy={y(last.y)} r={4} fill="currentColor" className="stroke-surface" strokeWidth={2} />
              {shown
                .filter((point) => point.label === one.label)
                .map((point) => (
                  <circle key={point.x} cx={x(point.x)} cy={y(point.y)} r={4} fill="currentColor" className="stroke-surface" strokeWidth={2} />
                ))}
              <text x={x(last.x) + 8} y={y(last.y) + 3.5} className="fill-ink text-2xs font-semibold">
                {say(last.y)}
              </text>
            </g>
          );
        })}
        <text x={PAD.left} y={HEIGHT - 5} className="fill-graphite-500 text-2xs">
          {when(x0)}
        </text>
        {x1 === x0 ? null : (
          <text x={WIDTH - PAD.right} y={HEIGHT - 5} textAnchor="end" className="fill-graphite-500 text-2xs">
            {when(x1)}
          </text>
        )}
      </svg>
      {drawn.length > 1 ? (
        <ul className="mt-1 flex gap-3 text-xs text-graphite-600">
          {drawn.map((one) => (
            <li key={one.label} className="flex items-center gap-1.5">
              <span className={`h-0.5 w-3 rounded-full bg-current ${STROKE[one.tone]}`} />
              {one.label}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
