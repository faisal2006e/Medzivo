import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ConflictNotice } from '@/components/form/ConflictNotice';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Dialog } from '@/components/ui/Dialog';
import { Field, FormSection } from '@/components/ui/Field';
import { Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { TimeField } from '@/components/ui/TimeField';
import type { EmailTemplateDto } from '@/features/email/types';
import { useReportCatalog } from '../../api';
import {
  DATE_PRESETS,
  WEEK_DAYS,
  fromTimeInput,
  splitRecipients,
  toTimeInput,
  type DatePreset,
  type ReportCadence,
  type ReportScheduleDto,
  type SaveReportScheduleRequest,
  type WeekDay,
} from '../types';

const FORM_ID = 'report-schedule-form';

/** One schedule, asked in the order somebody says it: which report, when, to whom, and how it looks. */
export function ScheduleDialog({
  schedule,
  busy,
  conflict,
  onLoadLatest,
  onSave,
  onClose,
}: {
  schedule: ReportScheduleDto | null;
  busy: boolean;
  /** Somebody else saved it while this was open. */
  conflict: boolean;
  onLoadLatest: () => void;
  onSave: (body: SaveReportScheduleRequest) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const catalog = useReportCatalog();
  const [name, setName] = useState(schedule?.name ?? '');
  const [reportId, setReportId] = useState(schedule?.reportId ?? '');
  const [cadence, setCadence] = useState<ReportCadence>(schedule?.cadence ?? 'daily');
  const [time, setTime] = useState(toTimeInput(schedule?.timeOfDay ?? '21:00:00'));
  const [dayOfWeek, setDayOfWeek] = useState<WeekDay>(schedule?.dayOfWeek ?? 'monday');
  const [dayOfMonth, setDayOfMonth] = useState(String(schedule?.dayOfMonth ?? 1));
  const [preset, setPreset] = useState<DatePreset | ''>(schedule?.datePreset ?? 'yesterday');
  const [recipients, setRecipients] = useState((schedule?.recipients ?? []).join(', '));
  const [cc, setCc] = useState((schedule?.cc ?? []).join(', '));
  const [bcc, setBcc] = useState((schedule?.bcc ?? []).join(', '));
  const [copying, setCopying] = useState(cc !== '' || bcc !== '');
  const [together, setTogether] = useState(schedule === null ? true : !schedule.separateCopies);
  const [design, setDesign] = useState(
    schedule?.emailTemplateId == null ? '' : String(schedule.emailTemplateId),
  );
  const [attachFile, setAttachFile] = useState(schedule?.attachFile ?? true);
  const [isActive, setIsActive] = useState(schedule?.isActive ?? true);
  const [tried, setTried] = useState(false);
  const timeField = useRef<HTMLInputElement>(null);

  // The emails the clinic has designed (docs/33). Designing them is a settings screen, so somebody
  // who may schedule reports but not see settings is simply not offered the choice.
  const designs = useQuery({
    queryKey: queryKeys.emailTemplates.list(),
    queryFn: ({ signal }) => apiGet<EmailTemplateDto[]>(API.EMAIL_TEMPLATES.LIST, undefined, signal),
    retry: false,
  });

  const reports = catalog.data?.reports ?? [];
  const chosen = reports.find((report) => report.id === reportId);
  const asksForDates = chosen?.parameters.some((parameter) => parameter.kind === 'dateRange') ?? false;
  const forReports = (designs.data ?? []).filter((one) => one.kind === 'report' && one.isActive);
  const incomplete =
    name.trim() === '' ||
    reportId === '' ||
    splitRecipients(recipients).length === 0;

  const chooseReport = (next: string) => {
    // Most schedules are called what their report is called: that much is filled in, until somebody types.
    if (name.trim() === '' || name === chosen?.name) {
      setName(reports.find((report) => report.id === next)?.name ?? name);
    }
    setReportId(next);
  };

  const submit = () =>
    onSave({
      name,
      reportId,
      cadence,
      timeOfDay: fromTimeInput(time),
      dayOfWeek,
      dayOfMonth: Number(dayOfMonth) || 1,
      arguments: schedule?.arguments ?? null,
      datePreset: asksForDates && preset !== '' ? preset : null,
      recipients: splitRecipients(recipients),
      // A copy each means nobody sees the others, so there is nobody to copy in.
      cc: together ? splitRecipients(cc) : [],
      bcc: together ? splitRecipients(bcc) : [],
      separateCopies: !together,
      emailTemplateId: design === '' ? null : Number(design),
      attachFile,
      isActive,
      rowVersion: schedule?.rowVersion ?? null,
    });

  return (
    <Dialog
      title={schedule === null ? t('reports.schedules.add') : t('reports.schedules.edit')}
      description={schedule?.name}
      wide
      dismissOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          {incomplete ? (
            <p className="me-auto self-center text-sm text-graphite-600">
              {t('reports.schedules.missing')}
            </p>
          ) : null}
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            type="submit"
            form={FORM_ID}
            variant="primary"
            busy={busy}
            disabled={incomplete}
          >
            {schedule === null ? t('reports.schedules.add') : t('common.saveChanges')}
          </Button>
        </>
      }
    >
      {conflict ? (
        <div className="mb-6">
          <ConflictNotice onLoad={onLoadLatest} />
        </div>
      ) : null}

      <form
        id={FORM_ID}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (time === '') {
            timeField.current?.focus();
            // To the middle: what is missing is said under the field.
            timeField.current?.scrollIntoView?.({ block: 'center' });
          } else if (!incomplete) submit();
        }}
      >
        <FormSection title={t('reports.schedules.what')} hint={t('reports.schedules.runsAsYou')}>
          <Field label={t('reports.schedules.report')} required>
            <Select
              value={reportId}
              onChange={chooseReport}
              options={reports.map((report) => ({ value: report.id, label: report.name }))}
            />
          </Field>
          <Field label={t('reports.schedules.name')} required>
            <Input value={name} onChange={setName} />
          </Field>
          {asksForDates ? (
            <Field label={t('reports.schedules.covering')} hint={t('reports.schedules.coveringHint')}>
              <Select
                value={preset}
                searchable={false}
                onChange={(value) => setPreset(value as DatePreset)}
                options={DATE_PRESETS.map((one) => ({
                  value: one,
                  label: t(`reports.schedules.presets.${one}`),
                }))}
              />
            </Field>
          ) : null}
        </FormSection>

        <FormSection title={t('reports.schedules.when')}>
          <Field label={t('reports.schedules.howOften')}>
            <Select
              value={cadence}
              searchable={false}
              onChange={(value) => setCadence(value as ReportCadence)}
              options={(['daily', 'weekly', 'monthly'] as const).map((one) => ({
                value: one,
                label: t(`reports.schedules.cadences.${one}`),
              }))}
            />
          </Field>
          {cadence === 'weekly' ? (
            <Field label={t('reports.schedules.onDay')}>
              <Select
                value={dayOfWeek}
                searchable={false}
                onChange={(value) => setDayOfWeek(value as WeekDay)}
                options={WEEK_DAYS.map((day) => ({
                  value: day,
                  label: t(`reports.schedules.days.${day}`),
                }))}
              />
            </Field>
          ) : null}
          {cadence === 'monthly' ? (
            <Field label={t('reports.schedules.onDate')} hint={t('reports.schedules.onDateHint')}>
              <Input
                type="number"
                min={1}
                max={28}
                value={dayOfMonth}
                onChange={setDayOfMonth}
                className="sm:max-w-44"
              />
            </Field>
          ) : null}
          {/* Said at the field: a time is taken over when the field is left, too late for a button that is off. */}
          <Field
            label={t('reports.schedules.at')}
            hint={t('reports.schedules.atHint')}
            required
            errors={tried && time === '' ? [t('validation.required')] : undefined}
          >
            <TimeField ref={timeField} value={time} onChange={setTime} className="sm:max-w-44" />
          </Field>
          <div className="col-span-full">
            <Checkbox
              label={t('reports.schedules.active')}
              hint={t('reports.schedules.activeHint')}
              checked={isActive}
              onChange={setIsActive}
            />
          </div>
        </FormSection>

        <FormSection title={t('reports.schedules.recipientsTitle')}>
          <Field
            label={t('reports.schedules.recipients')}
            hint={t('reports.schedules.recipientsHint')}
            required
            wide
          >
            <Textarea rows={2} value={recipients} onChange={setRecipients} />
          </Field>
          {together && copying ? (
            <>
              <Field label={t('reports.schedules.cc')} hint={t('reports.schedules.ccHint')}>
                <Input value={cc} onChange={setCc} />
              </Field>
              <Field label={t('reports.schedules.bcc')} hint={t('reports.schedules.bccHint')}>
                <Input value={bcc} onChange={setBcc} />
              </Field>
            </>
          ) : null}
          {together && !copying ? (
            <div className="col-span-full -mt-2">
              <Button variant="quiet" size="sm" className="-mx-3" onClick={() => setCopying(true)}>
                {t('reports.schedules.addCopies')}
              </Button>
            </div>
          ) : null}
          <div className="col-span-full">
            <Checkbox
              label={t('reports.schedules.each')}
              hint={t('reports.schedules.eachHint')}
              checked={!together}
              onChange={(each) => setTogether(!each)}
            />
          </div>
        </FormSection>

        <FormSection title={t('reports.schedules.message')}>
          {forReports.length > 0 ? (
            <Field label={t('reports.schedules.design')} hint={t('reports.schedules.designHint')}>
              <Select
                value={design}
                onChange={setDesign}
                options={[
                  { value: '', label: t('reports.schedules.designDefault') },
                  ...forReports.map((one) => ({
                    value: String(one.id),
                    label: one.isDefault
                      ? t('reports.schedules.designIsDefault', { name: one.name })
                      : one.name,
                  })),
                ]}
              />
            </Field>
          ) : null}
          <div className="col-span-full">
            <Checkbox
              label={t('reports.schedules.attach')}
              hint={t('reports.schedules.attachHint')}
              checked={attachFile}
              onChange={setAttachFile}
            />
          </div>
        </FormSection>
      </form>
    </Dialog>
  );
}
