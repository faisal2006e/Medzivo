/**
 * G-8: text → HTML text. Every value that goes into a print document passes
 * through here: the title, each column header, each cell.
 *
 * The print view was a string of `<td>${cell}</td>` — so a product named
 * `<img src=x onerror=…>` (a supplier's CSV import is enough to put one there)
 * ran as script in the print window, which is same-origin with the app.
 */
const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => ENTITIES[ch]);
}
