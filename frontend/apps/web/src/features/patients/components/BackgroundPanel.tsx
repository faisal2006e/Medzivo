import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { blankToNull, idOrNull } from '@/components/form';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { DIAGNOSIS_LOOKUP } from '@/features/clinical/branches';
import { useChange } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SEVERITIES,
  choices,
  HISTORY_KINDS,
} from '@/features/clinical/options';
import { useAuth } from '@/hooks/useAuth';
import type {
  AllergyCategory,
  AllergyDto,
  AllergySeverity,
  ConditionDto,
  HistoryEntryDto,
  HistoryKind,
  PatientBackgroundDto,
  SaveAllergyRequest,
  SaveConditionRequest,
  SaveHistoryEntryRequest,
} from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { useBackground } from '../api';

type Kind = 'allergies' | 'conditions' | 'history';
type Editing =
  | { kind: 'allergies'; entry: AllergyDto | null }
  | { kind: 'conditions'; entry: ConditionDto | null }
  | { kind: 'history'; entry: HistoryEntryDto | null; of: HistoryKind }
  | null;

const SEVERITY_TONES: Record<AllergySeverity, Tone> = { mild: 'neutral', moderate: 'flag', severe: 'strike' };

/** What is taken now belongs under what was prescribed; the rest follows in the usual order. */
const HISTORY_ORDER: readonly HistoryKind[] = ['medication', ...HISTORY_KINDS.filter((kind) => kind !== 'medication')];

/** Everything known about a patient before today: allergies, conditions, medicines, history (spec §4). */
export function BackgroundPanel({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can } = useAuth();
  const query = useBackground(patientId);
  const change = useChange();
  const [editing, setEditing] = useState<Editing>(null);
  const [removing, setRemoving] = useState<{ kind: Kind; id: number; name: string } | null>(null);
  const mayEdit = can(P.Clinical.Update);

  if (query.isPending)
    return (
      <div className="max-w-4xl divide-y divide-rule" aria-hidden>
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="grid gap-x-10 gap-y-3 py-5 first:pt-0 md:grid-cols-[14rem_minmax(0,1fr)]">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-9" />
          </div>
        ))}
      </div>
    );
  if (query.isError)
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  const { allergies, conditions, history, medicines } = query.data;

  /** The two things that can be done to an entry, for those who may. */
  const actions = (kind: Kind, id: number, name: string, edit: Editing): EntryActions | undefined =>
    mayEdit ? { name, edit: () => setEditing(edit), remove: () => setRemoving({ kind, id, name }) } : undefined;
  const adding = (edit: Editing) => (mayEdit ? () => setEditing(edit) : undefined);

  return (
    <>
      <div className="max-w-4xl">
        <Group
          title={t('allergies.title')}
          empty={t('allergies.none')}
          onAdd={adding({ kind: 'allergies', entry: null })}
        >
          {allergies.map((entry) => (
            <Entry
              key={entry.id}
              title={entry.substance}
              status={
                entry.isActive ? (
                  <StatusDot tone={SEVERITY_TONES[entry.severity]}>
                    {t(`allergies.severities.${entry.severity}`)}
                  </StatusDot>
                ) : (
                  t('allergies.past')
                )
              }
              detail={[
                t(`allergies.categories.${entry.category}`),
                !entry.isActive && t(`allergies.severities.${entry.severity}`),
                entry.reaction,
                entry.notedOn && t('allergies.noted', { date: format.date(entry.notedOn) }),
              ]}
              past={!entry.isActive}
              actions={actions('allergies', entry.id, entry.substance, { kind: 'allergies', entry })}
            />
          ))}
        </Group>
        <Group
          title={t('conditions.title')}
          empty={t('conditions.none')}
          onAdd={adding({ kind: 'conditions', entry: null })}
        >
          {conditions.map((entry) => (
            <Entry
              key={entry.id}
              title={entry.name}
              code={entry.code}
              status={[
                entry.resolvedOn && t('conditions.resolved'),
                entry.onsetOn && t('conditions.since', { date: format.date(entry.onsetOn) }),
                entry.resolvedOn && t('conditions.until', { date: format.date(entry.resolvedOn) }),
              ]
                .filter(Boolean)
                .join(', ')}
              detail={[entry.notes]}
              past={Boolean(entry.resolvedOn)}
              actions={actions('conditions', entry.id, entry.name, { kind: 'conditions', entry })}
            />
          ))}
        </Group>
        <Group title={t('background.medicines')} empty={t('background.noMedicines')}>
          {medicines.map((medicine, index) => (
            <Entry
              key={index}
              title={medicine.name}
              detail={[
                medicine.dose,
                medicine.frequency,
                medicine.duration,
                `${format.date(medicine.issuedOn)}, ${medicine.doctorName}`,
              ]}
            />
          ))}
        </Group>
        {HISTORY_ORDER.map((of) => (
          <Group
            key={of}
            title={t(`background.kinds.${of}`)}
            empty={t('background.nothing')}
            onAdd={adding({ kind: 'history', entry: null, of })}
          >
            {history
              .filter((entry) => entry.kind === of)
              .map((entry) => (
                <Entry
                  key={entry.id}
                  title={entry.title}
                  status={entry.isCurrent ? t('background.current') : null}
                  detail={[entry.relation, entry.occurredOn && format.date(entry.occurredOn), entry.details]}
                  actions={actions('history', entry.id, entry.title, { kind: 'history', entry, of })}
                />
              ))}
          </Group>
        ))}
      </div>
      {editing ? <EntryDialog key={`${editing.kind}:${editing.entry?.id ?? 'new'}`} patientId={patientId} editing={editing} onClose={() => setEditing(null)} /> : null}
      {removing ? (
        <ConfirmDialog
          title={t('background.removeTitle', { name: removing.name })}
          description={t('background.removeBody')}
          confirmLabel={t('common.remove')}
          pending={change.busy}
          onClose={() => setRemoving(null)}
          onConfirm={() =>
            void change
              .run(() => apiDelete<PatientBackgroundDto>(API.PATIENTS.ENTRY(patientId, removing.kind, removing.id)), t('background.removed'))
              .then(() => setRemoving(null))
          }
        />
      ) : null}
    </>
  );
}

interface EntryActions {
  name: string;
  edit: () => void;
  remove: () => void;
}

/**
 * One part of the background: its name down the edge, what is known beside it. An empty part is a
 * single line, so the page is as long as what is known.
 */
function Group({
  title,
  empty,
  onAdd,
  children,
}: {
  title: string;
  empty: string;
  onAdd?: (() => void) | undefined;
  children: ReactNode[];
}) {
  const { t } = useTranslation();
  return (
    <section className="@container border-t border-rule first:border-t-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 py-3 @3xl:grid-cols-[14rem_minmax(0,1fr)_auto]">
        <h2 className="flex min-h-8 items-center text-base pointer-coarse:min-h-10 font-semibold text-ink">{title}</h2>
        <div className="order-last col-span-2 @3xl:order-none @3xl:col-span-1">
          {children.length === 0 ? (
            <p className="flex min-h-8 items-center text-sm pointer-coarse:min-h-10 text-graphite-500">{empty}</p>
          ) : (
            <ul className="divide-y divide-rule-subtle">{children}</ul>
          )}
        </div>
        {onAdd ? (
          <Button size="sm" variant="ghost" onClick={onAdd} aria-label={`${t('common.add')}: ${title}`}>
            {t('common.add')}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** One thing that is known. What no longer holds stays, in a lighter ink and in words. */
function Entry({
  title,
  code,
  status,
  detail,
  past = false,
  actions,
}: {
  title: string;
  code?: string | null;
  status?: ReactNode;
  detail: (string | null | undefined | false)[];
  past?: boolean;
  actions?: EntryActions | undefined;
}) {
  const { t } = useTranslation();
  return (
    <li className="flex items-start gap-3 py-2.5 text-sm first:pt-1.5 last:pb-1.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <p className={`text-base font-medium ${past ? 'text-graphite-600' : 'text-ink'}`}>{title}</p>
          {code ? <span className="text-graphite-500">{code}</span> : null}
          {status ? <span className="text-graphite-600">{status}</span> : null}
        </div>
        {detail.some(Boolean) ? (
          <p className="whitespace-pre-line text-graphite-600">{detail.filter(Boolean).join(' · ')}</p>
        ) : null}
      </div>
      {actions ? (
        // Taller than the line it stands on: pulled up so that its dots are level with the name.
        <div className="-my-1.5 pointer-coarse:-my-2.5">
          <ActionMenu
            label={t('background.actions', { name: actions.name })}
            items={[
              { key: 'edit', label: t('common.edit'), onSelect: actions.edit },
              { key: 'remove', label: t('common.remove'), danger: true, separated: true, onSelect: actions.remove },
            ]}
          />
        </div>
      ) : null}
    </li>
  );
}

function EntryDialog({ patientId, editing, onClose }: { patientId: number; editing: NonNullable<Editing>; onClose: () => void }) {
  const { t } = useTranslation();
  const today = useFormat().today();
  const { invalidate } = useChange();
  const { kind, entry } = editing;

  const save = async (body: SaveAllergyRequest | SaveConditionRequest | SaveHistoryEntryRequest) => {
    if (entry) await apiPut(API.PATIENTS.ENTRY(patientId, kind, entry.id), body);
    else await apiPost(API.PATIENTS.ENTRIES(patientId, kind), body);
    void invalidate();
    onClose();
  };
  const of = editing.kind === 'history' ? editing.of : null;
  const fields = useMemo<FieldSpec[]>(() => {
    if (kind === 'allergies')
      return [
        { name: 'substance', label: t('allergies.substance'), hint: t('allergies.substanceHint'), required: true, max: 200, wide: true },
        { name: 'category', label: t('allergies.category'), kind: 'select', required: true, options: choices('allergies.categories', ALLERGY_CATEGORIES) },
        { name: 'severity', label: t('allergies.severity'), kind: 'select', required: true, options: choices('allergies.severities', ALLERGY_SEVERITIES) },
        { name: 'reaction', label: t('allergies.reaction'), kind: 'long', rows: 2, max: 1000, wide: true },
        { name: 'notedOn', label: t('allergies.notedOn'), kind: 'date', latest: today },
        { name: 'isActive', label: t('allergies.stillActive'), hint: t('allergies.stillActiveHint'), kind: 'check' },
      ];
    if (kind === 'conditions')
      return [
        { name: 'diagnosisId', label: t('conditions.diagnosis'), hint: t('conditions.diagnosisHint'), kind: 'select', source: DIAGNOSIS_LOOKUP, wide: true },
        { name: 'name', label: t('conditions.name'), required: true, max: 250, wide: true, when: (values) => !values.diagnosisId },
        { name: 'onsetOn', label: t('conditions.onset'), kind: 'date', latest: today },
        { name: 'resolvedOn', label: t('conditions.resolvedOn'), kind: 'date', latest: today },
        { name: 'notes', label: t('fields.notes'), kind: 'long', max: 4000, wide: true },
      ];
    return [
      { name: 'title', label: t(`background.titles.${of ?? 'medical'}`), required: true, max: 200, wide: true },
      ...(of === 'family' ? [{ name: 'relation', label: t('fields.relation'), max: 100 }] : []),
      { name: 'occurredOn', label: t(of === 'immunization' ? 'background.givenOn' : 'background.when'), kind: 'date', latest: today },
      { name: 'details', label: t('background.details'), kind: 'long', max: 4000, wide: true },
      ...(of === 'immunization' || of === 'surgical'
        ? []
        : [{ name: 'isCurrent', label: t('background.stillTrue'), kind: 'check' as const }]),
    ];
  }, [kind, of, t, today]);

  if (editing.kind === 'allergies') {
    const from = editing.entry;
    return (
      <FieldsDialog
        wide
        title={t(from ? 'allergies.edit' : 'allergies.add')}
        editing={Boolean(from)}
        fields={fields}
        values={{
          substance: from?.substance ?? '',
          category: from?.category ?? 'drug',
          severity: from?.severity ?? '',
          reaction: from?.reaction ?? '',
          notedOn: from?.notedOn ?? '',
          isActive: from?.isActive ?? true,
        }}
        onClose={onClose}
        onSubmit={(values) =>
          save({
            substance: values.substance.trim(),
            category: values.category as AllergyCategory,
            severity: values.severity as AllergySeverity,
            reaction: blankToNull(values.reaction),
            notedOn: blankToNull(values.notedOn),
            isActive: values.isActive,
          })
        }
      />
    );
  }
  if (editing.kind === 'conditions') {
    const from = editing.entry;
    return (
      <FieldsDialog
        wide
        title={t(from ? 'conditions.edit' : 'conditions.add')}
        editing={Boolean(from)}
        fields={fields}
        values={{
          diagnosisId: from?.diagnosisId ? String(from.diagnosisId) : '',
          name: from?.name ?? '',
          onsetOn: from?.onsetOn ?? '',
          resolvedOn: from?.resolvedOn ?? '',
          notes: from?.notes ?? '',
        }}
        onClose={onClose}
        onSubmit={async (values) => {
          const diagnosisId = idOrNull(values.diagnosisId);
          // The server names a coded condition after its diagnosis; the request still says what was chosen.
          const chosen = diagnosisId ? (await DIAGNOSIS_LOOKUP.resolveOptions([values.diagnosisId]))[0]?.label : null;
          await save({
            diagnosisId,
            name: chosen ?? values.name.trim(),
            onsetOn: blankToNull(values.onsetOn),
            resolvedOn: blankToNull(values.resolvedOn),
            notes: blankToNull(values.notes),
          });
        }}
      />
    );
  }
  const from = editing.entry;
  return (
    <FieldsDialog
      wide
      title={t(`background.${from ? 'editing' : 'adding'}.${editing.of}`)}
      editing={Boolean(from)}
      fields={fields}
      values={{
        title: from?.title ?? '',
        relation: from?.relation ?? '',
        occurredOn: from?.occurredOn ?? '',
        details: from?.details ?? '',
        isCurrent: from?.isCurrent ?? false,
      }}
      onClose={onClose}
      onSubmit={(values) =>
        save({
          kind: editing.of,
          title: values.title.trim(),
          relation: blankToNull(values.relation),
          occurredOn: blankToNull(values.occurredOn),
          details: blankToNull(values.details),
          isCurrent: values.isCurrent,
        })
      }
    />
  );
}
