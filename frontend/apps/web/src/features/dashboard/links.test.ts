import { describe, expect, it } from 'vitest';
import { workLinks } from './links';

const filtersOf = (link: string) => new URLSearchParams(link.split('?')[1]);

describe('workLinks', () => {
  const links = workLinks('2026-12-29', '');

  it('opens the waiting room on today’s patients who have arrived', () => {
    const search = filtersOf(links.waiting);
    expect(search.get('when')).toBe('today');
    expect(JSON.parse(search.get('filter_appointments_status')!)).toEqual({
      conditions: [{ operator: 'equals', value: 'Waiting' }],
      logic: 'AND',
    });
  });

  it('counts a follow-up as due up to and including today, unless it is done or cancelled', () => {
    const search = filtersOf(links.followUps);
    expect(JSON.parse(search.get('filter_follow-ups_dueOn')!).conditions).toEqual([
      { operator: 'lessThanOrEqual', value: '2026-12-29' },
    ]);
    expect(JSON.parse(search.get('filter_follow-ups_status')!).conditions).toHaveLength(2);
  });

  it('carries the branch only when one is chosen', () => {
    expect(links.unsigned).not.toContain('branchId');
    expect(filtersOf(workLinks('2026-12-29', '4').unsigned).get('branchId')).toBe('4');
  });
});
