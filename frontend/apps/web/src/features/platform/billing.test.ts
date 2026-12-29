import { describe, expect, it } from 'vitest';
import { addMonths, paidUntilAfter, priceFor } from './billing';

/** The server's rules (ClinicTests), mirrored for the payment dialog's preview. */
describe('billing', () => {
  it('adds months as .NET does, the day clamped to the month’s end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-09-29', 1)).toBe('2026-10-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
  });

  it('starts paid months after the trial, never cutting it short', () => {
    expect(paidUntilAfter({ trialEndsAt: '2026-09-28', paidUntil: null }, '2026-09-20', 1)).toBe(
      '2026-10-28',
    );
  });

  it('runs paid months on from the last paid day', () => {
    expect(
      paidUntilAfter({ trialEndsAt: '2026-09-28', paidUntil: '2026-10-28' }, '2026-10-25', 3),
    ).toBe('2027-01-28');
  });

  it('starts from the payment’s date with no trial and nothing paid', () => {
    expect(paidUntilAfter({ trialEndsAt: null, paidUntil: null }, '2026-09-15', 1)).toBe(
      '2026-10-14',
    );
  });

  it('prices months at the plan’s monthly price', () => {
    expect(priceFor('29.0000', 3)).toBe('87.00');
    expect(priceFor('0', 12)).toBe('0.00');
    expect(priceFor('', 1)).toBe('');
  });
});
