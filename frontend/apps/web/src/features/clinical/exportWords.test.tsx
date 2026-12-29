import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { useFollowUpGrid } from '@/features/followUps/useFollowUpGrid';
import { useLabOrderGrid } from '@/features/laboratory/grid';
import { pressureSearch } from '@/features/vitals/VitalsListPage';

/** A file and a printed list say what the list says, also where one column says two things. */
describe('the status in an exported list', () => {
  it('says which follow-up is overdue', () => {
    const { result } = renderHook(() => useFollowUpGrid());
    const { exportText } = result.current.grid.columns.find(({ field }) => field === 'status')!;
    expect(exportText!('planned', { isOverdue: true })).toBe('Planned, overdue');
    expect(exportText!('planned', { isOverdue: false })).toBe('Planned');
  });

  it('says which laboratory request is urgent, while somebody waits for it', () => {
    const { result } = renderHook(() => useLabOrderGrid({ withPatient: true }), {
      wrapper: MemoryRouter,
    });
    const { exportText } = result.current.columns.find(({ field }) => field === 'status')!;
    expect(exportText!('requested', { isUrgent: true })).toBe('Requested, Urgent');
    expect(exportText!('requested', { isUrgent: false })).toBe('Requested');
    expect(exportText!('released', { isUrgent: true })).not.toContain('Urgent');
  });
});

/** What stands in a cell can be typed over it. */
describe('the search over a cell that says two things', () => {
  const overdue = { col: 'isOverdue', type: 'equals', value: 'True' };

  it('finds a follow-up by its status, by being overdue, and by both', () => {
    const { result } = renderHook(() => useFollowUpGrid());
    const { searchFilters } = result.current.grid.columns.find(({ field }) => field === 'status')!;
    expect(searchFilters!('Overdue')).toEqual([overdue]);
    expect(searchFilters!('over')).toEqual([overdue]);
    expect(searchFilters!('Planned, overdue')).toEqual([
      overdue,
      { col: 'status', type: 'contains', value: 'planned' },
    ]);
    expect(searchFilters!('Planned')).toBeNull();
    expect(searchFilters!('')).toBeNull();
  });

  it('finds an urgent laboratory request', () => {
    const { result } = renderHook(() => useLabOrderGrid({ withPatient: true }), {
      wrapper: MemoryRouter,
    });
    const { searchFilters } = result.current.columns.find(({ field }) => field === 'status')!;
    expect(searchFilters!('urgent')).toEqual([{ col: 'isUrgent', type: 'equals', value: 'True' }]);
    expect(searchFilters!('Requested Urgent')).toHaveLength(2);
    expect(searchFilters!('Requested')).toBeNull();
  });

  it('finds a blood pressure as it is written', () => {
    const systolic = { col: 'systolic', type: 'equals', value: '135' };
    const diastolic = { col: 'diastolic', type: 'equals', value: '82' };
    for (const both of ['135/82', '135 / 82', '135-82', '135 82']) expect(pressureSearch(both)).toEqual([systolic, diastolic]);
    expect(pressureSearch('/82')).toEqual([diastolic]);
    expect(pressureSearch('135/')).toEqual([systolic]);
    expect(pressureSearch('135/8')).toEqual([systolic]);
    expect(pressureSearch('135')).toBeNull();
  });
});
