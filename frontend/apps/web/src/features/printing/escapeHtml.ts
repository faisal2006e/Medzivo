const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Text made safe to put in an HTML document. */
export function escapeHtml(value: string | number | null | undefined): string {
  return value === null || value === undefined
    ? ''
    : String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]!);
}
