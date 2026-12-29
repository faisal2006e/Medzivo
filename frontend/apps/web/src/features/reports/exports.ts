import { printHtml } from '@/features/printing/printHtml';
import { reportName, toExportShape, toReportTable } from './cells';
import type { ReportResultDto } from './types';

/**
 * A report as a file or on paper. Always from an EXPORT run (`POST
 * /reports/{id}/export`): the server checks Report.Export, takes the higher row
 * cap and writes its own audit entry — the screen's rows are never re-used, so
 * a file cannot be more than its maker was allowed.
 *
 * The export stack (jsPDF, SheetJS) loads on demand, as the grids' does.
 */

export type ReportFileKind = 'excel' | 'pdf' | 'print';

export interface ReportFile {
  result: ReportResultDto;
  /** "Daily sales" + the choices, already in words. */
  subtitle: string;
  totalLabel: string;
}

const filename = (result: ReportResultDto) =>
  `${result.report.id}-${result.generatedAt.slice(0, 10)}`;

const orientation = (result: ReportResultDto) =>
  result.columns.filter((column) => !column.hidden).length > 6 ? 'landscape' : 'portrait';

export async function saveReport(
  kind: ReportFileKind,
  { result, subtitle, totalLabel }: ReportFile,
) {
  const numbers = kind === 'excel';
  const table = toReportTable(result.columns, result.rows, result.totals, { numbers, totalLabel });
  const title = reportName(result.report);

  if (kind === 'print') {
    const { buildPrintDocument } = await import('@medicore/data-export');
    const rows = table.totals ? [...table.rows, table.totals] : table.rows;
    await printHtml(
      buildPrintDocument({
        title: subtitle ? `${title} — ${subtitle}` : title,
        headers: table.headers,
        rows,
        orientation: orientation(result),
      }),
    );
    return;
  }

  const formats = await import('@medicore/data-export/formats');
  const { columns, data } = toExportShape(table, result.columns, numbers);
  if (kind === 'excel') {
    formats.exportToExcel(data, filename(result), columns);
  } else {
    formats.exportToPDF(data, filename(result), columns, {
      title,
      subtitle,
      orientation: orientation(result),
      includeDate: true,
    });
  }
}
