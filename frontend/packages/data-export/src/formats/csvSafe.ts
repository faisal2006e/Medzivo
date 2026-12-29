/**
 * H-2: CSV formula injection.
 *
 * A spreadsheet opens a CSV field that starts with `=`, `+`, `-` or `@` as a
 * FORMULA (and a leading tab or carriage return can smuggle one past a naive
 * check). A customer name like `=HYPERLINK("http://evil","Refund")`, or a DDE
 * payload such as `=cmd|' /C calc'!A0`, typed into any field that ends up in
 * an export, runs on the back-office PC that opens the file.
 *
 * Such a value is neutralised by prefixing a single quote, which makes the
 * spreadsheet show it as text (OWASP's recommendation). Two deliberate
 * exceptions keep real data intact:
 *   - JS numbers are written as they are — a negative amount is not a formula;
 *   - a string that is nothing but a number (`-12.50`, `+44`) is left alone
 *     too: a spreadsheet reads it as that number, and there is no function
 *     call in it to abuse.
 */

const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const NUMERIC_LITERAL = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** The value as CSV text, with a leading formula trigger defused. */
export function neutralizeFormula(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  const text = String(value);
  if (!FORMULA_TRIGGER.test(text) || NUMERIC_LITERAL.test(text)) return text;
  return `'${text}`;
}

/** Fields containing the delimiter, a quote, CR or LF must be quoted (RFC 4180). */
const QUOTE_REQUIRED = /[",\r\n]/;

/**
 * One CSV field: formula-safe first (H-2), then quoted per RFC 4180 — quoted
 * when it contains the delimiter, a double quote or a line break, with
 * embedded quotes doubled.
 *
 * Note `== null` semantics in neutralizeFormula: 0 and false are kept (the old
 * `value || ""` exported a zero cost or zero on-hand as blank).
 */
export function csvField(value: unknown): string {
  const text = neutralizeFormula(value);
  return QUOTE_REQUIRED.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
