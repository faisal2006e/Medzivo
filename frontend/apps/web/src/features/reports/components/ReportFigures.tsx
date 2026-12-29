import { figureLabel, formatCell } from '../cells';
import type { ReportFigureDto } from '../types';

/** A figure worth a second look says so in its own ink; the word above it says what it is. */
function inkOf(figure: ReportFigureDto): string {
  if (figure.tone === 'negative') return 'text-strike-700';
  if (figure.tone === 'warning') return 'text-flag-700';
  return 'text-ink';
}

/**
 * The figures of a report, over its whole result: words and numbers, set apart by space alone. One
 * with no value (an average of nothing) is left out, because there is nothing to read in it.
 */
export function ReportFigures({ figures }: { figures: ReportFigureDto[] }) {
  const shown = figures
    .map((figure) => ({ figure, value: formatCell(figure.type, figure.value) }))
    .filter(({ value }) => value !== '');
  if (shown.length === 0) return null;

  return (
    <dl className="flex flex-wrap gap-x-12 gap-y-4">
      {shown.map(({ figure, value }) => (
        <div key={figure.key} className="min-w-0">
          <dt className="text-sm text-graphite-600">{figureLabel(figure)}</dt>
          <dd className={`mt-0.5 text-xl font-semibold break-words tabular-nums ${inkOf(figure)}`}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
