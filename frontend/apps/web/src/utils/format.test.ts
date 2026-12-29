import { describe, expect, it } from 'vitest';
import {
  createFormatter,
  DEFAULT_REGIONAL,
  formatSettingsFromMe,
  formatSettingsFromRegional,
} from './format';
import { NBSP } from './money';

/** An amount written with the UK defaults, some of them changed. */
function money(regional: Partial<typeof DEFAULT_REGIONAL>, value: string): string {
  return createFormatter(formatSettingsFromRegional({ ...DEFAULT_REGIONAL, ...regional })).money(
    value,
  );
}

describe('business formatter', () => {
  it('writes a BusinessDate in the business format without shifting it by any time zone', () => {
    // A zone far west of UTC would move an instant to the previous day; a calendar date must not move.
    const format = createFormatter({ dateFormat: 'DD/MM/YYYY', timeZone: 'America/Los_Angeles' });
    expect(format.date('2026-09-13')).toBe('13/09/2026');
    expect(format.dayOf('2026-09-13')).toBe('2026-09-13');
  });

  it("shows an instant on the business's clock", () => {
    const karachi = createFormatter({ timeZone: 'Asia/Karachi', timeFormat: '24h' });
    // 20:30 UTC is 01:30 the next day in Karachi (UTC+5).
    expect(karachi.date('2026-09-13T20:30:00.000Z')).toBe('14/09/2026');
    expect(karachi.time('2026-09-13T20:30:00.000Z')).toBe('01:30');
  });

  it('falls back to the browser zone for a zone Intl does not know (a Windows id)', () => {
    const format = createFormatter({ timeZone: 'Pakistan Standard Time' });
    expect(format.date('2026-09-13')).toBe('13/09/2026');
  });

  it('parses typed dates in the business format, and ISO always', () => {
    const format = createFormatter({ dateFormat: 'DD/MM/YYYY' });
    expect(format.parseDate('3/9/2026')).toBe('2026-09-03');
    expect(format.parseDate('2026-09-03')).toBe('2026-09-03');
    expect(format.parseDate('31/02/2026')).toBeNull();
    const us = createFormatter({ dateFormat: 'MM/DD/YYYY' });
    expect(us.parseDate('09/03/2026')).toBe('2026-09-03');
  });

  it('formats numbers with the business separators', () => {
    const format = createFormatter({
      currency: {
        code: 'EUR',
        symbol: '€',
        decimals: 2,
        symbolPosition: 'after',
        thousandsSeparator: '.',
        decimalSeparator: ',',
      },
    });
    expect(format.number(1234.5)).toBe('1.234,5');
    expect(format.number('1234.567', { decimals: 2 })).toBe('1.234,57');
    expect(format.money('1234.5')).toBe(`1.234,50${NBSP}€`);
  });

  it('takes the session settings: the regional block drives dates, clock and money', () => {
    const settings = formatSettingsFromMe({
      business: { name: 'Corner Store', logoPath: null },
      regional: {
        ...DEFAULT_REGIONAL,
        country: 'PK',
        timeZone: 'Asia/Karachi',
        timeFormat: '12h',
        numberFormat: 'southAsian',
        currency: 'PKR',
        currencyDecimals: 0,
      },
    });
    const format = createFormatter(settings);
    expect(format.datePattern).toBe('DD/MM/YYYY');
    expect(format.money('2500')).toBe(`Rs${NBSP}2,500`);
    expect(format.money('1250000')).toBe(`Rs${NBSP}12,50,000`);
    expect(format.settings.timeFormat).toBe('12h');
  });

  it('is set up for the United Kingdom until the session says otherwise', () => {
    const format = createFormatter();
    expect(format.money('1234.5')).toBe('£1,234.50');
    expect(format.money('-3.5')).toBe('-£3.50');
    expect(format.datePattern).toBe('DD/MM/YYYY');
    expect(format.settings.timeFormat).toBe('24h');
    expect(format.settings.timeZone).toBe('Europe/London');
    expect(format.isWeekend(6)).toBe(true);
    expect(format.isWeekend(0)).toBe(true);
  });

  it('writes money exactly as the server does for every number format', () => {
    // The expected strings are RegionalFormatterTests' (backend) — the two must agree.
    expect(money({}, '1234567.891')).toBe('£1,234,567.89');
    expect(money({ numberFormat: 'european', currency: 'EUR' }, '1250')).toBe(`1.250,00${NBSP}€`);
    expect(
      money({ numberFormat: 'southAsian', currency: 'PKR', currencyDecimals: 0 }, '125000'),
    ).toBe(`Rs${NBSP}1,25,000`);
    expect(money({ currencyDisplay: 'code' }, '5')).toBe(`GBP${NBSP}5.00`);
    expect(money({ currency: 'XAF' }, '5')).toBe(`XAF${NBSP}5.00`);
    expect(money({ numberFormat: 'swiss', currency: 'CHF' }, '1234.5')).toBe(`CHF${NBSP}1’234.50`);
    expect(
      createFormatter(
        formatSettingsFromRegional({ ...DEFAULT_REGIONAL, numberFormat: 'spaced' }),
      ).number('1234567.891', { decimals: 2 }),
    ).toBe('1\u202F234\u202F567,89');
  });
});
