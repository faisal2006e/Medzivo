import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { blankToNull } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Section as PagePart } from '@/components/ui/Card';
import { DetailItem } from '@/components/ui/DetailItem';
import { useToast } from '@/components/ui/toast';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { Sheet, SheetPart, SheetSignature } from '@/features/clinical/Sheet';
import { TextBlock } from '@/features/clinical/TextBlock';
import type { ClinicalTemplateDto, EncounterDto } from '@/types/api';
import { useFormat } from '@/utils/format';
import { notesOf, SECTIONS, sectionMax, type Section } from '../api';
import { mainFirst } from '../diagnoses';
import { FollowUpPart } from './FollowUpPart';

const AFTER_ASSESSMENT = SECTIONS.indexOf('assessment') + 1;

/**
 * A finished consultation, to read: the same sheet it was written on, with the signature at its foot.
 * Correcting one adds an amendment: what it said, what it says, why, who.
 */
export function SignedNotes({
  heading,
  encounter,
  template,
  mayAmend,
  onPlanFollowUp,
}: {
  heading: string;
  encounter: EncounterDto;
  template: ClinicalTemplateDto | null;
  mayAmend: boolean;
  /** Left out when this person may not plan one, or the visit was cancelled. */
  onPlanFollowUp?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [amending, setAmending] = useState<Section | null>(null);
  const answers = notesOf(encounter).templateValues;
  const words = (type: string, value: string) =>
    type === 'yesno' ? t(value === 'yes' ? 'common.yes' : 'common.no') : type === 'date' ? format.date(value) : value;
  const unwritten = SECTIONS.filter((section) => !encounter[section]);
  const part = (section: Section) =>
    encounter[section] ? (
      <SheetPart key={section} label={t(`encounters.sections.${section}`)}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <TextBlock>{encounter[section]}</TextBlock>
            {encounter.amendments.some((one) => one.section === section) ? (
              <p className="mt-1 text-xs text-graphite-500">{t('encounters.amended')}</p>
            ) : null}
          </div>
          {mayAmend ? (
            <Button
              size="sm"
              variant="quiet"
              className="-my-1.5 -me-3"
              aria-label={t('encounters.amendPart', { part: t(`encounters.sections.${section}`) })}
              onClick={() => setAmending(section)}
            >
              {t('encounters.amend')}
            </Button>
          ) : null}
        </div>
      </SheetPart>
    ) : null;
  return (
    <div className="space-y-8">
      <Sheet heading={heading}>
        {template && Object.keys(answers).length > 0
          ? template.sections.map((section) => {
              const filled = section.fields.filter((field) => answers[field.key]);
              return filled.length > 0 ? (
                <SheetPart key={section.key} label={section.title}>
                  <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
                    {filled.map((field) => (
                      <DetailItem key={field.key} label={field.unit ? `${field.label} (${field.unit})` : field.label} wide={field.type === 'longText'}>
                        <span className="whitespace-pre-wrap">{words(field.type, answers[field.key]!)}</span>
                      </DetailItem>
                    ))}
                  </dl>
                </SheetPart>
              ) : null;
            })
          : null}
        {SECTIONS.slice(0, AFTER_ASSESSMENT).map(part)}
        <SheetPart label={t('encounters.diagnoses')}>
          {encounter.diagnoses.length === 0 ? (
            <p className="text-base text-graphite-500">{t('encounters.noDiagnoses')}</p>
          ) : (
            <ul className="space-y-2">
              {mainFirst(encounter.diagnoses).map(({ line }) => (
                <li key={`${line.code}:${line.name}`} className="text-base text-ink">
                  <span className="font-medium">{line.name}</span>
                  <span className="ms-2 text-sm text-graphite-500">
                    {[
                      line.code,
                      line.isPrimary ? t('encounters.primary') : null,
                      t(line.isConfirmed ? 'encounters.confirmed' : 'encounters.provisional'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {line.notes ? <p className="text-sm text-graphite-600">{line.notes}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </SheetPart>
        {SECTIONS.slice(AFTER_ASSESSMENT).map(part)}
        <FollowUpPart
          patientId={encounter.patientId}
          encounterId={encounter.id}
          dueOn={encounter.followUpOn}
          onPlan={onPlanFollowUp}
        />
        {encounter.doctorNotes ? (
          <SheetPart label={t('encounters.doctorNotes')} hint={t('encounters.doctorNotesHint')}>
            <TextBlock>{encounter.doctorNotes}</TextBlock>
          </SheetPart>
        ) : null}
        {mayAmend && unwritten.length > 0 ? (
          <SheetPart label={t('encounters.leftEmpty')}>
            <div className="-ms-3 -mt-1.5 flex flex-wrap">
              {unwritten.map((section) => (
                <Button
                  key={section}
                  size="sm"
                  variant="quiet"
                  aria-label={t('encounters.amendPart', { part: t(`encounters.sections.${section}`) })}
                  onClick={() => setAmending(section)}
                >
                  {t(`encounters.sections.${section}`)}
                </Button>
              ))}
            </div>
          </SheetPart>
        ) : null}
        {encounter.signedAt ? (
          <SheetSignature>
            <p className="font-medium text-ink">
              {t('encounters.signedBy', { name: encounter.doctorName, when: format.dateTime(encounter.signedAt) })}
            </p>
            {encounter.isIntact === false ? null : (
              <p>
                {t(
                  // An amendment is signed anew, so the record matches its signature although its text has changed.
                  encounter.amendments.length > 0
                    ? 'encounters.intactAmended'
                    : encounter.isIntact
                      ? 'encounters.intact'
                      : 'encounters.signedHint',
                )}
              </p>
            )}
            {encounter.releasedAt ? (
              <p>{t('encounters.givenOn', { when: format.dateTime(encounter.releasedAt) })}</p>
            ) : null}
          </SheetSignature>
        ) : null}
      </Sheet>
      {encounter.amendments.length > 0 ? (
        <PagePart title={t('encounters.amendments')} hint={t('encounters.amendmentsHint')}>
          <ol className="divide-y divide-rule-subtle border-t border-rule-subtle">
            {encounter.amendments.map((one) => (
              <li key={one.id} className="space-y-3 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <h3 className="text-base font-medium text-ink">{t(`encounters.sections.${one.section as Section}`)}</h3>
                  <p className="text-xs text-graphite-500">{/* Only the doctor whose record it is may amend it. */}
                    {[encounter.doctorName, format.dateTime(one.at)].join(' · ')}</p>
                </div>
                <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
                  <DetailItem label={t('encounters.before')}>
                    <span className="whitespace-pre-wrap text-graphite-600">{one.before ?? t('encounters.nothingWritten')}</span>
                  </DetailItem>
                  <DetailItem label={t('encounters.after')}>
                    <span className="whitespace-pre-wrap">{one.after ?? t('encounters.nothingWritten')}</span>
                  </DetailItem>
                  <DetailItem label={t('fields.reason')} wide>
                    {one.reason}
                  </DetailItem>
                </dl>
              </li>
            ))}
          </ol>
        </PagePart>
      ) : null}
      {amending ? <AmendDialog encounter={encounter} section={amending} onClose={() => setAmending(null)} /> : null}
    </div>
  );
}

function AmendDialog({ encounter, section, onClose }: { encounter: EncounterDto; section: Section; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateClinical();
  const fields = useMemo<FieldSpec[]>(
    () => [
      { name: 'text', label: t(`encounters.sections.${section}`), kind: 'long', rows: 8, max: sectionMax(section) },
      { name: 'reason', label: t('encounters.amendReason'), required: true, max: 1000 },
    ],
    [section, t],
  );
  return (
    <FieldsDialog
      title={t('encounters.amendTitle')}
      description={t('encounters.amendBody')}
      submitLabel={t('encounters.amend')}
      fields={fields}
      values={{ text: encounter[section] ?? '', reason: '' }}
      onClose={onClose}
      onSubmit={async (values) => {
        await apiPost<EncounterDto>(API.ENCOUNTERS.ACTION(encounter.id, 'amend'), {
          section,
          text: blankToNull(values.text),
          reason: values.reason.trim(),
        });
        toast.success(t('encounters.amendedDone'));
        void invalidate();
        onClose();
      }}
    />
  );
}
