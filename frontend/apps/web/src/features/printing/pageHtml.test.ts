import { describe, expect, it } from 'vitest';
import type { PadElementDto, PrintDocumentDto } from '@/types/api';
import { mediaUrl, pageHtml } from './pageHtml';

const WORDS = { language: 'en', direction: 'ltr' as const };
const element = (over: Partial<PadElementDto>): PadElementDto => ({
  kind: 'text', field: 'text', text: 'Hello', xMm: 10, yMm: 12, widthMm: 50, heightMm: 8,
  fontPt: 10, bold: false, italic: false, align: 'start', color: '#112233', ...over,
});
const page = (elements: PadElementDto[], over: Partial<PrintDocumentDto> = {}): PrintDocumentDto => ({
  kind: 'prescription', title: 'Prescription', watermark: null, logoPath: null, signatureUrl: null,
  tokens: { patientName: 'Ayesha Malik', patientCode: 'MR-000001' },
  pad: {
    id: 1, name: 'A4', widthMm: 210, heightMm: 297, isDefault: true, isActive: true, rowVersion: '',
    body: { xMm: 15, yMm: 60, widthMm: 180, heightMm: 190, fontPt: 10, font: 'sans' }, elements,
  },
  sections: [], ...over,
});

describe('a page on a letter pad', () => {
  it('puts each element where it was drawn, in millimetres, on every sheet', () => {
    const html = pageHtml(page([element({ field: 'patientName', text: 'Patient: ' })]), WORDS);
    expect(html).toContain('position:fixed;overflow:hidden;left:10mm;top:12mm;width:50mm;height:8mm');
    expect(html).toContain('Patient: Ayesha Malik');
    expect(html).toContain('@page{size:210mm 297mm;margin:0}');
    // The words start under the letterhead and end above the foot, on page two as well.
    expect(html).toContain('.flow>thead>tr>td{height:30mm');
    expect(html).toContain('.flow>tfoot>tr>td{height:23.5mm');
  });

  it('starts page two under a letterhead taller than a browser repeats in one piece', () => {
    const doc = page([]);
    doc.pad.body = { ...doc.pad.body, yMm: 75, heightMm: 183 };
    const html = pageHtml(doc, WORDS);
    // A strip is repeated only while it is under a quarter of the sheet: 74.25 mm here.
    expect(html).toContain('.flow>thead>tr>td{height:37.5mm');
    expect(html.match(/<table class="flow">/g)).toHaveLength(2);
    expect(html.match(/<\/table>/g)).toHaveLength(2);
  });

  it('keeps Urdu in its own order, on the side the pad puts it', () => {
    const urdu = element({ text: 'ایف سی پی ایس (کارڈیالوجی)', align: 'end' });
    expect(pageHtml(page([urdu]), WORDS)).toMatch(/unicode-bidi:plaintext[^"]*text-align:right/);
    expect(pageHtml(page([urdu]), { language: 'ar', direction: 'rtl' })).toMatch(/text-align:left/);
  });

  it('leaves out of the printout what the paper already carries, but shows it on screen', () => {
    const doc = page([element({ text: 'Printed letterhead', preprinted: true })]);
    expect(pageHtml(doc, WORDS)).not.toContain('Printed letterhead');
    expect(pageHtml(doc, WORDS, true)).toContain('Printed letterhead');
  });

  it('never lets what somebody typed become markup', () => {
    const attack = '<img src=x onerror=alert(1)>';
    const html = pageHtml(
      page([element({ text: attack }), element({ color: 'red;background:url(//x.test)' })], {
        title: attack,
        watermark: attack,
        sections: [{ heading: attack, text: attack, table: { columns: [attack], rows: [[attack]] } }],
      }),
      WORDS,
    );
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('x.test');
  });

  it('prints nothing for a detail this record does not have', () => {
    expect(pageHtml(page([element({ field: 'doctorPhone', text: 'Tel: ' })]), WORDS)).not.toContain('Tel:');
  });

  it('loads pictures only from this clinic', () => {
    expect(mediaUrl('https://elsewhere.test/a.png')).toBe('/media/https://elsewhere.test/a.png');
  });

  it('sets a prescription in two columns, with a rule from the letterhead to the foot', () => {
    const doc = page([element({ kind: 'line', yMm: 58, xMm: 10, widthMm: 190, heightMm: 0.3 }), element({ kind: 'line', yMm: 277, xMm: 10, widthMm: 190, heightMm: 0.3 })], {
      rx: {
        diagnoses: ['Asthma <b>'], vitals: ['Pulse: 67 bpm'], examination: null,
        medicines: [
          { form: 'Tablet', name: 'A<script>', generic: null, strength: '5 mg', dose: '1 tab', taken: 'once daily', urdu: 'ایک گولی دن میں ایک بار' },
          { form: null, name: 'B', generic: null, strength: null, dose: null, taken: 'as told', urdu: null },
        ],
        advice: [{ english: 'Rest', urdu: null }], followUp: { english: 'After 3 months', urdu: '۳ ماہ بعد' },
      },
    });
    doc.pad.body = { ...doc.pad.body, layout: 'columns', sideMm: 47 };
    const html = pageHtml(doc, WORDS);
    expect(html).toContain('left:62mm;top:58.3mm;width:.3mm;height:218.7mm');
    expect(html).toContain('<b>ایک گولی</b> دن میں ایک بار');
    expect(html).toContain('<b>1 tab</b> once daily');
    expect(html).toContain('۳ ماہ بعد');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('Asthma <b>');
  });
});
