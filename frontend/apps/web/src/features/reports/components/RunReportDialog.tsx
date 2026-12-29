import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormDate, FormSelect } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { MonthField } from '@/components/ui/DateField';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Select } from '@/components/ui/Select';
import { useFormat } from '@/utils/format';
import { reportLookup } from '../api';
import { reportDescription, reportName } from '../cells';
import { isRangePreset, presetRange, RANGE_PRESETS } from '../dates';
import type { ReportRun } from '../run';
import {
  formValuesToRun,
  PICKER_FIELDS,
  runFormSchema,
  runToFormValues,
  type RunFormValues,
} from '../schema';
import { PICKER_KINDS, type PickerKind, type ReportDescriptorDto } from '../types';

/** One lookup per picker kind, made once: the dropdown re-queries only when searched. */
const PICKERS = Object.fromEntries(
  PICKER_KINDS.map((kind) => [kind, reportLookup(kind)]),
) as Record<PickerKind, ReturnType<typeof reportLookup>>;

const FORM_ID = 'run-report-form';

/**
 * The questions a report asks before it runs (docs/10 §3: rebuilt on React
 * Hook Form, with a Zod schema generated from the report's parameters). Drawn
 * from the report's own description, so this dialog knows the kinds of
 * question, not the reports, and started from the last run, with a
 * date preset re-read against today.
 */
export function RunReportDialog({
  report,
  initial,
  onClose,
  onRun,
}: {
  report: ReportDescriptorDto;
  /** The run to start from: the one on screen, or the last one remembered. */
  initial: ReportRun | null;
  onClose: () => void;
  onRun: (run: ReportRun) => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const today = format.today();
  const kinds = useMemo(() => new Map(report.parameters.map((p) => [p.kind, p])), [report]);
  const schema = useMemo(() => runFormSchema(report, t), [report, t]);
  const form = useForm<RunFormValues>({
    resolver: zodResolver(schema),
    defaultValues: runToFormValues(report, initial, today),
  });
  // Answered already (the report's own defaults, or the last run): Enter runs it.
  const [ready] = useState(() => schema.safeParse(form.getValues()).success);
  const [chosen, from, to] = useWatch({ control: form.control, name: ['preset', 'from', 'to'] });
  const range = kinds.get('dateRange');

  // Dates changed by hand after a preset are a custom range, whatever was chosen before.
  const preset =
    isRangePreset(chosen) &&
    presetRange(chosen, today).from === from &&
    presetRange(chosen, today).to === to
      ? chosen
      : 'custom';

  const choosePreset = (next: RunFormValues['preset']) => {
    form.setValue('preset', next, { shouldDirty: true });
    if (isRangePreset(next)) {
      const dates = presetRange(next, today);
      form.setValue('from', dates.from, { shouldDirty: true });
      form.setValue('to', dates.to, { shouldDirty: true });
      form.clearErrors(['from', 'to']);
    }
  };

  const submit = form.handleSubmit((values) =>
    onRun(formValuesToRun(report, { ...values, preset }, today)),
  );

  return (
    <Dialog
      title={reportName(report)}
      description={reportDescription(report)}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            type="submit"
            form={FORM_ID}
            data-autofocus={ready ? '' : undefined}
          >
            {t('reports.run')}
          </Button>
        </>
      }
    >
      <form
        id={FORM_ID}
        noValidate
        onSubmit={submit}
        className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-6"
      >
        {range ? (
          <>
            <div className="col-span-full">
              <Field label={t('reports.dialog.period')}>
                <Select
                  value={preset}
                  onChange={(next) => choosePreset(next as RunFormValues['preset'])}
                  searchable={false}
                  options={[...RANGE_PRESETS, 'custom' as const].map((key) => ({
                    value: key,
                    label: t(`reports.presets.${key}`),
                  }))}
                />
              </Field>
            </div>
            <div className="max-[379px]:col-span-full sm:col-span-3">
              <FormDate
                control={form.control}
                name="from"
                label={t('reports.dialog.from')}
                required={range.required}
              />
            </div>
            <div className="max-[379px]:col-span-full sm:col-span-3">
              <FormDate
                control={form.control}
                name="to"
                label={t('reports.dialog.to')}
                required={range.required}
              />
            </div>
          </>
        ) : null}

        {kinds.has('date') ? (
          <div className="col-span-2 sm:col-span-3">
            <FormDate
              control={form.control}
              name="on"
              label={t('reports.params.date')}
              required={kinds.get('date')?.required}
              max={today}
            />
          </div>
        ) : null}

        {kinds.has('month') ? (
          <div className="col-span-2 sm:col-span-3">
            <Controller
              control={form.control}
              name="month"
              render={({ field, fieldState }) => (
                <Field
                  label={t('reports.params.month')}
                  required={kinds.get('month')?.required}
                  errors={fieldState.error?.message ? [fieldState.error.message] : undefined}
                >
                  <MonthField
                    ref={field.ref}
                    name={field.name}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                  />
                </Field>
              )}
            />
          </div>
        ) : null}

        {PICKER_KINDS.filter((kind) => kinds.has(kind)).map((kind) => (
          <div key={kind} className="col-span-2 sm:col-span-3">
            <FormSelect
              control={form.control}
              name={PICKER_FIELDS[kind]}
              label={t(`reports.params.${kind}`)}
              required={kinds.get(kind)?.required}
              clearable={!kinds.get(kind)?.required}
              placeholder={t(`reports.dialog.any.${kind}`)}
              minSearchLength={0}
              {...PICKERS[kind]}
            />
          </div>
        ))}

        {report.parameters.length === 0 ? (
          <p className="col-span-full text-sm text-graphite-600">
            {t('reports.dialog.noQuestions')}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
