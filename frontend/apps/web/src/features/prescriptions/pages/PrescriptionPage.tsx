import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { apiPost, apiPut, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { FormActions, idOrNull } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { DOCTOR_LOOKUP, PATIENT_LOOKUP, useBranchField } from '@/features/clinical/branches';
import { useChange } from '@/features/clinical/change';
import { GiveToPatient } from '@/features/clinical/GiveToPatient';
import { PatientPageHeader } from '@/features/clinical/PatientPageHeader';
import { About, FinalDialog } from '@/features/clinical/RecordQuestion';
import { Sheet, SheetPart, SheetSignature, SheetWriting } from '@/features/clinical/Sheet';
import { StatusBadge } from '@/features/clinical/StatusBadge';
import { TextBlock } from '@/features/clinical/TextBlock';
import { useConflict } from '@/features/clinical/useConflict';
import { useMyDoctor } from '@/features/clinical/useMyDoctor';
import { useRecordDraft } from '@/features/clinical/useRecordDraft';
import { useEncounter } from '@/features/encounters/api';
import { useAllergies, usePatient } from '@/features/patients/api';
import { usePrint } from '@/features/printing/usePrint';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES, routePath } from '@/routes/access';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import type { AllergyAlertDto, PrescriptionDto, PrescriptionLine, SavePrescriptionRequest } from '@/types/api';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { allergiesTo } from '../allergies';
import { usePrescription, useWritesUrdu } from '../api';
import { AdviceEditor } from '../components/AdviceEditor';
import { LinesEditor, LinesList } from '../components/LinesEditor';
import { PrescriptionTemplates } from '../components/PrescriptionTemplates';
import { suggestUrdu } from '../urdu';

/** `/prescriptions/new?patientId=&encounterId=` (Prescription.Write) and `/prescriptions/:id` (Prescription.View). */
export default function PrescriptionPage() {
  const { t } = useTranslation();
  const { id: raw } = useParams();
  const id = raw === undefined ? null : Number(raw);
  const valid = id === null || (Number.isInteger(id) && id > 0);
  const query = usePrescription(valid ? id : null);
  if (!valid) return <NotFoundPage />;
  if (id !== null && query.isPending) return <Loading />;
  // A later reading that fails takes nothing from the page: what is being written would go with it.
  if (id !== null && !query.data)
    return (
      <>
        {/* The way back stays, whatever went wrong. */}
        <PageHeader parent={{ to: ROUTES.prescriptions.path, label: t('nav.prescriptions') }} title={t('prescriptions.one')} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </>
    );
  return <Prescription key={query.data?.id ?? 'new'} prescription={query.data ?? null} />;
}

/** The page's own shape while it loads: the patient, then the sheet. */
function Loading() {
  return (
    <div aria-hidden className="max-w-5xl">
      <div className="mt-6 flex gap-4">
        <Skeleton className="size-14 rounded-full" />
        <div className="space-y-2.5 pt-1">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
      <Skeleton className="mt-8 h-72" />
    </div>
  );
}

/** What a new prescription brings along from the page it was written on. */
interface Warned {
  alerts?: AllergyAlertDto[];
  /** What the server objects to, by line. */
  lines?: Record<number, string>;
}

/** The server's objections by the medicine line they are about: `items[1].dose` is the second's. */
function objections(problem: ReturnType<typeof toApiError>): Record<number, string> {
  const byLine: Record<number, string> = {};
  for (const [path, messages] of Object.entries(problem.fields ?? {})) {
    const at = /^items\[(\d+)\]/.exec(path);
    if (at) byLine[Number(at[1])] = messages[0] ?? '';
  }
  return byLine;
}

interface Draft {
  patientId: string;
  doctorId: string;
  branchId: string;
  notes: string;
  notesUrdu: string;
  items: PrescriptionLine[];
}
const toDraft = (prescription: PrescriptionDto): Draft => ({
  patientId: String(prescription.patientId),
  doctorId: String(prescription.doctorId),
  branchId: String(prescription.branchId),
  notes: prescription.notes ?? '',
  notesUrdu: prescription.notesUrdu ?? '',
  items: prescription.items,
});
/** Empty lines at the end of the advice say nothing: a letter taken back in the next line leaves one. */
const kept = (draft: Draft) => ({ ...draft, notes: draft.notes.trimEnd(), notesUrdu: draft.notesUrdu.trimEnd() });

function Prescription({ prescription }: { prescription: PrescriptionDto | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const { can, user } = useAuth();
  const branch = useBranchField();
  const { invalidate } = useChange();
  const { print, printing } = usePrint();
  const [asked] = useSearchParams();
  const encounterId = prescription ? prescription.encounterId : idOrNull(asked.get('encounterId') ?? '');
  const visit = useEncounter(prescription === null && can(P.Clinical.View) ? encounterId : null);
  const { draft, dirty, version, change, settle, take } = useRecordDraft<PrescriptionDto, Draft>(
    prescription,
    toDraft,
    () => ({
      patientId: String(idOrNull(asked.get('patientId') ?? '') ?? ''),
      doctorId: String(user?.doctor?.id ?? ''),
      branchId: branch.initial,
      notes: '',
      notesUrdu: '',
      items: [],
    }),
    kept,
  );
  const { refused, notice: conflict } = useConflict(queryKeys.prescriptions.detail(prescription?.id ?? 0), take);
  const patient = usePatient(idOrNull(draft.patientId));
  const allergies = useAllergies(idOrNull(draft.patientId), can([P.Prescription.View, P.Clinical.View]));
  const [busy, setBusy] = useState(false);
  const location = useLocation();
  const [lineErrors, setLineErrors] = useState<Record<number, string>>(() => (location.state as Warned | null)?.lines ?? {});
  /** What the server warned of. For one that was new when it was signed, the warning arrives with it. */
  const [alerts, setAlerts] = useState<AllergyAlertDto[] | null>(() => (location.state as Warned | null)?.alerts ?? null);
  const [cancelling, setCancelling] = useState(false);
  const [signing, setSigning] = useState(false);
  const signButton = useRef<HTMLButtonElement>(null);

  const editable = can(P.Prescription.Write) && (prescription === null || prescription.status === 'draft');
  // The doctor who signs is the one it is written for; a new one is mine when I am that doctor.
  const mine = prescription
    ? prescription.isMine
    : visit.data
      ? visit.data.isMine
      : user?.doctor != null && String(user.doctor.id) === draft.doctorId;
  const urdu = useWritesUrdu(visit.data?.doctorId ?? idOrNull(draft.doctorId), editable);
  // Read once: the browser keeps it with the address, and a reload must not warn of what was dealt with.
  const forget = useEffectEvent(() => {
    const brought = location.state as Warned | null;
    if (brought?.alerts || brought?.lines) navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  });
  useEffect(() => forget(), []);
  // Medicines written before the doctor was chosen are offered their Urdu once the pad is known.
  const offerUrdu = useEffectEvent(() => {
    if (prescription === null && draft.items.some((item) => !item.instructionsUrdu && suggestUrdu(item)))
      change({ items: draft.items.map((item) => (item.instructionsUrdu ? item : { ...item, instructionsUrdu: suggestUrdu(item) })) });
  });
  useEffect(() => {
    if (urdu) offerUrdu();
  }, [urdu]);
  const name = prescription?.patientName ?? patient.data?.fullName ?? '';
  useUnsavedChanges(editable && dirty);
  useTabTitle(prescription ? `${prescription.number} · ${prescription.patientName}` : name ? `${t('prescriptions.new')} · ${name}` : null);

  const fail = (error: unknown) => {
    const problem = toApiError(error);
    if (problem.code === ErrorCode.ConcurrencyConflict) return refused();
    if (problem.code === ErrorCode.AllergyConflict) return setAlerts((problem.meta?.alerts as AllergyAlertDto[]) ?? []);
    setLineErrors(objections(problem));
    report(error);
  };

  /** The prescription as it is on the server, or null when it could not be saved. */
  const save = async (): Promise<PrescriptionDto | null> => {
    if (prescription && (!editable || !dirty)) return prescription;
    setLineErrors({});
    const sent = draft;
    const body: SavePrescriptionRequest = {
      patientId: Number(sent.patientId),
      doctorId: idOrNull(sent.doctorId),
      branchId: idOrNull(sent.branchId),
      encounterId,
      // Untrimmed: the server keeps the lines of the two languages in step.
      notes: sent.notes.trim() ? sent.notes : null,
      notesUrdu: sent.notesUrdu.trim() ? sent.notesUrdu : null,
      items: sent.items,
      rowVersion: version,
    };
    try {
      const saved = prescription
        ? await apiPut<PrescriptionDto>(API.PRESCRIPTIONS.DETAIL(prescription.id), body)
        : await apiPost<PrescriptionDto>(API.PRESCRIPTIONS.LIST, body);
      settle(sent, saved.rowVersion);
      client.setQueryData(queryKeys.prescriptions.detail(saved.id), saved);
      return saved;
    } catch (error) {
      fail(error);
      return null;
    }
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
      // Answered, one way or another: a warning or a conflict that comes back is asked about on its own.
      setSigning(false);
    }
  };
  const settled = (saved: PrescriptionDto, said: string) => {
    client.setQueryData(queryKeys.prescriptions.detail(saved.id), saved);
    toast.success(said);
    void invalidate();
    if (!prescription) navigate(routePath('prescriptionView', { id: saved.id }), { replace: true });
  };
  const keep = () =>
    run(async () => {
      const saved = await save();
      if (saved) settled(saved, t('prescriptions.saved'));
    });
  const act = (action: string, said: string, body?: unknown) =>
    run(async () => {
      const saved = await save();
      if (!saved) return;
      try {
        settled(await apiPost<PrescriptionDto>(API.PRESCRIPTIONS.ACTION(saved.id, action), body), said);
        setAlerts(null);
        setCancelling(false);
      } catch (error) {
        // It was saved, even though it was not signed: carry on from the saved one. That is a page of its
        // own, so what is wrong goes with it: said here, it would be gone with this page.
        if (!prescription) {
          const problem = toApiError(error);
          const lines = objections(problem);
          const brought: Warned | null =
            problem.code === ErrorCode.AllergyConflict
              ? { alerts: (problem.meta?.alerts as AllergyAlertDto[]) ?? [] }
              : Object.keys(lines).length > 0
                ? { lines }
                : null;
          navigate(routePath('prescriptionView', { id: saved.id }), { replace: true, state: brought });
          if (brought?.alerts) return;
        }
        fail(error);
      }
    });
  const sign = (allergyOverride: string | null) => act('sign', t('prescriptions.signedDone'), { allergyOverride });

  const signed = prescription?.status === 'signed' || prescription?.status === 'dispensed';
  const maySign = mine && can(P.Prescription.Sign);
  useMyDoctor(editable && maySign);
  const mayDispense = prescription?.status === 'signed' && can(P.Prescription.Dispense);
  const ready = draft.patientId !== '' && draft.items.length > 0;
  const addLines = (items: PrescriptionLine[]) =>
    change({
      items: [
        ...draft.items,
        ...items.map((item) => (urdu && !item.instructionsUrdu ? { ...item, instructionsUrdu: suggestUrdu(item) } : item)),
      ],
    });
  // While it is written, a medicine carries its own warning; here stay only those its row does not show.
  const warnings = (prescription?.alerts ?? []).filter((alert) => {
    // A cancelled one is given to nobody.
    if (prescription?.status === 'cancelled') return false;
    if (!editable) return true;
    const line = draft.items.find((item) => item.medicineName === alert.medicine);
    return line !== undefined && !allergiesTo(line, allergies.data ?? []).some((allergy) => allergy.substance === alert.substance);
  });
  /** What the page shows in red already, said once more where it is signed. The server has the last word. */
  const clashes: AllergyAlertDto[] = [
    ...draft.items.flatMap((line) =>
      allergiesTo(line, allergies.data ?? []).map(({ substance, severity, reaction }) => ({ medicine: line.medicineName, substance, severity, reaction })),
    ),
    ...warnings,
  ];
  const parent = { to: ROUTES.prescriptions.path, label: t('nav.prescriptions') };
  const heading = prescription
    ? [prescription.number, prescription.doctorName, format.date(prescription.issuedOn)].join(' · ')
    : visit.data
      ? t('prescriptions.forVisit', { number: visit.data.number, doctor: visit.data.doctorName })
      : [draft.patientId === '' ? null : t('prescriptions.new'), format.date(format.today())].filter(Boolean).join(' · ');

  const mayCancel =
    can(P.Prescription.Write) &&
    (prescription?.status === 'draft' || (prescription?.status === 'signed' && prescription.isMine));
  const actions = prescription ? (
    <>
      <Button size="sm" busy={printing} onClick={() => void save().then((saved) => (saved ? print('prescription', saved.id) : undefined))}>
        {t('clinical.print')}
      </Button>
      {signed && prescription.isMine && can(P.Prescription.Sign) ? (
        <GiveToPatient
          of="prescription"
          patient={prescription.patientName}
          record={prescription.number}
          given={prescription.releasedAt !== null}
          onAct={act}
        />
      ) : null}
      {mayDispense ? (
        // What whoever opens somebody else's signed prescription came to do.
        <Button size="sm" variant={prescription.isMine ? 'secondary' : 'primary'} busy={busy} onClick={() => void act('dispense', t('prescriptions.dispensedDone'))}>
          {t('prescriptions.dispense')}
        </Button>
      ) : null}
    </>
  ) : encounterId === null ? (
    <Button size="sm" variant="ghost" onClick={() => change({ patientId: '' })}>
      {t('prescriptions.otherPatient')}
    </Button>
  ) : null;

  return (
    // A line of a prescription is five answers side by side: it needs more than a form does.
    <div className="max-w-5xl space-y-5">
      {draft.patientId === '' ? (
        <>
          <PageHeader parent={parent} title={t('prescriptions.new')} />
          <div className="max-w-md">
            <Field label={t('fields.patient')} required>
              <Select value="" placeholder={t('prescriptions.choosePatient')} onChange={(patientId) => change({ patientId })} {...PATIENT_LOOKUP} />
            </Field>
          </div>
        </>
      ) : (
        <PatientPageHeader
          parent={parent}
          patientId={Number(draft.patientId)}
          name={name}
          badge={prescription ? <StatusBadge of="prescriptions" status={prescription.status} /> : null}
          menu={{
            of: prescription?.number ?? '',
            items: mayCancel
              ? [{ key: 'cancel', label: t('prescriptions.cancel'), danger: true, onSelect: () => setCancelling(true) }]
              : [],
          }}
          actions={actions}
        />
      )}
      {conflict}
      {prescription?.cancelReason ? (
        <Notice tone="strike" title={t('prescriptions.statuses.cancelled')}>
          {prescription.cancelReason}
        </Notice>
      ) : null}
      {warnings.length > 0 ? (
        <Notice tone="strike" title={t('prescriptions.alertTitle')}>
          <AlertLines alerts={warnings} />
          {prescription?.allergyOverride ? <p className="mt-1">{t('prescriptions.overridden', { reason: prescription.allergyOverride })}</p> : null}
        </Notice>
      ) : null}

      <div className="space-y-4">
        <Sheet
          heading={
            <>
              {heading}
              {encounterId !== null && can(P.Clinical.View) ? (
                <>
                  {' · '}
                  <Link className="text-pen-700 underline-offset-2 hover:underline pointer-coarse:-my-2.5 pointer-coarse:inline-block pointer-coarse:py-2.5" to={routePath('encounterView', { id: encounterId })}>
                    {t('prescriptions.openVisit')}
                  </Link>
                </>
              ) : null}
            </>
          }
          actions={editable ? <PrescriptionTemplates lines={draft.items} onUse={addLines} /> : null}
        >
          {editable && encounterId === null ? (
            <SheetPart label={t('prescriptions.writtenBy')}>
              <div className="grid gap-2 sm:grid-cols-2 @2xl:-mt-1.5">
                <Select aria-label={t('fields.doctor')} aria-required placeholder={t('fields.doctor')} value={draft.doctorId} onChange={(doctorId) => change({ doctorId })} {...DOCTOR_LOOKUP} />
                {branch.field[0] ? (
                  <Select aria-label={t('fields.branch')} aria-required placeholder={t('fields.branch')} value={draft.branchId} options={branch.field[0].options ?? []} onChange={(branchId) => change({ branchId })} />
                ) : null}
              </div>
            </SheetPart>
          ) : null}
          {editable ? (
            <section aria-label={t('prescriptions.medicines')} className="border-t border-rule">
              {draft.items.length === 0 ? (
                <div className="px-4 pt-4 sm:px-5">
                  <h3 className="text-base font-medium text-ink">{t('prescriptions.emptyTitle')}</h3>
                  <p className="text-sm text-graphite-500">{t('prescriptions.emptyBody')}</p>
                </div>
              ) : null}
              <LinesEditor lines={draft.items} errors={lineErrors} allergies={allergies.data ?? []} urdu={urdu} onChange={(items) => change({ items })} />
            </section>
          ) : (
            <LinesList lines={draft.items} />
          )}
          {editable ? (
            urdu || draft.notesUrdu ? (
              <SheetPart label={t('prescriptions.advice')} hint={t('prescriptions.adviceHint')}>
                <AdviceEditor notes={draft.notes} notesUrdu={draft.notesUrdu} onChange={change} />
              </SheetPart>
            ) : (
              <SheetWriting
                label={t('prescriptions.advice')}
                hint={t('prescriptions.adviceHint')}
                maxLength={2000}
                value={draft.notes}
                onChange={(notes) => change({ notes })}
              />
            )
          ) : draft.notes ? (
            <SheetPart label={t('prescriptions.advice')}>
              <TextBlock>{draft.notes}</TextBlock>
              {draft.notesUrdu ? (
                <div dir="rtl" lang="ur" className="mt-3">
                  <TextBlock>{draft.notesUrdu}</TextBlock>
                </div>
              ) : null}
            </SheetPart>
          ) : null}
          {signed ? (
            <SheetSignature>
              <p className="font-medium text-ink">
                {t('encounters.signedBy', { name: prescription.doctorName, when: format.dateTime(prescription.signedAt) })}
              </p>
              {prescription.dispensedAt ? <p>{t('prescriptions.dispensedAt', { when: format.dateTime(prescription.dispensedAt) })}</p> : null}
              {prescription.releasedAt ? <p>{t('encounters.givenOn', { when: format.dateTime(prescription.releasedAt) })}</p> : null}
            </SheetSignature>
          ) : null}
        </Sheet>
        {editable ? (
          <FormActions
            state={busy ? 'saving' : dirty || prescription === null ? 'unsaved' : 'saved'}
            note={
              busy
                ? undefined
                : draft.patientId === ''
                  ? t('prescriptions.needsPatient')
                  : draft.items.length === 0
                    ? t('prescriptions.needsMedicine')
                    : undefined
            }
          >
            <Button data-save variant={maySign ? 'secondary' : 'primary'} disabled={busy || !ready || (prescription !== null && !dirty)} onClick={() => void keep()}>
              {t('prescriptions.saveDraft')}
            </Button>
            {maySign ? (
              <Button ref={signButton} variant="primary" disabled={!ready || busy} onClick={() => setSigning(true)}>
                {t('prescriptions.sign')}
              </Button>
            ) : null}
          </FormActions>
        ) : null}
      </div>

      {signing ? (
        <FinalDialog
          of="prescription"
          patient={name}
          record={[prescription?.number ?? t('prescriptions.new'), t('prescriptions.countMedicines', { count: draft.items.length })].join(' · ')}
          warning={
            clashes.length > 0 || allergies.isError ? (
              <Notice tone="strike" className="font-medium">
                {clashes.length > 0 ? <AlertLines alerts={clashes} /> : null}
                {allergies.isError ? <p>{t('allergies.notRead')}</p> : null}
              </Notice>
            ) : null
          }
          pending={busy}
          onClose={() => setSigning(false)}
          onConfirm={() => void sign(null)}
        />
      ) : null}
      {alerts ? (
        <ReasonDialog
          title={t('prescriptions.alertTitle')}
          // What it clashes with comes first, in red, over the words and the reason.
          description={
            <>
              <Notice tone="strike" className="mt-3 mb-3 font-medium">
                <AlertLines alerts={alerts} />
              </Notice>
              {t('prescriptions.alertBody')}
            </>
          }
          label={t('prescriptions.overrideReason')}
          confirmLabel={t('prescriptions.signAnyway')}
          destructive
          pending={busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => {
            setAlerts(null);
            // The question it came from has gone, so it cannot hand the focus back to where signing began.
            signButton.current?.focus();
          }}
          onConfirm={(reason) => void sign(reason)}
        />
      ) : null}
      {cancelling ? (
        <ReasonDialog
          title={t('prescriptions.cancelTitle')}
          description={<About patient={name} record={prescription?.number ?? ''} />}
          label={t('fields.reason')}
          confirmLabel={t('prescriptions.cancel')}
          dismissLabel={t('prescriptions.keep')}
          destructive
          pending={busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => setCancelling(false)}
          onConfirm={(reason) => void act('cancel', t('prescriptions.cancelledDone'), { reason })}
        />
      ) : null}
    </div>
  );
}

function AlertLines({ alerts }: { alerts: AllergyAlertDto[] }) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-0.5">
      {alerts.map((alert) => (
        <li key={`${alert.medicine}:${alert.substance}`}>
          {t('prescriptions.alertLine', {
            medicine: alert.medicine,
            substance: alert.substance,
            severity: t(`allergies.severities.${alert.severity}`).toLocaleLowerCase(),
          })}
          {alert.reaction ? `. ${alert.reaction}` : ''}
        </li>
      ))}
    </ul>
  );
}
