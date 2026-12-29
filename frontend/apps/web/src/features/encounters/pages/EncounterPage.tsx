import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { apiPost, apiPut, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { FormActions } from '@/components/form';
import type { ActionMenuItem } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useChange } from '@/features/clinical/change';
import { GiveToPatient } from '@/features/clinical/GiveToPatient';
import { PatientPageHeader } from '@/features/clinical/PatientPageHeader';
import { About, FinalDialog } from '@/features/clinical/RecordQuestion';
import { StatusBadge } from '@/features/clinical/StatusBadge';
import { useConflict } from '@/features/clinical/useConflict';
import { useMyDoctor } from '@/features/clinical/useMyDoctor';
import { useRecordDraft } from '@/features/clinical/useRecordDraft';
import { DocumentDialog } from '@/features/documents/DocumentDialog';
import { FollowUpDialog } from '@/features/followUps/FollowUpDialog';
import { RequestTestsDialog } from '@/features/laboratory/RequestTestsDialog';
import { letterPath } from '@/features/patients/components/LettersPanel';
import { Timeline } from '@/features/patients/components/Timeline';
import { usePrint } from '@/features/printing/usePrint';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES } from '@/routes/access';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import type { EncounterDto } from '@/types/api';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { notesOf, toSave, useEncounter, useTemplatesInUse } from '../api';
import { NotesForm } from '../components/NotesForm';
import { PatientContext } from '../components/PatientContext';
import { SignedNotes } from '../components/SignedNotes';

/** `/consultations/:id` (Clinical.View): the consultation workspace (spec §5). */
export default function EncounterPage() {
  const { t } = useTranslation();
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const query = useEncounter(valid ? id : null);
  if (!valid) return <NotFoundPage />;
  if (query.isPending) return <Loading />;
  // A later reading that fails takes nothing from the page: what is being typed on it would go with it.
  if (!query.data)
    return (
      <>
        {/* The way back stays, whatever went wrong. */}
        <PageHeader parent={{ to: ROUTES.encounters.path, label: t('nav.encounters') }} title={t('encounters.one')} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </>
    );
  return <Workspace key={query.data.id} encounter={query.data} />;
}

/** The page's own shape while it loads: the patient, the sheet, the column beside it. */
function Loading() {
  return (
    <div aria-hidden>
      <div className="mt-6 flex gap-4">
        <Skeleton className="size-14 rounded-full" />
        <div className="space-y-2.5 pt-1">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
      <div className="mt-8 grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <Skeleton className="h-96" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}

const EDITABLE: ReadonlySet<EncounterDto['status']> = new Set(['draft', 'inProgress', 'pendingReview']);
/** What most visits lead to. */
const USUAL: ReadonlySet<string> = new Set(['prescription', 'tests']);
type Doing = 'tests' | 'document' | 'followUp' | 'cancel' | 'sign' | null;

function Workspace({ encounter }: { encounter: EncounterDto }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const { can } = useAuth();
  const change = useChange();
  const { print, printing } = usePrint();
  const templates = useTemplatesInUse();
  const [doing, setDoing] = useState<Doing>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const { draft, dirty, version, change: edit, settle, take } = useRecordDraft(
    encounter,
    notesOf,
    () => notesOf(encounter),
    (notes) => toSave(notes, ''),
  );
  const { refused, notice: conflict } = useConflict(queryKeys.encounters.detail(encounter.id), take);

  const signed = encounter.status === 'signed' || encounter.status === 'amended';
  const editable = EDITABLE.has(encounter.status) && can(P.Encounter.Write);
  const mayRelease = signed && encounter.isMine && can(P.Encounter.Release);
  useUnsavedChanges(editable && dirty);
  useTabTitle(`${encounter.number} · ${encounter.patientName}`);

  const fail = (error: unknown) => {
    const problem = toApiError(error);
    if (problem.code === ErrorCode.ConcurrencyConflict) return refused();
    // The first word on each part, under it: `diagnoses[1].name` belongs to the diagnoses.
    setErrors(
      Object.fromEntries(
        Object.entries(problem.fields ?? {}).map(([path, messages]) => [path.split(/[.[]/)[0]!, messages[0] ?? '']),
      ),
    );
    report(error);
  };

  /** True when everything on the screen is on the server. */
  const save = async (): Promise<boolean> => {
    if (!editable || !dirty) return true;
    const sent = draft;
    setSaving(true);
    setErrors({});
    try {
      const next = await apiPut<EncounterDto>(API.ENCOUNTERS.DETAIL(encounter.id), toSave(sent, version!));
      settle(sent, next.rowVersion);
      client.setQueryData(queryKeys.encounters.detail(encounter.id), next);
      return true;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const act = async (action: string, said: string, body?: unknown) => {
    if (!(await save())) return false;
    setErrors({});
    setSaving(true);
    try {
      const next = await apiPost<EncounterDto>(API.ENCOUNTERS.ACTION(encounter.id, action), body);
      client.setQueryData(queryKeys.encounters.detail(encounter.id), next);
      toast.success(said);
      void change.invalidate();
      return true;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      setSaving(false);
      setDoing(null);
    }
  };

  const open = (what: Doing) => void save().then((done) => (done ? setDoing(what) : undefined));
  const goTo = (path: string) => void save().then((done) => (done ? navigate(path) : undefined));
  /** What a visit usually leads to is a button while it is written; the rest, and all of it later, is in the menu. */
  const add: ActionMenuItem[] = [
    ...(can(P.Prescription.Write)
      ? [{
          key: 'prescription',
          label: t('prescriptions.new'),
          onSelect: () => goTo(`${ROUTES.prescriptionNew.path}?patientId=${encounter.patientId}&encounterId=${encounter.id}`),
        }]
      : []),
    ...(can(P.Lab.Request) ? [{ key: 'tests', label: t('labOrders.new'), onSelect: () => open('tests') }] : []),
    ...(can(P.Document.Upload) ? [{ key: 'document', label: t('documents.add'), onSelect: () => open('document') }] : []),
    ...(can(P.Encounter.Sign) && encounter.isMine ? [{ key: 'letter', label: t('letters.write'), onSelect: () => goTo(letterPath(encounter.patientId, encounter.id)) }] : []),
  ];
  const template = templates.data?.find((one) => one.id === encounter.templateId) ?? null;
  const live = encounter.status !== 'cancelled';
  const heading = [encounter.number, encounter.doctorName, encounter.branchName, format.dateTime(encounter.startedAt)].join(' · ');
  const printNow = () => void save().then((done) => (done ? print('consultation', encounter.id) : undefined));
  const keep = () => void save().then((done) => (done ? toast.success(t('encounters.savedDone')) : undefined));

  const adding = live ? add : [];
  const beside = editable ? adding.filter((item) => USUAL.has(item.key)) : [];
  const more: ActionMenuItem[] = [
    ...adding.filter((item) => !beside.includes(item)),
    ...(editable && encounter.chiefComplaint
      ? [{ key: 'print', label: t('clinical.print'), disabled: printing, separated: true, onSelect: printNow }]
      : []),
    ...(editable
      ? [{ key: 'cancel', label: t('encounters.cancel'), danger: true, separated: true, onSelect: () => setDoing('cancel') }]
      : []),
  ];
  const maySign = encounter.isMine && can(P.Encounter.Sign);
  useMyDoctor(editable && maySign);
  // Beside the plan, where its date is written, and nowhere else.
  const planFollowUp = live && can(P.Clinical.FollowUp) ? () => open('followUp') : undefined;

  return (
    <div className="space-y-5">
      <PatientPageHeader
        parent={{ to: ROUTES.encounters.path, label: t('nav.encounters') }}
        patientId={encounter.patientId}
        name={encounter.patientName}
        badge={<StatusBadge of="encounters" status={encounter.status} />}
        menu={{ of: encounter.number, items: more }}
        actions={
          <>
            {beside.map((item) => (
              <Button key={item.key} size="sm" onClick={item.onSelect}>
                {item.label}
              </Button>
            ))}
            {signed || (!editable && encounter.chiefComplaint) ? (
              <Button size="sm" busy={printing} onClick={printNow}>
                {t('clinical.print')}
              </Button>
            ) : null}
            {mayRelease ? (
              <GiveToPatient
                of="consultation"
                patient={encounter.patientName}
                record={encounter.number}
                given={encounter.releasedAt !== null}
                onAct={act}
              />
            ) : null}
          </>
        }
      />

      {encounter.isIntact === false ? (
        <Notice tone="strike" live="alert" title={t('encounters.notIntactTitle')}>
          {t('encounters.notIntactBody')}
        </Notice>
      ) : null}
      {conflict}
      {encounter.cancelReason ? (
        <Notice tone="strike" title={t('encounters.statuses.cancelled')}>
          {encounter.cancelReason}
        </Notice>
      ) : null}

      <div className="grid gap-x-8 gap-y-8 xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start">
        {editable ? (
          // A little air between the paper and the bar, so their two rules do not run into one another.
          <div className="min-w-0 space-y-4">
            <NotesForm
              heading={heading}
              visit={{ patientId: encounter.patientId, encounterId: encounter.id }}
              notes={draft}
              templates={templates.data ?? []}
              errors={errors}
              onChange={edit}
              onPlanFollowUp={planFollowUp}
            />
            <FormActions state={saving ? 'saving' : dirty ? 'unsaved' : 'saved'}>
              <Button
                data-save
                variant={!maySign && encounter.status === 'pendingReview' ? 'primary' : 'secondary'}
                disabled={!dirty || saving}
                onClick={keep}
              >
                {t('common.save')}
              </Button>
              {maySign ? (
                <Button variant="primary" disabled={saving} onClick={() => open('sign')}>
                  {t('encounters.sign')}
                </Button>
              ) : encounter.status !== 'pendingReview' ? (
                <Button variant="primary" busy={saving} onClick={() => void act('submit', t('encounters.submitted'))}>
                  {t('encounters.submit')}
                </Button>
              ) : null}
            </FormActions>
          </div>
        ) : (
          <SignedNotes
            heading={heading}
            encounter={encounter}
            template={template}
            mayAmend={signed && maySign}
            onPlanFollowUp={planFollowUp}
          />
        )}
        <aside className="space-y-4 divide-y divide-rule *:pb-5 *:last:pb-0">
          {/* Beside the notes, one under another; under them, where a tablet has the width, side by side. */}
          <div className="space-y-4 divide-y divide-rule *:pb-5 *:last:pb-0 md:max-xl:grid md:max-xl:grid-cols-3 md:max-xl:gap-x-8 md:max-xl:space-y-0 md:max-xl:divide-y-0">
            <PatientContext patientId={encounter.patientId} encounterId={encounter.id} open={live} />
          </div>
          <Timeline patientId={encounter.patientId} encounterId={encounter.id} title={t('encounters.thisVisit')} />
        </aside>
      </div>

      {doing === 'tests' ? <RequestTestsDialog patientId={encounter.patientId} encounterId={encounter.id} onClose={() => setDoing(null)} /> : null}
      {doing === 'document' ? <DocumentDialog patientId={encounter.patientId} encounterId={encounter.id} onClose={() => setDoing(null)} /> : null}
      {doing === 'followUp' ? (
        <FollowUpDialog patientId={encounter.patientId} encounterId={encounter.id} dueOn={encounter.followUpOn ?? ''} onClose={() => setDoing(null)} />
      ) : null}
      {doing === 'sign' ? (
        <FinalDialog
          of="consultation"
          patient={encounter.patientName}
          record={encounter.number}
          pending={saving}
          onClose={() => setDoing(null)}
          onConfirm={() => void act('sign', t('encounters.signedDone'))}
        />
      ) : null}
      {doing === 'cancel' ? (
        <ReasonDialog
          title={t('encounters.cancelTitle')}
          description={
            <About patient={encounter.patientName} record={encounter.number}>
              <p>{t('encounters.cancelBody')}</p>
            </About>
          }
          label={t('fields.reason')}
          confirmLabel={t('encounters.cancel')}
          dismissLabel={t('encounters.keep')}
          destructive
          pending={saving}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => setDoing(null)}
          onConfirm={(reason) => void act('cancel', t('encounters.cancelledDone'), { reason })}
        />
      ) : null}
    </div>
  );
}
