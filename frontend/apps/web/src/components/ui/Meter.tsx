import type { Tone } from './Badge';

const FILL: Record<Tone, string> = {
  neutral: 'bg-graphite-400',
  pen: 'bg-pen-500',
  flag: 'bg-flag-400',
  strike: 'bg-strike-500',
  mark: 'bg-mark-500',
  ink: 'bg-graphite-700',
};

export interface MeterProps {
  /** 0–100. Clamped, because a percentage computed from live data can exceed it. */
  value: number;
  tone?: Tone;
  label?: string;
  className?: string;
}

/**
 * A horizontal proportion bar. A native <meter> carries the value for assistive
 * technology; the drawn bar is decoration, because a native meter cannot be
 * styled the same in every browser.
 */
export function Meter({ value, tone = 'pen', label, className = '' }: MeterProps) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className={`relative h-1.5 w-full overflow-hidden rounded-sm bg-graphite-100 ${className}`}>
      <meter
        className="sr-only"
        min={0}
        max={100}
        value={Math.round(pct)}
        {...(label ? { 'aria-label': label } : {})}
      >
        {Math.round(pct)}%
      </meter>
      <div aria-hidden className={`h-full ${FILL[tone]}`} style={{ width: `${pct}%` }} />
    </div>
  );
}
