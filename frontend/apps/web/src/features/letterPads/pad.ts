import type { LetterPadDto, PadBodyDto, PadElementDto, PrintRxDto } from '@/types/api';

/** A letter pad while it is being drawn. */
export type PadDraft = Pick<LetterPadDto, 'name' | 'widthMm' | 'heightMm' | 'body' | 'elements'>;

/** What a text can show, in the order the picker lists them (`PadFields.Texts` on the server). */
export const TEXT_FIELDS = [
  'text',
  'doctorName',
  'doctorQualifications',
  'doctorSpeciality',
  'doctorRegistration',
  'doctorPhone',
  'doctorEmail',
  'clinicName',
  'clinicAddress',
  'clinicPhone',
  'clinicEmail',
  'branchName',
  'branchAddress',
  'branchPhone',
  'patientName',
  'patientCode',
  'patientAge',
  'patientGender',
  'patientPhone',
  'patientAddress',
  'documentTitle',
  'documentNumber',
  'date',
  'signedAt',
] as const;
export const BARCODE_FIELDS = ['patientCode', 'documentNumber'] as const;
export const ALIGNS = ['start', 'center', 'end'] as const;
export const FONTS = ['sans', 'serif', 'times'] as const;
export const LAYOUTS = ['table', 'columns'] as const;
export const SIDE_MM = 47;
export const MAX_ELEMENTS = 60;
export const MIN_SIDE = 90;
export const MAX_SIDE = 420;

/** Papers a pad is commonly printed on, in millimetres. */
export const PAPERS = [
  { name: 'A4', widthMm: 210, heightMm: 297 },
  { name: 'A5', widthMm: 148, heightMm: 210 },
  { name: 'Letter', widthMm: 215.9, heightMm: 279.4 },
  { name: 'Legal', widthMm: 215.9, heightMm: 355.6 },
] as const;

export const MM_TO_PX = 96 / 25.4;

export const round = (mm: number) => Math.round(mm * 10) / 10;
const clamp = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), Math.max(least, most));

interface Box {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}
interface Page {
  widthMm: number;
  heightMm: number;
}

/** The same thing, kept on the page. */
export function fit<T extends Box>(box: T, page: Page, least: { w: number; h: number }): T {
  const widthMm = clamp(round(box.widthMm), least.w, page.widthMm);
  const heightMm = clamp(round(box.heightMm), least.h, page.heightMm);
  return {
    ...box,
    widthMm,
    heightMm,
    xMm: clamp(round(box.xMm), 0, round(page.widthMm - widthMm)),
    yMm: clamp(round(box.yMm), 0, round(page.heightMm - heightMm)),
  };
}
export const fitElement = (element: PadElementDto, page: Page) =>
  fit(element, page, { w: 0.2, h: 0.2 });
/** The writing area: the server asks for at least 40 by 30 mm. */
export const fitBody = (body: PadBodyDto, page: Page) => fit(body, page, { w: 40, h: 30 });

export function element(over: Partial<PadElementDto>): PadElementDto {
  return {
    kind: 'text',
    field: 'text',
    text: null,
    xMm: 15,
    yMm: 15,
    widthMm: 60,
    heightMm: 6,
    fontPt: 10,
    bold: false,
    italic: false,
    align: 'start',
    color: '#1a1a1a',
    preprinted: false,
    ...over,
  };
}

/** A new pad starts as a letterhead somebody could use as it is, not as an empty page. */
export function startingPad(words: { patient: string; date: string; age: string }): PadDraft {
  return {
    name: '',
    widthMm: 210,
    heightMm: 297,
    body: { xMm: 15, yMm: 66, widthMm: 180, heightMm: 190, fontPt: 10.5, font: 'sans' },
    elements: [
      element({ field: 'doctorName', xMm: 15, yMm: 12, widthMm: 100, heightMm: 8, fontPt: 16, bold: true, color: '#0f4c81' }),
      element({ field: 'doctorQualifications', xMm: 15, yMm: 21, widthMm: 100, heightMm: 5, fontPt: 9 }),
      element({ field: 'doctorSpeciality', xMm: 15, yMm: 26.5, widthMm: 100, heightMm: 5, fontPt: 9 }),
      element({ kind: 'image', field: 'logo', xMm: 165, yMm: 10, widthMm: 30, heightMm: 16, align: 'end' }),
      element({ field: 'clinicName', xMm: 115, yMm: 28, widthMm: 80, heightMm: 5, fontPt: 9.5, bold: true, align: 'end' }),
      element({ field: 'clinicAddress', xMm: 115, yMm: 33, widthMm: 80, heightMm: 9, fontPt: 8, align: 'end' }),
      element({ kind: 'line', field: '', xMm: 15, yMm: 44, widthMm: 180, heightMm: 0.6, color: '#0f4c81' }),
      element({ field: 'patientName', text: words.patient, xMm: 15, yMm: 48, widthMm: 90, heightMm: 5, bold: true }),
      element({ field: 'patientAge', text: words.age, xMm: 105, yMm: 48, widthMm: 40, heightMm: 5 }),
      element({ field: 'date', text: words.date, xMm: 145, yMm: 48, widthMm: 50, heightMm: 5, align: 'end' }),
      element({ field: 'patientCode', xMm: 15, yMm: 54, widthMm: 60, heightMm: 5, fontPt: 9 }),
      element({ kind: 'image', field: 'signature', xMm: 145, yMm: 258, widthMm: 50, heightMm: 14, align: 'center' }),
      element({ field: 'doctorName', xMm: 145, yMm: 273, widthMm: 50, heightMm: 5, fontPt: 9, align: 'center' }),
      element({ field: 'clinicPhone', xMm: 15, yMm: 284, widthMm: 180, heightMm: 5, fontPt: 8, align: 'center', color: '#666666' }),
    ],
  };
}

/** Somebody to draw the pad for: nobody real. */
export const SAMPLE: Record<string, string> = {
  doctorName: 'Dr. Amina Rahman',
  doctorQualifications: 'MBBS, FCPS (Medicine)',
  doctorSpeciality: 'Internal medicine',
  doctorRegistration: 'Reg. 48210',
  doctorPhone: '+1 555 0100',
  doctorEmail: 'doctor@example.com',
  clinicName: 'Riverside Clinic',
  clinicAddress: '12 River Road, Springfield',
  clinicPhone: '+1 555 0110',
  clinicEmail: 'hello@example.com',
  branchName: 'Main clinic',
  branchAddress: '12 River Road, Springfield',
  branchPhone: '+1 555 0110',
  patientName: 'Sam Example',
  patientCode: 'P-000123',
  patientAge: '42 y',
  patientGender: 'Female',
  patientPhone: '+1 555 0199',
  patientAddress: '4 Hill Street, Springfield',
  documentTitle: 'Prescription',
  documentNumber: 'RX-2026-00042',
  date: '14 Sep 2026',
  signedAt: '14 Sep 2026, 10:24',
};

/** A made-up prescription, for trying a pad in two columns. */
export const SAMPLE_RX: PrintRxDto = {
  diagnoses: ['Seasonal allergy'],
  vitals: ['Pulse: 72 bpm', 'BP: 120/80 mmHg'],
  examination: 'Nothing abnormal.',
  medicines: [
    { form: 'Tablet', name: 'Sample medicine', generic: 'Generic name', strength: '10 mg', dose: '1 tablet', taken: 'once daily \u2014 7 days', urdu: 'ایک گولی دن میں ایک بار — ۷ دن تک' },
  ],
  advice: [{ english: 'Contact your doctor if symptoms worsen', urdu: 'اگر علامات بڑھیں تو اپنے ڈاکٹر سے رابطہ کریں' }],
  followUp: null,
};
