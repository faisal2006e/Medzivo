import { afterEach, describe, expect, it } from 'vitest';
import { makeReport } from '@/test/reports';
import { daysBetween, presetOf, presetRange } from './dates';
import { recentReports, rememberedRun, rememberRun, runFromSearch, searchFromRun } from './run';

const TODAY = '2026-09-14';

describe('date presets', () => {
  it('mean what the server means, on the business calendar', () => {
    expect(presetRange('today', TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(presetRange('yesterday', TODAY)).toEqual({ from: '2026-09-13', to: '2026-09-13' });
    expect(presetRange('week', TODAY)).toEqual({ from: '2026-09-08', to: TODAY });
    expect(presetRange('month', TODAY)).toEqual({ from: '2026-09-01', to: TODAY });
    expect(presetRange('lastMonth', TODAY)).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    expect(presetRange('year', TODAY)).toEqual({ from: '2026-01-01', to: TODAY });
  });

  it('cross the year and leap days without a time zone', () => {
    expect(presetRange('lastMonth', '2027-01-05')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(presetRange('lastMonth', '2028-03-01')).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(daysBetween('2024-09-13', '2026-09-14')).toBe(731);
  });

  it('recognise a range that is a preset today', () => {
    expect(presetOf('2026-09-01', TODAY, TODAY)).toBe('month');
    expect(presetOf('2026-09-02', TODAY, TODAY)).toBeNull();
  });
});

describe('a run in the address', () => {
  const report = makeReport();

  it('carries a preset by name, so this month next month is next month', () => {
    const run = runFromSearch(report, '?preset=week&branchId=2', TODAY);
    expect(run).toEqual({
      args: { from: '2026-09-08', to: TODAY, branchId: '2' },
      preset: 'week',
    });
    expect(searchFromRun(run)).toBe('?preset=week&branchId=2');
    expect(runFromSearch(report, searchFromRun(run), '2026-10-20').args.from).toBe('2026-10-14');
  });

  it('keeps hand-picked dates as dates', () => {
    const run = runFromSearch(report, '?from=2026-08-03&to=2026-08-09', TODAY);
    expect(run).toEqual({ args: { from: '2026-08-03', to: '2026-08-09' }, preset: null });
    expect(searchFromRun(run)).toBe('?from=2026-08-03&to=2026-08-09');
  });

  it("starts from the report's own preset, and reads only what the report asks for", () => {
    expect(runFromSearch(report, '?doctorId=9&planet=mars', TODAY)).toEqual({
      args: { from: '2026-09-01', to: TODAY },
      preset: 'month',
    });
  });

  it('fills an "as of" date with today', () => {
    const due = makeReport({
      id: 'follow-ups-due',
      parameters: [
        { kind: 'date', required: true, default: 'today', arguments: ['on'] },
        { kind: 'doctor', required: false, default: null, arguments: ['doctorId'] },
      ],
    });
    expect(runFromSearch(due, '?doctorId=5', TODAY).args).toEqual({
      on: TODAY,
      doctorId: '5',
    });
  });
});

describe('remembered runs', () => {
  afterEach(() => localStorage.clear());

  it('are kept per user and report, and list the recent reports newest first', () => {
    rememberRun(7, 'consultations-daily', { args: { from: '2026-09-01', to: TODAY }, preset: 'month' });
    rememberRun(7, 'lab-tests', { args: {}, preset: null });
    rememberRun(7, 'consultations-daily', { args: { from: '2026-09-01', to: TODAY }, preset: 'month' });

    expect(recentReports(7)).toEqual(['consultations-daily', 'lab-tests']);
    expect(recentReports(8)).toEqual([]);
    expect(rememberedRun(7, 'consultations-daily')).toEqual({
      args: { from: '2026-09-01', to: TODAY },
      preset: 'month',
    });
  });

  it('survive garbage in storage as nothing remembered', () => {
    localStorage.setItem('medicore.reports.7.consultations-daily', '{"args": 5}');
    localStorage.setItem('medicore.reports.7.recent', 'not json');
    expect(rememberedRun(7, 'consultations-daily')).toBeNull();
    expect(recentReports(7)).toEqual([]);
  });
});
