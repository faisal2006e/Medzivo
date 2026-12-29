import type { PrescriptionLine } from '@/types/api';

/**
 * How a medicine is taken, in Urdu, from the English on its line. It is a phrasebook, not a
 * translator: a line with anything it does not know gets no Urdu at all, because half an instruction
 * is worse than none. The doctor sees what it offers before signing, and can write their own.
 */

export const urduDigits = (text: string) =>
  text.replace(/\d/g, (digit) => String.fromCharCode(0x06f0 + Number(digit)));

const tidy = (text: string | null | undefined) =>
  (text ?? '').trim().toLowerCase().replace(/[.,;]+$/, '').replace(/\s+/g, ' ');

/** One of it, several of it, and whether "half" agrees with it as a feminine word. */
const UNITS: [RegExp, string, string, boolean][] = [
  [/^(tab|tabs|tablet|tablets)$/, 'گولی', 'گولیاں', true],
  [/^(cap|caps|capsule|capsules)$/, 'کیپسول', 'کیپسول', false],
  [/^(tsp|teaspoon|teaspoons|teaspoonful)$/, 'چائے کا چمچ', 'چائے کے چمچ', false],
  [/^(drop|drops)$/, 'قطرہ', 'قطرے', false],
  [/^(puff|puffs)$/, 'پف', 'پف', false],
  [/^(sachet|sachets)$/, 'ساشے', 'ساشے', false],
  [/^(unit|units)$/, 'یونٹ', 'یونٹ', false],
  [/^ml$/, 'ملی لیٹر', 'ملی لیٹر', false],
];
const COUNTS = ['', 'ایک', 'دو', 'تین', 'چار', 'پانچ', 'چھ', 'سات', 'آٹھ', 'نو', 'دس'];
const WORDS: Record<string, number> = { half: 0.5, '½': 0.5, '1/2': 0.5, '1½': 1.5, one: 1, two: 2, three: 3, four: 4 };

/** "1 tab" → "ایک گولی". Null when it is not a plain count of something known. */
export function urduDose(dose: string | null, form: string | null = null): string | null {
  const text = tidy(dose);
  const found = /^(\d+(?:\.\d+)?|½|1½|1\/2|half|one|two|three|four)(?: ?a)? ?([a-z]*)$/.exec(text);
  if (!found) return null;
  const count = WORDS[found[1]!] ?? Number(found[1]);
  const unit = UNITS.find(([is]) => is.test(found[2] || tidy(form)));
  if (!unit || !(count > 0)) return null;
  const [, one, many, feminine] = unit;
  if (count === 0.5) return `${feminine ? 'آدھی' : 'آدھا'} ${one}`;
  if (count === 1.5) return `ڈیڑھ ${one}`;
  if (count === 2.5) return `ڈھائی ${many}`;
  const said = COUNTS[count] ?? urduDigits(String(count));
  return `${said} ${count === 1 ? one : many}`;
}

const FREQUENCIES: [RegExp, string][] = [
  [/^(once daily|once a day|one time a day|daily|every day|od)$/, 'دن میں ایک بار'],
  [/^(twice daily|twice a day|two times a day|bd|bid|1-0-1)$/, 'صبح شام'],
  [/^(three times a day|three times daily|thrice daily|thrice a day|tds|tid)$/, 'دن میں تین بار'],
  [/^1-1-1$/, 'صبح، دوپہر، شام'],
  [/^(four times a day|four times daily|qid|qds|1-1-1-1)$/, 'دن میں چار بار'],
  [/^(at night|every night|once at night|0-0-1)$/, 'رات کو'],
  [/^(at bedtime|before sleep|hs)$/, 'سونے سے پہلے'],
  [/^(in the morning|every morning|once in the morning|1-0-0)$/, 'صبح'],
  [/^0-1-0$/, 'دوپہر کو'],
  [/^(every other day|alternate days|on alternate days)$/, 'ایک دن چھوڑ کر'],
  [/^(once a week|once weekly|weekly)$/, 'ہفتے میں ایک بار'],
  [/^(when needed|as needed|if needed|sos|prn)$/, 'ضرورت کے وقت'],
];
const MEALS: Record<PrescriptionLine['meal'], string> = {
  any: '',
  beforeMeal: 'کھانے سے پہلے',
  withMeal: 'کھانے کے ساتھ',
  afterMeal: 'کھانے کے بعد',
  emptyStomach: 'خالی پیٹ',
};
const CONTINUE = 'جاری رکھیں';
const INSTRUCTIONS: [RegExp, string][] = [
  [/^(continue|continued|to continue)$/, CONTINUE],
  [/^(after (food|meals?|a meal))$/, MEALS.afterMeal],
  [/^(before (food|meals?|a meal))$/, MEALS.beforeMeal],
  [/^(with (food|meals?|a meal))$/, MEALS.withMeal],
  [/^on an empty stomach$/, MEALS.emptyStomach],
  [/^with (water|a glass of water)$/, 'پانی کے ساتھ'],
];
const ROUTES: [RegExp, string][] = [
  [/^(oral|orally|po|by mouth)$/, ''],
  [/^(sublingual|under the tongue|sl)$/, 'زبان کے نیچے رکھیں'],
];

/** The Urdu for a part; '' when there is nothing to say, null when it is not in the book. */
const look = (book: [RegExp, string][], text: string | null) => {
  const said = tidy(text);
  return said === '' ? '' : (book.find(([is]) => is.test(said))?.[1] ?? null);
};
const frequency = (text: string | null) => {
  const hours = /^every (\d{1,2}) (?:hours?|hrs?)$/.exec(tidy(text));
  return hours ? `ہر ${urduDigits(hours[1]!)} گھنٹے بعد` : look(FREQUENCIES, text);
};
const duration = (text: string | null) => {
  const said = tidy(text);
  const found = /^(?:for )?(\d{1,3}) (day|week|month)s?$/.exec(said);
  if (!found) return look([[/^(continue|continued|ongoing|to continue)$/, CONTINUE]], text);
  const count = Number(found[1]);
  const unit = { day: 'دن', week: count === 1 ? 'ہفتہ' : 'ہفتے', month: 'ماہ' }[found[2] as 'day' | 'week' | 'month'];
  return `${urduDigits(String(count))} ${unit} تک`;
};

/** What to offer for a line, or null when any part of it is not known. */
export function suggestUrdu(line: PrescriptionLine): string | null {
  const dose = tidy(line.dose) === '' ? '' : urduDose(line.dose, line.form);
  const taken = [dose, frequency(line.frequency), look(ROUTES, line.route), MEALS[line.meal]];
  const after = [duration(line.duration), look(INSTRUCTIONS, line.instructions)];
  if ([...taken, ...after].includes(null)) return null;
  // The number and the times are what matter: without either there is nothing worth saying.
  if (!taken[0] && !taken[1]) return null;
  return [taken.filter(Boolean).join(' '), ...new Set(after.filter(Boolean))].join(' — ');
}

const TOLD = ['dose', 'form', 'route', 'frequency', 'duration', 'meal', 'instructions'] as const;

/** A changed line: once the English on how it is taken changes, the old Urdu may be wrong, so it goes. */
export function changeLine(line: PrescriptionLine, over: Partial<PrescriptionLine>, urdu: boolean): PrescriptionLine {
  const next = { ...line, ...over };
  if ('instructionsUrdu' in over || !TOLD.some((part) => next[part] !== line[part])) return next;
  return { ...next, instructionsUrdu: urdu ? suggestUrdu(next) : null };
}

/** Advice given often, in both languages. */
export const COMMON_ADVICE: { english: string; urdu: string }[] = [
  { english: 'Do not stop medications without medical advice', urdu: 'ڈاکٹر کے مشورے کے بغیر دوا بند نہ کریں' },
  { english: 'Attend regular follow-up appointments', urdu: 'باقاعدگی سے فالو اپ کریں' },
  {
    english: 'Follow a heart-healthy diet rich in vegetables, fruits, whole grains, pulses, nuts, and fish',
    urdu: 'دل کے لیے صحت مند غذا لیں: سبزیاں، پھل، ہول گرینز، دالیں، نٹس اور مچھلی',
  },
  {
    english: 'Avoid high-salt foods such as achar, papad, chips, nimko, processed meat, and canned foods',
    urdu: 'اچار، پاپڑ، چپس، نمکو، پراسیسڈ گوشت اور ڈبہ بند غذا سے پرہیز کریں',
  },
  { english: 'Avoid fried, oily, bakery, and fast foods', urdu: 'تلی ہوئی، تیل والی، بیکری اور فاسٹ فوڈ سے پرہیز کریں' },
  { english: 'Contact your doctor if symptoms worsen', urdu: 'اگر علامات بڑھیں تو اپنے ڈاکٹر سے رابطہ کریں' },
  { english: 'Add light strength exercises if medically allowed', urdu: 'اگر اجازت ہو تو ہلکی طاقت والی ورزش شامل کریں' },
];
export const adviceUrdu = (english: string) =>
  COMMON_ADVICE.find((advice) => tidy(advice.english) === tidy(english))?.urdu ?? '';

export interface AdviceRow {
  english: string;
  urdu: string;
}
/** The advice as rows; the two languages are kept line for line. */
export function adviceRows(notes: string, notesUrdu: string): AdviceRow[] {
  const urdu = notesUrdu.split('\n');
  return notes === '' && notesUrdu === ''
    ? []
    : notes.split('\n').map((english, index) => ({ english, urdu: urdu[index] ?? '' }));
}
export const adviceText = (rows: AdviceRow[]) => ({
  notes: rows.map((row) => row.english).join('\n'),
  notesUrdu: rows.some((row) => row.urdu !== '') ? rows.map((row) => row.urdu).join('\n') : '',
});
