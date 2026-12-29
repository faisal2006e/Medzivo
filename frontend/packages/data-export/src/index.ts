/**
 * @medicore/data-export — public surface.
 *
 * What an export does is unchanged from BackOffice-Web / NSS: the same choices,
 * the same progress messages, the same four outputs. How the dialog looks is
 * Medzivo's own (frontend/DESIGN.md, ./controls). On the way into MediCore:
 * print documents are HTML-escaped (G-8), CSV fields are formula-safe (H-2),
 * `xlsx` is SheetJS 0.20.3 from the SheetJS CDN (G-9), and `./hooks` exports
 * both hooks.
 */
export { default as ExportModal } from './ExportModal';
export type { ExportModalProps, ExportFilter } from './ExportModal';

export {
  ExportNotificationProvider,
  useExportNotification,
} from './ExportNotification';
export type { ExportType } from './ExportNotification';

export { useExportHandlers } from './hooks/useExportHandlers';
export { useExportModal } from './hooks/useExportModal';

export { exportToCSV, exportToCSVWithColumns, buildCsvContent, csvField, neutralizeFormula } from './formats/csv';
export { exportToExcel, exportToExcelWithColumns, buildWorkbook } from './formats/excel';
export { exportToPDF, generatePDFBlob } from './formats/pdf';
export type { PDFExportOptions } from './formats/pdf';

export { escapeHtml } from './print/escapeHtml';
export { buildPrintDocument } from './print/printDocument';
