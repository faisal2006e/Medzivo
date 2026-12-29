import type { TFunction } from 'i18next';
import { z } from 'zod';
import {
  daysBetween,
  isRangePreset,
  MAX_RANGE_DAYS,
  presetOf,
  presetRange,
  RANGE_PRESETS,
  type RangePreset,
} from './dates';
import type { ReportRun } from './run';
import { PICKER_KINDS, type ParameterKind, type ReportDescriptorDto } from './types';

/**
 * The Run dialog's form: one field per argument any report can ask for, all
 * strings until submit. The schema is generated from the report's own
 * parameters (docs/10 §3), so it checks only the questions this report asks
 * — and mirrors the server's rules (ReportParameterKinds) for UX: the server
 * checks every run regardless.
 */
export interface RunFormValues {
  /** A date preset, or `custom` for dates chosen by hand. */
  preset: RangePreset | 'custom';
  from: string;
  to: string;
  on: string;
  month: string;
  branchId: string;
  doctorId: string;
  patientId: string;
}

export const EMPTY_RUN_FORM: RunFormValues = {
  preset: 'month',
  from: '',
  to: '',
  on: '',
  month: '',
  branchId: '',
  doctorId: '',
  patientId: '',
};

/** The form field a picker kind fills: `branch` → `branchId`. */
export const PICKER_FIELDS: Record<(typeof PICKER_KINDS)[number], keyof RunFormValues> = {
  branch: 'branchId',
  doctor: 'doctorId',
  patient: 'patientId',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;

export function runFormSchema(report: ReportDescriptorDto, t: TFunction) {
  const asked = new Map<ParameterKind, boolean>(report.parameters.map((p) => [p.kind, p.required]));
  const text = z.string();

  return z
    .object({
      preset: z.enum([...RANGE_PRESETS, 'custom']),
      from: text,
      to: text,
      on: text,
      month: text,
      branchId: text,
      doctorId: text,
      patientId: text,
    })
    .superRefine((values, ctx) => {
      const problem = (path: keyof RunFormValues, message: string) =>
        ctx.addIssue({ code: 'custom', path: [path], message });

      if (asked.has('dateRange')) {
        const required = asked.get('dateRange');
        const { from, to } = values;
        if (from && !ISO_DATE.test(from)) problem('from', t('validation.date'));
        else if (to && !ISO_DATE.test(to)) problem('to', t('validation.date'));
        else if ((required || from || to) && (!from || !to)) {
          if (!from) problem('from', t('reports.dialog.chooseRange'));
          if (!to) problem('to', t('reports.dialog.chooseRange'));
        } else if (from && to && to < from) {
          problem('to', t('reports.dialog.rangeBackwards'));
        } else if (from && to && daysBetween(from, to) > MAX_RANGE_DAYS) {
          problem('to', t('reports.dialog.rangeTooLong', { count: MAX_RANGE_DAYS }));
        }
      }

      if (asked.has('date') && asked.get('date') && !ISO_DATE.test(values.on)) {
        problem('on', t('reports.dialog.chooseDate'));
      }

      if (
        asked.has('month') &&
        (asked.get('month') || values.month) &&
        !ISO_MONTH.test(values.month)
      ) {
        problem('month', t('reports.dialog.chooseMonth'));
      }

      for (const kind of PICKER_KINDS) {
        const field = PICKER_FIELDS[kind];
        if (asked.get(kind) && !values[field]) problem(field, t('validation.selectRequired'));
      }
    });
}

/** The form a run starts from: the report's own defaults, then a remembered or current run over them. */
export function runToFormValues(
  report: ReportDescriptorDto,
  run: ReportRun | null,
  today: string,
): RunFormValues {
  const values: RunFormValues = { ...EMPTY_RUN_FORM };
  for (const parameter of report.parameters) {
    if (parameter.kind === 'dateRange') {
      values.preset = isRangePreset(parameter.default) ? parameter.default : 'custom';
    } else if (parameter.kind === 'date' && parameter.default === 'today') {
      values.on = today;
    } else if (parameter.kind === 'month' && parameter.default === 'current') {
      values.month = today.slice(0, 7);
    }
  }

  if (run) {
    for (const [key, value] of Object.entries(run.args)) {
      if (key in values && key !== 'preset')
        (values as unknown as Record<string, string>)[key] = value;
    }

    if (report.parameters.some((p) => p.kind === 'dateRange')) {
      // Hand-picked dates that happen to be a preset's, today, are shown as that preset.
      values.preset =
        run.preset ??
        (values.from && values.to
          ? (presetOf(values.from, values.to, today) ?? 'custom')
          : values.preset);
    }
  }

  // A preset is re-read against today: "This month", remembered from August, is September now.
  if (isRangePreset(values.preset)) Object.assign(values, presetRange(values.preset, today));
  return values;
}

/**
 * What a submitted form runs: the arguments this report asks for, blanks left
 * out. The preset is kept only while its dates are still the ones on the form.
 */
export function formValuesToRun(
  report: ReportDescriptorDto,
  values: RunFormValues,
  today: string,
): ReportRun {
  const args: Record<string, string> = {};
  let preset: RangePreset | null = null;
  for (const parameter of report.parameters) {
    if (parameter.kind === 'dateRange') {
      if (values.from) args.from = values.from;
      if (values.to) args.to = values.to;
      if (isRangePreset(values.preset)) {
        const range = presetRange(values.preset, today);
        preset = range.from === values.from && range.to === values.to ? values.preset : null;
      }
      continue;
    }

    for (const name of parameter.arguments) {
      const value = (values as unknown as Record<string, string>)[name]?.trim();
      if (value) args[name] = value;
    }
  }

  return { args, preset };
}
