import { describe, expect, it } from 'vitest';
import { factsOf } from './components/ActivityTable';
import { suggestCode } from './pages/NewClinicPage';
import { groupKey, safeReturnUrl } from './pages/LoginPage';

describe('the portal’s small rules', () => {
  it('suggests a clinic’s address from its name', () => {
    expect(suggestCode('Greenfield Stores Ltd.')).toBe('greenfield-stores-ltd');
    expect(suggestCode('  Café Zürich  ')).toBe('cafe-zurich');
    expect(suggestCode('A very long clinic name that goes on and on')).toBe(
      'a-very-long-clinic-name-that-g',
    );
    expect(suggestCode('!!!')).toBe('');
  });

  it('groups an authenticator key in fours', () => {
    expect(groupKey('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(groupKey('ABCDE')).toBe('ABCD E');
  });

  it('follows a return address on this site only', () => {
    expect(safeReturnUrl('/clinics/4?tab=billing')).toBe('/clinics/4?tab=billing');
    expect(safeReturnUrl(null)).toBe('/');
    expect(safeReturnUrl('https://evil.example')).toBe('/');
    expect(safeReturnUrl('//evil.example')).toBe('/');
    expect(safeReturnUrl(String.raw`/\evil.example`)).toBe('/');
    expect(safeReturnUrl('/login?returnUrl=/x')).toBe('/');
  });

  it('takes an activity entry’s details apart into single facts', () => {
    expect(
      factsOf({
        amount: '29.0000',
        months: 1,
        status: { before: 'pastDue', after: 'active' },
        trialEndsAt: { before: '2026-12-01', after: '2026-12-01' },
      }),
    ).toEqual([
      { key: 'amount', now: '29.0000' },
      { key: 'months', now: 1 },
      { key: 'status', was: 'pastDue', now: 'active' },
    ]);
    expect(
      factsOf({
        id: 3,
        before: { name: 'Greenfield', planId: 1, notes: null },
        after: { name: 'Greenfield Stores', planId: 1, notes: null },
      }),
    ).toEqual([
      { key: 'name', was: 'Greenfield', now: 'Greenfield Stores' },
      { key: 'id', now: 3 },
    ]);
    expect(factsOf({ plan: 'Standard', before: 1, after: 2, note: null })).toEqual([
      { key: 'planId', was: 1, now: 2 },
    ]);
    expect(factsOf({ details: { days: 7 }, status: { before: 'trial', after: 'trial' } })).toEqual([
      { key: 'days', now: 7 },
    ]);
    // What the server keeps for itself changes with every save and says nothing.
    expect(
      factsOf({
        before: { everyHours: 24, updatedAt: '2026-12-01T10:00:00Z', rowVersion: 'AAAA' },
        after: { everyHours: 8, updatedAt: '2026-12-02T10:00:00Z', rowVersion: 'AAAB' },
      }),
    ).toEqual([{ key: 'everyHours', was: 24, now: 8 }]);
    expect(factsOf(null)).toEqual([]);
    expect(factsOf({ reason: 'WrongCode', email: null })).toEqual([
      { key: 'reason', now: 'WrongCode' },
    ]);
  });
});
