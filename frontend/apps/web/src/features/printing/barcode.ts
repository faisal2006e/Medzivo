/**
 * CODE128, drawn from first principles: a record or a document number as bars any scanner reads.
 *
 * A value turns into a run of **modules**, each a bar or a space; a module is the narrowest bar there
 * is. Two rules: a value the symbology cannot carry is refused, never changed into another; and the
 * quiet zones are part of the barcode, so one drawn to the edge of its box still has them.
 */

export interface Barcode {
  /** One per module, left to right: true is a bar. */
  readonly modules: readonly boolean[];
  /** The value as encoded. */
  readonly text: string;
}

/* ── CODE128 ─────────────────────────────────────────────────────────────── */

/**
 * The 107 patterns, each six runs of bars and spaces that add up to eleven modules (the stop
 * pattern has a seventh run). Index is the symbol's value, which is also what the checksum counts.
 */
const CODE128 = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
];

const START_B = 104;
const START_C = 105;
const STOP = 106;

/**
 * CODE128 in the two sets a clinic's codes need: C for digits, which packs two to a symbol and so
 * draws a barcode half as wide, and B for everything else printable.
 */
/** The bars for a value, or null when CODE128 cannot carry it. */
export function code128(value: string): Barcode | null {
  if (
    [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) > 126)
  ) {
    return null;
  }

  const digitsOnly = /^\d+$/.test(value);
  const symbols: number[] = [];

  if (digitsOnly && value.length % 2 === 0 && value.length >= 4) {
    symbols.push(START_C);
    for (let i = 0; i < value.length; i += 2) {
      symbols.push(Number(value.slice(i, i + 2)));
    }
  } else {
    symbols.push(START_B);
    for (const character of value) {
      symbols.push(character.charCodeAt(0) - 32);
    }
  }

  // The check symbol: the start value plus every symbol times its place, to the next 103.
  let checksum = symbols[0]!;
  for (let i = 1; i < symbols.length; i++) {
    checksum += symbols[i]! * i;
  }
  symbols.push(checksum % 103, STOP);

  let bits = '0'.repeat(10); // Quiet zone.
  for (const symbol of symbols) {
    bits += runsToBits(CODE128[symbol]!);
  }
  bits += '0'.repeat(10);

  return { modules: toModules(bits), text: value };
}

/** "212222" — two bars, one space, two bars… — as the modules they stand for. */
function runsToBits(runs: string): string {
  let bits = '';
  for (let i = 0; i < runs.length; i++) {
    bits += (i % 2 === 0 ? '1' : '0').repeat(Number(runs[i]));
  }
  return bits;
}

function toModules(bits: string): boolean[] {
  return [...bits].map((bit) => bit === '1');
}

/* ── Drawing ─────────────────────────────────────────────────────────────── */

interface Bar {
  /** Which module the bar starts at, counting from the left edge of the quiet zone. */
  readonly start: number;
  /** How many modules wide it is. */
  readonly width: number;
}

/**
 * The bars in module units, which is what they are drawn in: a barcode is an SVG whose viewBox is
 * its own modules, so every bar lands on a whole number and a printer has nothing to round.
 * Neighbouring modules become one bar — fewer rectangles, and no hairline gap between them.
 */
function bars(barcode: Barcode): Bar[] {
  const total = barcode.modules.length;
  const drawn: Bar[] = [];
  let run = 0;
  for (let i = 0; i <= total; i++) {
    if (barcode.modules[i]) {
      run += 1;
      continue;
    }

    if (run > 0) {
      drawn.push({ start: i - run, width: run });
      run = 0;
    }
  }

  return drawn;
}

/** The barcode as an SVG that fills its box, or nothing when the value cannot be drawn. */
export function code128Svg(value: string): string {
  const code = value.trim() ? code128(value.trim()) : null;
  if (!code) return '';
  return `<svg viewBox="0 0 ${code.modules.length} 10" preserveAspectRatio="none" shape-rendering="crispEdges">${bars(code)
    .map((bar) => `<rect x="${bar.start}" y="0" width="${bar.width}" height="10" fill="#000"/>`)
    .join('')}</svg>`;
}
