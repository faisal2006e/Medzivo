import { useTranslation } from 'react-i18next';
import { BarList, ColumnChart } from '@/features/dashboard/charts';
import { useFormat } from '@/utils/format';
import { columnLabel, formatCell } from '../cells';
import { axisLabel, CHART_TONES, chartOf, inSentence, toNumber } from '../chart';
import type { ReportResultDto } from '../types';

/**
 * The picture a report asked for (docs/32 §4), drawn with the dashboard's own two charts, so a report
 * brings no charting library with it.
 *
 * The values are the report's own cells: quantities arrive as decimal strings and are turned into
 * floats here, which only decide how tall a bar is. What is written beside it is the cell as the table
 * writes it, so the chart never says a number the table does not.
 */
export function ReportChartView({
  result,
  as: Heading = 'h2',
}: {
  result: ReportResultDto;
  as?: 'h2' | 'h3';
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const chart = chartOf(result);
  if (chart === null) return null;

  const { label, measured, detail, rows } = chart;
  const first = measured[0]!;
  const title = t('reports.viewer.chartOf', {
    value: measured.map(columnLabel).join(', '),
    label: inSentence(columnLabel(label)),
  });

  return (
    <section>
      <Heading className="mb-3 flex flex-wrap items-baseline gap-x-3 text-sm font-medium text-graphite-800">
        {title}
        {chart.cutTo !== null ? (
          <span className="text-xs font-normal text-graphite-500">
            {t('reports.viewer.firstOf', {
              shown: chart.cutTo,
              total: format.number(result.rows.length),
            })}
          </span>
        ) : null}
      </Heading>
      {chart.kind === 'bars' ? (
        <div className="max-w-2xl">
          <BarList
            label={title}
            items={rows.map((row, index) => ({
              key: `${index}`,
              label:
                formatCell(label.type, row[label.key], label.vocabulary, format) ||
                t('reports.viewer.noLabel'),
              hint: detail
                ? formatCell(detail.type, row[detail.key], detail.vocabulary, format)
                : undefined,
              value: toNumber(row[first.key]),
              display: formatCell(first.type, row[first.key] ?? 0, first.vocabulary, format),
            }))}
          />
        </div>
      ) : (
        <div className={widthOf(rows.length)}>
          <ColumnChart
            points={rows.map((row, index) => ({
              key: `${index}`,
              label: axisLabel(label, row[label.key], format),
              values: measured.map((column) => toNumber(row[column.key])),
            }))}
            series={measured.map((column, index) => ({
              name: columnLabel(column),
              tone: CHART_TONES[index % CHART_TONES.length]!,
            }))}
            formatValue={(value) => formatCell(first.type, value, first.vocabulary, format)}
            // Counting things, a gridline at a half is a line nothing can reach.
            formatAxis={(value) =>
              first.type === 'number' && !Number.isInteger(value) ? '' : format.number(value)
            }
            caption={title}
          />
        </div>
      )}
    </section>
  );
}

/** A few columns stretched over a whole page stop looking like columns. */
function widthOf(points: number): string {
  if (points <= 6) return 'max-w-md';
  return points <= 14 ? 'max-w-2xl' : '';
}
