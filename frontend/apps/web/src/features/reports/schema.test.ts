import { describe, expect, it } from 'vitest';
import { t } from '@/i18n';
import { makeReport } from '@/test/reports';
import {
  EMPTY_RUN_FORM,
  formValuesToRun,
  runFormSchema,
  runToFormValues,
  type RunFormValues,
} from './schema';

const TODAY = '2026-09-14';

const fieldErrors = (report: ReturnType<typeof makeReport>, values: Partial<RunFormValues>) => {
  const result = runFormSchema(report, t).safeParse({ ...EMPTY_RUN_FORM, ...values });
  return result.success
    ? {}
    : Object.fromEntries(result.error.issues.map((issue) => [issue.path.join('.'), issue.message]));
};

describe('the Run dialog schema', () => {
  const report = makeReport();

  it('asks for both dates of a required range, in order, at most two years and a day apart', () => {
    expect(fieldErrors(report, { from: '', to: '' })).toEqual({
      from: 'Choose both dates.',
      to: 'Choose both dates.',
    });
    expect(fieldErrors(report, { from: '2026-09-10', to: '2026-09-01' })).toEqual({
      to: 'The end is before the start.',
    });
    expect(fieldErrors(report, { from: '2024-09-12', to: TODAY })).toEqual({
      to: 'At most 731 days at a time.',
    });
    expect(fieldErrors(report, { from: '2024-09-13', to: TODAY })).toEqual({});
  });

  it('checks only the questions the report asks', () => {
    // Daily consultations asks no patient: whatever the fields hold is not its concern.
    expect(fieldErrors(report, { from: '2026-09-01', to: TODAY, patientId: 'lots' })).toEqual({});

    const due = makeReport({
      parameters: [
        { kind: 'date', required: true, default: 'today', arguments: ['on'] },
        { kind: 'doctor', required: true, default: null, arguments: ['doctorId'] },
      ],
    });
    expect(fieldErrors(due, { on: '' })).toEqual({
      on: 'Choose a date.',
      doctorId: 'Choose one.',
    });
  });
});

describe('the form and the run', () => {
  const report = makeReport();

  it("start from the report's preset, re-read against today", () => {
    expect(runToFormValues(report, null, TODAY)).toMatchObject({
      preset: 'month',
      from: '2026-09-01',
      to: TODAY,
    });
    // "This month", remembered in August, is September now.
    expect(
      runToFormValues(
        report,
        { args: { from: '2026-08-01', to: '2026-08-31', branchId: '2' }, preset: 'month' },
        TODAY,
      ),
    ).toMatchObject({ preset: 'month', from: '2026-09-01', to: TODAY, branchId: '2' });
    // Hand-picked dates stay, and are called what they are.
    expect(
      runToFormValues(
        report,
        { args: { from: '2026-08-03', to: '2026-08-09' }, preset: null },
        TODAY,
      ),
    ).toMatchObject({ preset: 'custom', from: '2026-08-03', to: '2026-08-09' });
  });

  it('submit only the arguments the report asks for, and a preset only while its dates stand', () => {
    const values: RunFormValues = {
      ...EMPTY_RUN_FORM,
      preset: 'month',
      from: '2026-09-01',
      to: TODAY,
      branchId: '2',
      doctorId: '9',
    };
    expect(formValuesToRun(report, values, TODAY)).toEqual({
      args: { from: '2026-09-01', to: TODAY, branchId: '2' },
      preset: 'month',
    });
    expect(formValuesToRun(report, { ...values, from: '2026-09-02' }, TODAY).preset).toBeNull();
  });
});
