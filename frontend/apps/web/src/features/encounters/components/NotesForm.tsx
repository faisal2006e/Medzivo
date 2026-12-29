import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '@/components/ui/Button';
import { DateField } from '@/components/ui/DateField';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Input, Textarea } from '@/components/ui/Input';
import { Segmented } from '@/components/ui/Segmented';
import { Select } from '@/components/ui/Select';
import { DIAGNOSIS_LOOKUP } from '@/features/clinical/branches';
import { Sheet, SheetPart, SheetWriting } from '@/features/clinical/Sheet';
import type { ClinicalTemplateDto, DiagnosisLine, TemplateField } from '@/types/api';
import { useFormat } from '@/utils/format';
import { SECTIONS, sectionMax, type Notes, type Section } from '../api';
import { addDiagnosis, mainFirst, makeMain, removeDiagnosis } from '../diagnoses';
import { FollowUpPart } from './FollowUpPart';

const SHORT: ReadonlySet<Section> = new Set(['chiefComplaint']);
const MAX_DIAGNOSES = 30;
/** The diagnoses follow what the doctor makes of it, and the plan follows them. */
const AFTER_ASSESSMENT = SECTIONS.indexOf('assessment') + 1;

/** What the doctor writes in a visit, on one sheet: the template's questions, the notes, the diagnoses, the plan. */
export function NotesForm({
  heading,
  visit,
  notes,
  templates,
  errors,
  onChange,
  onPlanFollowUp,
}: {
  /** Which visit this is, at the head of the sheet. */
  heading: string;
  visit: { patientId: number; encounterId: number };
  notes: Notes;
  templates: ClinicalTemplateDto[];
  /** The server's objections, by field. */
  errors: Record<string, string>;
  onChange: (over: Partial<Notes>) => void;
  /** Left out when this person may not plan one. */
  onPlanFollowUp?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const today = useFormat().today();
  const template = templates.find((one) => one.id === notes.templateId) ?? null;
  const part = (section: Section) => (
    <SheetWriting
      key={section}
      label={t(`encounters.sections.${section}`)}
      error={errors[section]}
      short={SHORT.has(section)}
      maxLength={sectionMax(section)}
      value={notes[section] ?? ''}
      onChange={(value) => onChange({ [section]: value })}
    />
  );
  return (
    <Sheet
      heading={heading}
      actions={
        templates.length > 0 ? (
          <Select
            size="sm"
            aria-label={t('encounters.template')}
            clearable
            placeholder={t('encounters.noTemplate')}
            panelMinWidth={260}
            triggerClassName="min-w-40 max-w-64"
            value={notes.templateId === null ? '' : String(notes.templateId)}
            options={templates.map((one) => ({ value: String(one.id), label: one.name, ...(one.speciality ? { hint: one.speciality } : {}) }))}
            onChange={(value) => onChange({ templateId: value ? Number(value) : null, templateValues: {} })}
          />
        ) : null
      }
    >
      {template?.sections.map((section) => (
        <SheetPart key={section.key} label={section.title}>
          <div className="grid items-start gap-x-5 gap-y-4 pb-2 sm:grid-cols-2">
            {section.fields.map((field) => (
              <TemplateAnswer
                key={field.key}
                field={field}
                value={notes.templateValues[field.key] ?? ''}
                onChange={(value) => onChange({ templateValues: { ...notes.templateValues, [field.key]: value } })}
              />
            ))}
          </div>
        </SheetPart>
      ))}
      {SECTIONS.slice(0, AFTER_ASSESSMENT).map(part)}
      <SheetPart label={t('encounters.diagnoses')}>
        <Diagnoses lines={notes.diagnoses} error={errors.diagnoses} onChange={(diagnoses) => onChange({ diagnoses })} />
      </SheetPart>
      {SECTIONS.slice(AFTER_ASSESSMENT).map(part)}
      <FollowUpPart {...visit} dueOn={notes.followUpOn || null} onPlan={onPlanFollowUp}>
        <div className="w-44">
          <DateField
            aria-label={t('encounters.followUpOn')}
            aria-invalid={errors.followUpOn ? true : undefined}
            value={notes.followUpOn ?? ''}
            min={today}
            onChange={(value) => onChange({ followUpOn: value || null })}
          />
          <Problem>{errors.followUpOn}</Problem>
        </div>
      </FollowUpPart>
      <SheetWriting
        label={t('encounters.doctorNotes')}
        hint={t('encounters.doctorNotesHint')}
        error={errors.doctorNotes}
        maxLength={20_000}
        value={notes.doctorNotes ?? ''}
        onChange={(value) => onChange({ doctorNotes: value })}
      />
    </Sheet>
  );
}

function Problem({ children }: { children: string | undefined }) {
  return children ? (
    <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-sm text-strike-700">
      <Icon name="alert" size={14} className="mt-0.5" />
      <span>{children}</span>
    </p>
  ) : null;
}

function TemplateAnswer({ field, value, onChange }: { field: TemplateField; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  const label = field.unit ? `${field.label} (${field.unit})` : field.label;
  const input =
    field.type === 'longText' ? (
      <Textarea rows={3} value={value} onChange={onChange} />
    ) : field.type === 'date' ? (
      <DateField value={value} onChange={onChange} className="max-w-44" />
    ) : field.type === 'yesno' || field.type === 'choice' ? (
      <Select
        clearable
        searchable={false}
        value={value}
        options={
          field.type === 'yesno'
            ? [
                { value: 'yes', label: t('common.yes') },
                { value: 'no', label: t('common.no') },
              ]
            : (field.options ?? []).map((option) => ({ value: option, label: option }))
        }
        onChange={onChange}
        {...(field.type === 'yesno' ? { className: 'max-w-44' } : {})}
      />
    ) : (
      <Input
        value={value}
        onChange={onChange}
        inputMode={field.type === 'number' ? 'decimal' : 'text'}
        {...(field.type === 'number' ? { className: 'max-w-44' } : {})}
      />
    );
  return (
    <Field label={label} required={field.required} wide={field.type === 'longText'}>
      {input}
    </Field>
  );
}

/** Coded from the catalogue, or written: the main one first, each provisional or confirmed. */
function Diagnoses({ lines, error, onChange }: { lines: DiagnosisLine[]; error?: string | undefined; onChange: (lines: DiagnosisLine[]) => void }) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  /** Where to go once what was just changed is drawn: to the name to write, or to the first line, and with none left to the search. */
  const next = useRef<'li[data-new] input' | 'li' | null>(null);
  const change = (index: number, over: Partial<DiagnosisLine>) =>
    onChange(lines.map((line, at) => (at === index ? { ...line, ...over } : line)));
  const pick = async (id: string) => {
    if (!id || lines.some((line) => String(line.diagnosisId) === id)) return;
    const [found] = await DIAGNOSIS_LOOKUP.resolveOptions([id]);
    if (found) onChange(addDiagnosis(lines, { diagnosisId: Number(id), code: found.badge ?? null, name: found.label }));
  };
  useEffect(() => {
    if (!next.current) return;
    const at = root.current;
    (at?.querySelector<HTMLElement>(next.current) ?? at?.querySelector<HTMLElement>('button, input'))?.focus();
    next.current = null;
  });
  const full = lines.length >= MAX_DIAGNOSES;
  return (
    <div ref={root}>
      {lines.length > 0 ? (
        <ol className="-mt-1 mb-3 divide-y divide-rule-subtle">
          {mainFirst(lines).map(({ line, index }, place) => (
            <li
              // A line has no id until it is saved, and is replaced as a whole when it is.
              key={index}
              tabIndex={-1}
              data-new={index === lines.length - 1 ? '' : undefined}
              className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-2 rounded-sm py-2.5 first:pt-0 @2xl:grid-cols-[1.25rem_minmax(0,1fr)_auto_auto]"
            >
              <span aria-hidden className="pt-1.5 text-sm text-graphite-500 tabular-nums">
                {place + 1}
              </span>
              <div className="min-w-0 space-y-2">
                {line.diagnosisId === null ? (
                  <Input aria-label={t('encounters.diagnosisName')} placeholder={t('encounters.diagnosisName')} maxLength={250} value={line.name} onChange={(name) => change(index, { name })} />
                ) : (
                  <p className="pt-1 text-base font-medium text-ink">
                    {line.name}
                    {line.code ? <span className="ms-2 text-sm font-normal text-graphite-500">{line.code}</span> : null}
                  </p>
                )}
                <Input aria-label={t('fields.notes')} placeholder={t('fields.notes')} maxLength={1000} value={line.notes ?? ''} onChange={(notes) => change(index, { notes: notes || null })} />
              </div>
              <div className="flex flex-wrap items-center gap-1 @max-2xl:col-span-2 @max-2xl:col-start-2 @max-2xl:-ms-3">
                {line.isPrimary ? (
                  <span className="px-3 text-sm font-medium text-ink">{t('encounters.primary')}</span>
                ) : (
                  <Button
                    size="sm"
                    variant="quiet"
                    aria-label={`${t('encounters.makePrimary')}: ${line.name}`}
                    onClick={() => {
                      next.current = 'li';
                      onChange(makeMain(lines, index));
                    }}
                  >
                    {t('encounters.makePrimary')}
                  </Button>
                )}
                <Segmented
                  label={t('encounters.certainty', { name: line.name })}
                  options={[
                    { value: 'provisional', label: t('encounters.provisional') },
                    { value: 'confirmed', label: t('encounters.confirmed') },
                  ]}
                  value={line.isConfirmed ? 'confirmed' : 'provisional'}
                  onChange={(value) => change(index, { isConfirmed: value === 'confirmed' })}
                />
              </div>
              <span className="@max-2xl:col-start-3 @max-2xl:row-start-1">
                <IconButton
                  size="sm"
                  variant="ghost"
                  icon="close"
                  label={t('encounters.removeDiagnosis', { name: line.name })}
                  onClick={() => {
                    next.current = 'li';
                    onChange(removeDiagnosis(lines, index));
                  }}
                />
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {full ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <div className="max-w-md min-w-56 flex-1">
            <Select aria-label={t('encounters.findDiagnosis')} placeholder={t('encounters.findDiagnosis')} value="" onChange={(id) => void pick(id)} {...DIAGNOSIS_LOOKUP} />
          </div>
          <Button
            variant="ghost"
            // Alone on its line on a phone, where its words start with the field above.
            className="max-sm:-ms-4"
            onClick={() => {
              // "Write your own" means the next thing typed is its name.
              next.current = 'li[data-new] input';
              onChange(addDiagnosis(lines, {}));
            }}
          >
            {t('encounters.writeDiagnosis')}
          </Button>
        </div>
      )}
      <Problem>{error}</Problem>
    </div>
  );
}
