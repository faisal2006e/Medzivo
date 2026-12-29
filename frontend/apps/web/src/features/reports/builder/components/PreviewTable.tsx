import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Table, Td, Th } from '@/components/ui/Table';
import { useFormat } from '@/utils/format';
import { columnLabel, formatCell, isNumeric } from '../../cells';
import type { ReportResultDto } from '../../types';

const SHOWN = 50;

/**
 * The preview's rows (docs/32 §4): the report as it would be, in a plain table.
 *
 * Not the viewer's grid: a preview is read at a glance while a column is being argued with, and
 * loading the whole grid for twenty rows would be slower than the report it is previewing.
 */
export function PreviewTable({ result }: { result: ReportResultDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const columns = result.columns.filter((column) => !column.hidden);

  if (result.rows.length === 0) {
    return <p className="text-sm text-graphite-600">{t('reports.builder.nothingFound')}</p>;
  }

  const totalled = columns.some((column) => column.total && result.totals[column.key] != null);

  return (
    <div>
      <Card className="overflow-hidden">
        <Table label={t('reports.builder.preview')}>
          <thead>
            <tr>
              {columns.map((column) => (
                <Th key={column.key} end={isNumeric(column.type)}>
                  {columnLabel(column)}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody className={totalled ? '' : '[&>tr:last-child>td]:border-b-0'}>
            {result.rows.slice(0, SHOWN).map((row, index) => (
              <tr key={index}>
                {columns.map((column) => (
                  <Td key={column.key} end={isNumeric(column.type)} className="whitespace-nowrap">
                    {formatCell(column.type, row[column.key] ?? null, column.vocabulary, format)}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
          {totalled ? (
            <tfoot>
              <tr className="font-semibold">
                {columns.map((column, index) => (
                  <Td key={column.key} end={isNumeric(column.type)} className="border-b-0 whitespace-nowrap">
                    {column.total && result.totals[column.key] != null
                      ? formatCell(column.type, result.totals[column.key] ?? null, column.vocabulary, format)
                      : index === 0
                        ? t('reports.total')
                        : ''}
                  </Td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </Table>
      </Card>
      {result.rows.length > SHOWN ? (
        <p className="mt-2 text-xs text-graphite-500">
          {t('reports.viewer.firstOf', { shown: SHOWN, total: format.number(result.totalRows) })}
        </p>
      ) : null}
    </div>
  );
}
