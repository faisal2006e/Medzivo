import { gridFormat } from '@medicore/data-grid';

/** The words the export dialog, the export hooks and their messages share. */

export type ExportType = 'csv' | 'pdf' | 'excel' | 'print';

/** What is being made, as somebody at the desk would say it. */
const FILE: Record<ExportType, string> = {
  excel: 'Excel file',
  csv: 'CSV file',
  pdf: 'PDF',
  print: 'print view',
};

/** "1 record", "1,204 records". */
export function recordsText(count: number): string {
  return `${gridFormat().number(count)} ${count === 1 ? 'record' : 'records'}`;
}

export const FETCHING = 'Getting the records…';
export const NOTHING_TO_EXPORT = 'There are no records to export.';
export const NOTHING_TO_PRINT = 'There are no records to print.';
export const NOTHING_IN_FILTERS = 'No records match these choices. Change them and try again.';
export const PRINT_WINDOW_BLOCKED =
  'The browser blocked the print window. Allow pop-ups for this site and try again.';

export function makingText(type: ExportType, count?: number): string {
  return `Making the ${FILE[type]}${count === undefined ? '' : ` with ${recordsText(count)}`}…`;
}

export function doneText(type: ExportType, count: number): string {
  return type === 'print'
    ? `${recordsText(count)} sent to print.`
    : `${FILE[type]} downloaded with ${recordsText(count)}.`;
}

/** What went wrong and why, or what to do when nobody said why. */
export function failedText(type: ExportType, error: unknown): string {
  const reason = error instanceof Error && error.message ? error.message : 'Try again.';
  return `The ${FILE[type]} could not be made. ${reason}`;
}

/** The clinic's own printer said no; `reason` is what it said, if anything. */
export function printerRefusedText(reason?: string): string {
  return `The printer did not take the job. ${reason || 'Try again.'}`;
}

/**
 * A list's name inside a sentence: "Export patients". Only a word written like
 * a word loses its capital, so "SMS log" and "X-rays" keep theirs.
 */
export function listNameInSentence(name: string): string {
  return /^\p{Lu}\p{Ll}/u.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name;
}
