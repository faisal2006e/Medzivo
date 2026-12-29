import type { PadElementDto, PrintDocumentDto, PrintSectionDto } from '@/types/api';
import { code128Svg } from './barcode';
import { escapeHtml } from './escapeHtml';
import { ruleSpan, RX_CSS, rxHtml } from './rxHtml';

/** How a document's own words are said: labels, dates. */
export interface PageWords {
  /** Said before a value the doctor asked for by field and gave no words of their own. */
  language: string;
  direction: 'ltr' | 'rtl';
}

export const FONTS: Record<string, string> = {
  sans: "'Segoe UI', Inter, Roboto, 'Noto Sans', Arial, sans-serif",
  serif: "Cambria, Georgia, 'Noto Serif', 'Times New Roman', serif",
  times: "'Times New Roman', Times, 'Liberation Serif', serif",
};
const mm = (value: number) => `${Math.round(value * 1000) / 1000}mm`;
const COLOR = /^#[0-9a-f]{6}$/i;

/** One thing on the pad, at its place. `screen` keeps what the paper already has printed on it. */
export function elementHtml(
  element: PadElementDto,
  tokens: Record<string, string | null>,
  images: { logo: string | null; signature: string | null },
  screen: boolean,
  direction: PageWords['direction'] = 'ltr',
): string {
  if (element.preprinted && !screen) return '';
  const color = COLOR.test(element.color) ? element.color : '#111111';
  const place = `position:${screen ? 'absolute' : 'fixed'};overflow:hidden;left:${mm(element.xMm)};top:${mm(element.yMm)};width:${mm(element.widthMm)};height:${mm(element.heightMm)}`;
  const faded = element.preprinted ? ';opacity:.45' : '';
  switch (element.kind) {
    case 'line':
      return `<div style="${place};background:${color}${faded}"></div>`;
    case 'box':
      return `<div style="${place};border:0.3mm solid ${color}${faded}"></div>`;
    case 'image': {
      const src =
        element.field === 'logo'
          ? images.logo
          : element.field === 'signature'
            ? images.signature
            : element.text
              ? mediaUrl(element.text)
              : null;
      return src
        ? `<img alt="" src="${escapeHtml(src)}" style="${place};object-fit:contain;object-position:${element.align === 'end' ? 'right' : element.align === 'center' ? 'center' : 'left'} center${faded}">`
        : '';
    }
    case 'barcode': {
      const value = tokens[element.field];
      return value ? `<div style="${place}${faded}">${code128Svg(value)}</div>` : '';
    }
    default: {
      const value =
        element.field === 'text' ? (element.text ?? '') : (tokens[element.field] ?? '');
      if (!value) return '';
      const said = element.field === 'text' ? value : `${element.text ?? ''}${value}`;
      // Each line reads in its own direction, so Urdu or Arabic keeps its brackets and commas in
      // place on an English page; the side it stands on is still the pad's, not the line's.
      const [start, end] = direction === 'rtl' ? ['right', 'left'] : ['left', 'right'];
      const side = element.align === 'end' ? end : element.align === 'center' ? 'center' : start;
      const style = `white-space:pre-wrap;unicode-bidi:plaintext;line-height:1.25;font-size:${element.fontPt}pt;color:${color};text-align:${side};font-weight:${element.bold ? 700 : 400};font-style:${element.italic ? 'italic' : 'normal'}`;
      return `<div style="${place};${style}${faded}">${escapeHtml(said)}</div>`;
    }
  }
}

/** A stored picture's address. Only our own media: a pad cannot make the page call elsewhere. */
export function mediaUrl(reference: string): string {
  return `/media/${reference.replace(/^\/?(media\/)?/, '')}`;
}

function sectionHtml(section: PrintSectionDto): string {
  const heading = section.heading ? `<h2>${escapeHtml(section.heading)}</h2>` : '';
  const text = section.text ? `<p>${escapeHtml(section.text)}</p>` : '';
  const table = section.table
    ? `<table class="rows"><thead><tr>${section.table.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join('')}</tr></thead><tbody>${section.table.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '';
  return `<section>${heading}${text}${table}</section>`;
}

/**
 * A document on a doctor's letter pad, as a page that prints itself the same on every sheet: the
 * pad's elements are fixed, so the browser repeats them, and the words run through a table whose
 * head and foot are blank strips as tall as the pad's own top and bottom — so page two starts under
 * the letterhead too. A browser repeats a strip only while it is under a quarter of the sheet, so a
 * tall one is made of several, one table inside another. `screen` shows what pre-printed paper already carries; a printout leaves it out.
 */
export function pageHtml(document: PrintDocumentDto, words: PageWords, screen = false): string {
  const { pad, tokens } = document;
  const { body } = pad;
  const images = {
    logo: document.logoPath ? mediaUrl(document.logoPath) : null,
    signature: document.signatureUrl,
  };
  const bottom = Math.max(0, pad.heightMm - body.yMm - body.heightMm);
  const right = Math.max(0, pad.widthMm - body.xMm - body.widthMm);
  const { rx } = document;
  const side = body.sideMm ?? 47;
  const rule = ruleSpan(pad.elements, body.xMm + side, body);
  const divider = rx
    ? `<div style="position:${screen ? 'absolute' : 'fixed'};left:${mm(body.xMm + side)};top:${mm(rule.top)};width:.3mm;height:${mm(rule.height)};background:#ccc"></div>`
    : '';
  const layers = Math.max(1, Math.ceil(Math.max(body.yMm, bottom) / (pad.heightMm / 5)));
  const strip = `<tr><td></td></tr>`;
  const open = `<table class="flow"><thead>${strip}</thead><tfoot>${strip}</tfoot><tbody><tr><td>`;
  const watermark = document.watermark
    ? `<div class="mark">${escapeHtml(document.watermark)}</div>`
    : '';
  return `<!doctype html>
<html lang="${escapeHtml(words.language)}" dir="${words.direction}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(document.title)}</title>
<style>
@page{size:${mm(pad.widthMm)} ${mm(pad.heightMm)};margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#111}
body{width:${mm(pad.widthMm)};${screen ? `position:relative;min-height:${mm(pad.heightMm)};` : ''}font-family:${FONTS[body.font] ?? FONTS.sans};font-size:${body.fontPt}pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
svg{display:block;width:100%;height:100%}
.mark{position:${screen ? 'absolute' : 'fixed'};left:0;top:${mm(pad.heightMm * 0.42)};width:${mm(pad.widthMm)};text-align:center;font-size:54pt;font-weight:700;letter-spacing:4pt;color:rgba(160,20,20,.13);transform:rotate(-28deg)}
.flow{width:100%;border-collapse:collapse;position:relative}
.flow>thead>tr>td{height:${mm(body.yMm / layers)};padding:0}
.flow>tfoot>tr>td{height:${mm(bottom / layers)};padding:0}
.flow>tbody>tr>td{padding:0;vertical-align:top}
.words{padding:0 ${mm(right)} 0 ${mm(body.xMm)}}
h1{font-size:1.35em;margin:0 0 .5em}
h2{font-size:1em;margin:0 0 .2em;break-after:avoid}
p{margin:0;white-space:pre-wrap;orphans:3;widows:3}
section{margin:0 0 .85em}
.rows{width:100%;border-collapse:collapse;margin-top:.2em}
.rows th{text-align:start;font-weight:600;border-bottom:.35mm solid #444;padding:.25em .5em .25em 0}
.rows td{border-bottom:.2mm solid #ccc;padding:.35em .5em .35em 0;vertical-align:top;white-space:pre-wrap}
.rows tr{break-inside:avoid}
.rows td,p{unicode-bidi:plaintext}
${rx ? `${RX_CSS}.side{width:${mm(side)}}` : ''}
</style>
</head>
<body>
${watermark}
${divider}
${pad.elements.map((element) => elementHtml(element, tokens, images, screen, words.direction)).join('\n')}
${open.repeat(layers)}<div class="words">
${rx ? rxHtml(rx) : `<h1>${escapeHtml(document.title)}</h1>\n${document.sections.map(sectionHtml).join('\n')}`}
</div>${'</td></tr></tbody></table>'.repeat(layers)}
</body>
</html>`;
}
