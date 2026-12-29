import { gridFormat, type Column } from '@medicore/data-grid';
import { escapeHtml } from './escapeHtml';

/**
 * The browser-print document for a table of rows — one builder for both print
 * paths (the export hooks' hidden iframe and the export modal's print window),
 * which had each concatenated their own unescaped HTML (G-8).
 */

export interface PrintDocumentInput {
  title: string;
  headers: readonly string[];
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
  orientation?: 'portrait' | 'landscape';
  /**
   * `frame`: printed from a hidden iframe (no page margin of its own).
   * `window`: shown in a new window first, then printed.
   */
  layout?: 'frame' | 'window';
}

export function buildPrintDocument({
  title,
  headers,
  rows,
  orientation = 'portrait',
  layout = 'frame',
}: PrintDocumentInput): string {
  // Only the two keywords ever reach the stylesheet.
  const pageOrientation = orientation === 'landscape' ? 'landscape' : 'portrait';
  const safeTitle = escapeHtml(title);
  const head = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const body = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
    .join('');

  const styles =
    layout === 'frame'
      ? `
    @page { size: ${pageOrientation}; margin: 10mm; }
    body { font-family: Arial, sans-serif; margin: 0; font-size: 10px; }
    h1 { text-align: center; margin: 0 0 12px; font-size: 16px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #ddd; padding: 4px 6px; text-align: left; }
    th { background-color: #f5f5f5; font-weight: bold; }
    tr:nth-child(even) { background-color: #fafafa; }`
      : `
    body { font-family: Arial, sans-serif; margin: 20px; font-size: 10px; }
    h1 { text-align: center; margin-bottom: 20px; font-size: 16px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #ddd; padding: 4px 6px; text-align: left; }
    th { background-color: #f5f5f5; font-weight: bold; }
    tr:nth-child(even) { background-color: #fafafa; }
    @media print { body { margin: 0; } h1 { margin-top: 0; } }`;

  // The print document is a separate page: the app's theme tokens do not
  // exist there, so its few colours stay literal.
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${safeTitle}</title>
  <style>${styles}
  </style>
</head>
<body>
  <h1>${safeTitle}</h1>
  <table>
    <thead>
      <tr>${head}</tr>
    </thead>
    <tbody>
      ${body}
    </tbody>
  </table>
</body>
</html>`;
}

/**
 * The printable text of one cell: the column's own words, booleans as Yes/No, a date in full in the
 * host's format, as the files have it (a phone's list may leave out the year), string or number output of
 * the column's renderer, otherwise the value as it is. Escaping happens in buildPrintDocument.
 */
export function printCellText(column: Pick<Column, 'dataType' | 'cellRenderer' | 'exportText'>, value: unknown, row: unknown): string {
  if (column.exportText) {
    return value === null || value === undefined ? '' : column.exportText(value, row);
  }
  if (column.dataType === 'boolean') {
    if (value === null || value === undefined) return '';
    return value === 1 || value === true || value === 'true' ? 'Yes' : 'No';
  }
  if (value && column.dataType === 'datetime') return gridFormat().dateTime(value);
  if (value && column.dataType === 'date') return gridFormat().date(value);
  if (column.cellRenderer) {
    const rendered = column.cellRenderer(value, row);
    if (typeof rendered === 'string' || typeof rendered === 'number') return String(rendered);
    return String(value ?? '');
  }
  return String(value ?? '');
}
