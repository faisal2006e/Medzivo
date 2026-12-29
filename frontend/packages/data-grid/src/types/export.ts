import type { Column } from './grid';

/**
 * PDF options, defined here rather than in `@medicore/data-export`.
 *
 * The grid's own toolbar can trigger an export, so it needs this type — but the
 * grid must not depend on the export package (the dependency runs the other
 * way, so the grid stays usable without a PDF stack). Carried over verbatim
 * from BackOffice-Web's gridUtils so the ported export code needs no change.
 */
export interface PDFExportOptions {
  title?: string;
  subtitle?: string;
  orientation?: 'portrait' | 'landscape';
  pageSize?: 'a4' | 'letter' | 'legal' | 'a3' | 'a5';
  includeDate?: boolean;
  headerColor?: string;
  alternateRowColor?: string;
  /** Show every column at full width; the result may be a very wide PDF. */
  showFullValues?: boolean;
  /**
   * Leading columns repeated on every horizontal page when the table is too wide
   * for one page — pivot reports with many date columns, typically. The remaining
   * columns are split into page-width chunks, each starting a new page with these
   * identity columns on the left, so a reader can always tell which row a cell
   * belongs to. Default 0 squeeze-scales everything onto one page instead.
   */
  repeatColumns?: number;
}

/**
 * Export implementations, supplied by the host.
 *
 * `@medicore/data-export` provides these; a host that does not need the grid's
 * built-in export buttons simply omits them and the buttons do not render.
 */
export interface GridExporters {
  toPDF(data: unknown[], filename: string, columns: Column[], options?: PDFExportOptions): void;
  toCSV(data: unknown[], filename: string, columns: Column[]): void;
}
