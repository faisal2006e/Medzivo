import type { PadElementDto, PrintMedicineDto, PrintRxDto } from '@/types/api';
import { urduDose } from '@/features/prescriptions/urdu';
import { escapeHtml } from './escapeHtml';

/** A prescription in two columns: what was found on the left, what to take on the right. */

const FORMS: Record<string, string> = {
  tablet: 'Tab.',
  capsule: 'Cap.',
  syrup: 'Syp.',
  injection: 'Inj.',
  suspension: 'Susp.',
  ointment: 'Oint.',
};
const urduOf = (text: string) => `<span dir="rtl" lang="ur">${text}</span>`;

function medicineHtml(medicine: PrintMedicineDto, index: number): string {
  const form = medicine.form ? (FORMS[medicine.form.toLowerCase()] ?? medicine.form) : '';
  const what = [
    form ? `<i>${escapeHtml(form)}</i>` : '',
    `<b>${escapeHtml(medicine.name)}</b>`,
    medicine.generic ? `<i class="gen">(${escapeHtml(medicine.generic)})</i>` : '',
    medicine.strength ? escapeHtml(medicine.strength) : '',
  ].filter(Boolean);
  const how = [
    medicine.dose ? `<b>${escapeHtml(medicine.dose)}</b>` : '',
    medicine.taken ? escapeHtml(medicine.taken) : '',
  ].filter(Boolean);
  const urdu = medicine.urdu ?? '';
  // The amount stands out in Urdu as it does in English, when the line still begins with it.
  const dose = urduDose(medicine.dose, medicine.form);
  const said = dose && urdu.startsWith(`${dose} `) ? `<b>${escapeHtml(dose)}</b>${escapeHtml(urdu.slice(dose.length))}` : escapeHtml(urdu);
  return `<tr><td class="no">${index + 1}.</td><td>${what.join(' ')}${how.length > 0 ? `, <span class="how">${how.join(' ')}</span>` : ''}</td><td class="ur">${urdu ? urduOf(said) : ''}</td></tr>`;
}

export function rxHtml(rx: PrintRxDto): string {
  const side = [
    rx.diagnoses.length > 0 ? `<h2>Diagnosis</h2><ol>${rx.diagnoses.map((one) => `<li>${escapeHtml(one)}</li>`).join('')}</ol>` : '',
    rx.vitals.length > 0 ? `<h2>Vitals</h2><div class="vit">${rx.vitals.map((one) => `<div>${escapeHtml(one)}</div>`).join('')}</div>` : '',
    rx.examination ? `<h2>O/E</h2><p class="oe">${escapeHtml(rx.examination)}</p>` : '',
  ].join('');
  const advice =
    rx.advice.length > 0
      ? `<div class="adv"><h2>Lifestyle / Patient Instructions${rx.advice.some((one) => one.urdu) ? ` / ${urduOf('ہدایات')}` : ''}</h2><table>${rx.advice
          .map((one) => `<tr><td><i>- ${escapeHtml(one.english)}</i></td><td class="ur">${one.urdu ? urduOf(escapeHtml(one.urdu)) : ''}</td></tr>`)
          .join('')}</table></div>`
      : '';
  // The date is in Urdu only on a page that already speaks it.
  const speaks = rx.medicines.some((one) => one.urdu) || rx.advice.some((one) => one.urdu);
  const followUp = rx.followUp
    ? `<div class="fu"><span><b>Follow-up:</b> ${escapeHtml(rx.followUp.english)}</span>${speaks && rx.followUp.urdu ? urduOf(`<b>فالو اپ:</b> ${escapeHtml(rx.followUp.urdu)}`) : ''}</div>`
    : '';
  return `<table class="cols"><tr><td class="side">${side}</td><td class="main"><div class="rx">Rx</div><table class="meds">${rx.medicines.map(medicineHtml).join('')}</table>${advice}${followUp}</td></tr></table>`;
}

/** Where the line between the columns runs: from the pad's own line above the words to the one below. */
export function ruleSpan(elements: PadElementDto[], x: number, body: { yMm: number; heightMm: number }) {
  const end = body.yMm + body.heightMm;
  const across = elements.filter((one) => one.kind === 'line' && one.widthMm > one.heightMm && one.xMm <= x && one.xMm + one.widthMm >= x);
  const above = across.map((one) => one.yMm + one.heightMm).filter((y) => y <= body.yMm && y > body.yMm - 15);
  const below = across.map((one) => one.yMm).filter((y) => y >= end);
  const top = above.length > 0 ? Math.max(...above) : body.yMm;
  return { top, height: (below.length > 0 ? Math.min(...below) : end) - top };
}

export const RX_CSS = `
.cols{width:100%;border-collapse:collapse;table-layout:fixed;direction:ltr;text-align:left}
.cols td{padding:0;vertical-align:top}
.cols h2{font-size:.91em;margin:0 0 .35em}
.side{padding-right:3mm!important}
.side ol{list-style:none;margin:0 0 1em;padding:0;font-size:.91em;line-height:1.2;counter-reset:d}
.side li{position:relative;padding-left:1.7em;margin-bottom:.15em;counter-increment:d;overflow-wrap:anywhere}
.side li::before{content:counter(d) ".";position:absolute;left:.2em;font-weight:700}
.vit{margin:0 0 1em .4em;line-height:1.35}
.oe{margin-left:.4em;font-size:.91em;font-style:italic;line-height:1.2;overflow-wrap:anywhere}
.main{padding-left:4.3mm!important}
.rx{font-size:1.82em;font-weight:700;font-style:italic;line-height:1.2;margin-bottom:.5em}
.meds,.adv table{width:100%;border-collapse:collapse}
.meds tr,.adv tr,.fu{break-inside:avoid}
.meds td{padding-bottom:.35em;line-height:1.3}
.no{width:1.55em;font-weight:700}
.gen{font-size:.73em;color:#555}
.how{font-size:.85em}
.ur{width:48%;text-align:right;font-size:1.09em;line-height:1.35;padding-left:3mm!important}
.adv{border-top:.25mm dashed #bbb;margin-top:.7em;padding-top:1em}
.adv h2{break-after:avoid}
.adv td{font-size:.8em;line-height:1.2;padding-bottom:.25em}
.adv .ur{font-size:.95em;width:52%}
.fu{display:flex;justify-content:flex-end;gap:2em;margin-top:1.2em}
`;
