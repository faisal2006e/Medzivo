/**
 * Draws every Medzivo logo file: `node brand/build.mjs`. The PNGs are taken with Microsoft Edge.
 * The mark is a heartbeat that is also an M. The wordmark is drawn here, so it needs no font.
 * frontend/apps/web/src/components/brand/MedzivoLogo.tsx has the same drawing: change both.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, '../frontend/apps/web/public');
const NAVY = '#0b1f44';
const TEAL = '#0db8a5';
const TEAL_ON_DARK = '#2dd4bf';

const MARK = 'M8 65H20L34 21L50 79L66 21L80 65H92';
const GRADIENT = '<linearGradient id="g" x1="8" y1="21" x2="92" y2="79" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2563eb"/><stop offset="1" stop-color="#0db8a5"/></linearGradient>';
const line = (d, width, colour) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const mark = (colour = 'url(#g)') => line(MARK, 13, colour);

// The letters, left to right: width, then the space after.
const letters = [];
let x = 6.5;
let dot = 0;
const put = (draw, width, gap) => {
  letters.push(draw(x));
  x += width + gap;
};
const round = (left) => `M${left} 70a23.5 23.5 0 1 0 47 0a23.5 23.5 0 1 0-47 0`;
put((l) => `M${l} 93.5V18l31 46l31-46V93.5`, 62, 22);
put((l) => `M${l} 70h47a23.5 23.5 0 1 0-6.9 16.6`, 47, 21);
put((l) => `${round(l)}M${l + 47} 14V93.5`, 47, 22);
put((l) => `M${l} 46.5h38l-38 47h38`, 38, 21);
dot = x;
put((l) => `M${l} 46.5v47`, 0, 19);
put((l) => `M${l} 46.5l23 47l23-47`, 46, 17);
put(round, 47, 6.5);
const WORD_WIDTH = x;
export const WORD = letters.join('');
const word = (colour, accent) => `${line(WORD, 13, colour)}<circle cx="${dot}" cy="24" r="8.5" fill="${accent}"/>`;

const svg = (width, height, body, defs = GRADIENT) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Medzivo">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`;

const across = (markColour, colour, accent, defs) =>
  svg(WORD_WIDTH + 128, 100, `${mark(markColour)}<g transform="translate(122 -4)">${word(colour, accent)}</g>`, defs);
const stacked = (markColour, colour, accent, defs) =>
  svg(WORD_WIDTH, 232, `<g transform="translate(${(WORD_WIDTH - 140) / 2} -14) scale(1.4)">${mark(markColour)}</g><g transform="translate(0 126)">${word(colour, accent)}</g>`, defs);
const TILE = '<linearGradient id="t" x1="0" y1="0" x2="100" y2="100" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2563eb"/><stop offset="1" stop-color="#0db8a5"/></linearGradient>';
const tile = (corner, scale) =>
  svg(100, 100, `<rect width="100" height="100" rx="${corner}" fill="url(#t)"/><g transform="translate(${50 - 50 * scale} ${50 - 50 * scale}) scale(${scale})">${mark('#fff')}</g>`, TILE);

const files = {
  'medzivo-logo.svg': across('url(#g)', NAVY, TEAL),
  'medzivo-logo-on-dark.svg': across('#fff', '#fff', TEAL_ON_DARK, ''),
  'medzivo-logo-navy.svg': across(NAVY, NAVY, NAVY, ''),
  'medzivo-logo-white.svg': across('#fff', '#fff', '#fff', ''),
  'medzivo-stacked.svg': stacked('url(#g)', NAVY, TEAL),
  'medzivo-stacked-on-dark.svg': stacked('#fff', '#fff', TEAL_ON_DARK, ''),
  'medzivo-mark.svg': svg(100, 100, mark()),
  'medzivo-mark-white.svg': svg(100, 100, mark('#fff'), ''),
  'medzivo-app-icon.svg': tile(24, 0.74),
  'medzivo-app-icon-square.svg': tile(0, 0.62),
};
for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(here, name), body);
fs.writeFileSync(path.join(web, 'favicon.svg'), files['medzivo-app-icon.svg']);

const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((one) => fs.existsSync(one));
if (!edge) throw new Error('The SVGs are drawn. The PNGs need Microsoft Edge.');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'medzivo-'));
function png(from, to, width) {
  const body = files[from];
  const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(body);
  const height = Math.round((width * h) / w);
  const page = path.join(scratch, 'page.html');
  fs.writeFileSync(page, `<!doctype html><style>html,body{margin:0;overflow:hidden}svg{display:block;width:${width}px;height:${height}px}</style>${body}`);
  // Edge does not open a window narrower than about 500 px: a small icon is taken at a smaller scale instead.
  const scale = Math.min(1, width / 512);
  const css = Math.round(width / scale);
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace(`width:${width}px;height:${height}px`, `width:${css}px;height:${Math.round(height / scale)}px`));
  fs.rmSync(to, { force: true });
  spawnSync(edge, ['--headless', '--disable-gpu', `--user-data-dir=${scratch}`, '--default-background-color=00000000', `--force-device-scale-factor=${scale}`, `--window-size=${css},${Math.round(height / scale)}`, `--screenshot=${to}`, pathToFileURL(page).href], { timeout: 30000 });
  if (!fs.existsSync(to)) throw new Error(`${to} was not made.`);
  const made = fs.readFileSync(to);
  if (made.readUInt32BE(16) !== width || made.readUInt32BE(20) !== height) throw new Error(`${path.basename(to)} is ${made.readUInt32BE(16)}×${made.readUInt32BE(20)}, not ${width}×${height}.`);
  return made;
}
const own = (name) => path.join(here, name);
png('medzivo-logo.svg', own('medzivo-logo.png'), 1600);
png('medzivo-logo-on-dark.svg', own('medzivo-logo-on-dark.png'), 1600);
png('medzivo-stacked.svg', own('medzivo-stacked.png'), 1200);
png('medzivo-mark.svg', own('medzivo-mark.png'), 1024);
png('medzivo-app-icon.svg', own('medzivo-app-icon.png'), 1024);
png('medzivo-app-icon.svg', path.join(web, 'icon-192.png'), 192);
png('medzivo-app-icon.svg', path.join(web, 'icon-512.png'), 512);
png('medzivo-app-icon-square.svg', path.join(web, 'icon-maskable-512.png'), 512);
png('medzivo-app-icon-square.svg', path.join(web, 'apple-touch-icon.png'), 180);

// favicon.ico, for whatever asks for it by that name: three PNGs behind a small header.
const sizes = [16, 32, 48].map((size) => [size, png('medzivo-app-icon.svg', path.join(scratch, `${size}.png`), size)]);
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach(([size, data], i) => {
  const o = 6 + 16 * i;
  head.writeUInt8(size, o);
  head.writeUInt8(size, o + 1);
  head.writeUInt16LE(1, o + 4);
  head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(data.length, o + 8);
  head.writeUInt32LE(at, o + 12);
  at += data.length;
});
fs.writeFileSync(path.join(web, 'favicon.ico'), Buffer.concat([head, ...sizes.map(([, data]) => data)]));
console.log(JSON.stringify({ WORD, WORD_WIDTH, dot }));
process.exit(0);
