import { describe, expect, it } from 'vitest';
import { EMPTY_LINE } from './api';
import { adviceRows, adviceText, changeLine, COMMON_ADVICE, suggestUrdu, urduDose } from './urdu';

const line = (over: object) => ({ ...EMPTY_LINE, medicineName: 'X', ...over });

describe('Urdu offered for a medicine', () => {
  it.each([
    [{ dose: '1 tab', frequency: 'once daily', instructions: 'continue' }, 'ایک گولی دن میں ایک بار — جاری رکھیں'],
    [{ dose: '1 tab', frequency: 'Twice daily', duration: 'Continue' }, 'ایک گولی صبح شام — جاری رکھیں'],
    [{ dose: '1 tab', frequency: 'at bedtime', duration: 'continue', instructions: 'Continue.' }, 'ایک گولی سونے سے پہلے — جاری رکھیں'],
    [{ dose: '2 tablets', frequency: 'Every 8 hours', duration: '5 days', meal: 'afterMeal' }, 'دو گولیاں ہر ۸ گھنٹے بعد کھانے کے بعد — ۵ دن تک'],
    [{ dose: '1', form: 'Capsule', frequency: '1-1-1', route: 'Oral' }, 'ایک کیپسول صبح، دوپہر، شام'],
  ])('says %o', (over, urdu) => {
    expect(suggestUrdu(line(over))).toBe(urdu);
  });

  it.each([
    [{ dose: '1-2 tablets', frequency: 'once daily' }],
    [{ dose: '1 tablet', frequency: 'once daily', instructions: 'Stop if a rash appears' }],
    [{ dose: '1 tablet', frequency: 'Monday and Thursday' }],
    [{ dose: '1 tablet', frequency: 'once daily', route: 'Per rectum' }],
    [{ dose: '1 tablet', frequency: 'once daily', duration: 'until reviewed' }],
    [{ dose: '5 mg', frequency: 'once daily' }],
    [{ duration: '5 days' }],
    [{}],
  ])('offers nothing for %o, rather than part of it', (over) => {
    expect(suggestUrdu(line(over))).toBeNull();
  });

  it('counts halves', () => {
    expect(urduDose('½ tablet')).toBe('آدھی گولی');
    expect(urduDose('1/2 tab')).toBe('آدھی گولی');
    expect(urduDose('1.5 tablets')).toBe('ڈیڑھ گولی');
    expect(urduDose('0 tablets')).toBeNull();
  });

  it('never leaves the old Urdu beside a new dose', () => {
    const own = line({ dose: '1 tablet', frequency: 'once daily', instructionsUrdu: 'اپنے الفاظ' });
    expect(changeLine(own, { dose: '2 tablets' }, true).instructionsUrdu).toBe('دو گولیاں دن میں ایک بار');
    expect(changeLine(own, { dose: '2 tablets if needed' }, true).instructionsUrdu).toBeNull();
    expect(changeLine(own, { dose: '2 tablets' }, false).instructionsUrdu).toBeNull();
    expect(changeLine(own, { quantity: '30' }, true).instructionsUrdu).toBe('اپنے الفاظ');
    expect(changeLine(own, { instructionsUrdu: 'نیا' }, true).instructionsUrdu).toBe('نیا');
  });

  it('keeps the two languages of the advice line for line', () => {
    const rows = [{ english: 'First', urdu: '' }, { ...COMMON_ADVICE[1]! }];
    const text = adviceText(rows);
    expect(adviceRows(text.notes, text.notesUrdu)).toEqual(rows);
    expect(adviceRows('', '')).toEqual([]);
  });
});
