import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient, type Query } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { apiDelete, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { GridCard } from '@/components/grid/ResourceListPage';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { Badge } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DetailItem, DetailRow } from '@/components/ui/DetailItem';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { PhoneLink } from '@/components/ui/PhoneLink';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { useScreenRefresh } from '@/components/screen/ScreenRefresh';
import { AppointmentDialog } from '@/features/appointments/AppointmentDialog';
import { useAppointmentGrid } from '@/features/appointments/useAppointmentGrid';
import { AllergyStrip } from '@/features/clinical/AllergyStrip';
import { Avatar } from '@/features/clinical/Avatar';
import { useChange } from '@/features/clinical/change';
import { ageText } from '@/features/clinical/time';
import { DocumentDialog } from '@/features/documents/DocumentDialog';
import { useDocumentGrid, type DocumentRow } from '@/features/documents/useDocumentGrid';
import { StartEncounterDialog } from '@/features/encounters/StartEncounterDialog';
import { useLabOrderGrid } from '@/features/laboratory/grid';
import { RequestTestsDialog } from '@/features/laboratory/RequestTestsDialog';
import { usePrescriptionGrid } from '@/features/prescriptions/grid';
import { usePrint } from '@/features/printing/usePrint';
import { VitalsPanel } from '@/features/vitals/VitalsPanel';
import { useAuth } from '@/hooks/useAuth';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES, routePath } from '@/routes/access';
import { useTabTitle } from '@/tabs/hooks';
import type { PatientDto } from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { usePatient } from '../api';
import { BackgroundPanel } from '../components/BackgroundPanel';
import { ConsentPanel, PortalPanel } from '../components/ConsentPanel';
import { LettersPanel } from '../components/LettersPanel';
import { PatientAhead, PatientVisits } from '../components/PatientVisits';
import { Timeline } from '../components/Timeline';

/** `/patients/:id` (Patient.View): the whole record of one person, each part for those who may read it. */
export default function PatientPage() {
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const query = usePatient(valid ? id : null);
  const { t } = useTranslation();
  if (!valid) return <NotFoundPage />;
  if (query.isPending) return <RecordSkeleton />;
  if (query.isError)
    return (
      <>
        {/* The way back stays, whatever went wrong. */}
        <PageHeader parent={{ to: ROUTES.patients.path, label: t('nav.patients') }} title={t('patients.one')} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </>
    );
  return <PatientRecord patient={query.data} />;
}

/** The record's own shape while it loads: who, the tabs, the facts beside the timeline. */
function RecordSkeleton() {
  return (
    <div aria-hidden>
      <div className="mt-6 flex gap-4">
        <Skeleton className="size-14" />
        <div className="space-y-2.5 pt-1">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
      <Skeleton className="mt-8 h-5 w-full max-w-2xl" />
      <div className="mt-10 grid gap-x-10 gap-y-8 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <Skeleton className="h-64" />
        <Skeleton className="h-96" />
      </div>
    </div>
  );
}

/** Everything on the screen that was read about this patient, and nothing another tab is editing. */
const isAbout =
  (patientId: number) =>
  ({ queryKey }: Query): boolean =>
    queryKey.some(
      (part) =>
        typeof part === 'object' &&
        part !== null &&
        (('patientId' in part && part.patientId === patientId) ||
          (queryKey[0] === 'patients' && 'id' in part && part.id === patientId)),
    );

function PatientRecord({ patient }: { patient: PatientDto }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormat();
  const { can } = useAuth();
  const change = useChange();
  const { print, printing } = usePrint();
  const [params, setParams] = useSearchParams();
  const [emergency, setEmergency] = useState(false);
  const [starting, setStarting] = useState(false);
  const [booking, setBooking] = useState(false);
  const client = useQueryClient();
  const screen = useScreenRefresh(() => client.invalidateQueries({ predicate: isAbout(patient.id) }));
  const photo = usePhoto(patient);
  useTabTitle(patient.fullName);

  const clinical = can(P.Clinical.View);
  const tabs: TabItem[] = [
    { id: 'overview', label: t('patients.tabs.overview'), content: <Overview patient={patient} /> },
    ...(clinical
      ? [
          { id: 'history', label: t('patients.tabs.history'), content: <BackgroundPanel patientId={patient.id} /> },
          { id: 'visits', label: t('patients.tabs.visits'), content: <Visits patientId={patient.id} /> },
          { id: 'vitals', label: t('nav.vitals'), content: <VitalsPanel patientId={patient.id} /> },
        ]
      : []),
    ...(!clinical && can(P.Appointment.View)
      ? [{ id: 'visits', label: t('nav.appointments'), content: <Appointments patientId={patient.id} /> }]
      : []),
    ...(can(P.Prescription.View)
      ? [{ id: 'prescriptions', label: t('nav.prescriptions'), content: <Prescriptions patientId={patient.id} /> }]
      : []),
    ...(can(P.Lab.View)
      ? [{ id: 'laboratory', label: t('nav.labOrders'), content: <Laboratory patientId={patient.id} /> }]
      : []),
    ...(can(P.Document.View)
      ? [{ id: 'documents', label: t('nav.documents'), content: <Documents patientId={patient.id} /> }]
      : []),
    ...(clinical ? [{ id: 'letters', label: t('letters.title'), content: <LettersPanel patientId={patient.id} /> }] : []),
    {
      id: 'consent',
      label: t('patients.tabs.consent'),
      content: (
        <div className="max-w-4xl">
          <ConsentPanel patient={patient} />
          {can(P.Patient.Portal) ? <PortalPanel patient={patient} /> : null}
        </div>
      ),
    },
  ];
  const asked = params.get('tab');
  const tab = tabs.some((item) => item.id === asked) ? asked! : 'overview';

  const more: ActionMenuItem[] = [
    ...(clinical
      ? [{ key: 'summary', label: t('patients.printSummary'), disabled: printing, onSelect: () => void print('patientSummary', patient.id) }]
      : []),
    ...photo.actions,
    ...(can(P.Patient.Emergency) && !patient.emergencyUntil
      ? [{ key: 'emergency', label: t('patients.emergency.open'), danger: true, separated: true, onSelect: () => setEmergency(true) }]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        parent={{ to: ROUTES.patients.path, label: t('nav.patients') }}
        picture={<Avatar name={patient.fullName} url={patient.photoUrl} size={56} />}
        title={
          <>
            {patient.fullName}
            {patient.isActive ? null : (
              <Badge className="ms-2.5 align-middle">{t('patients.isInactive')}</Badge>
            )}
          </>
        }
        subtitle={
          <>
            {[
              patient.code,
              ageText(t, patient.dateOfBirth, format.today()),
              t(`patients.genders.${patient.gender}`),
              patient.bloodGroup,
            ]
              .filter(Boolean)
              .join(' · ')}
            {patient.phone ? (
              <>
                {' · '}
                <PhoneLink number={patient.phone} />
              </>
            ) : null}
          </>
        }
        onRefresh={screen.refresh}
        refreshing={screen.refreshing}
        actions={
          <>
            {more.length > 0 ? <ActionMenu label={t('patients.more', { name: patient.fullName })} items={more} /> : null}
            {can(P.Patient.Update) ? (
              <Link className={buttonClass('secondary', 'sm')} to={routePath('patientEdit', { id: patient.id })}>
                {t('common.edit')}
              </Link>
            ) : null}
            {can(P.Encounter.Write) ? (
              <Button size="sm" variant="primary" onClick={() => setStarting(true)}>
                {t('encounters.start')}
              </Button>
            ) : can(P.Appointment.Manage) ? (
              // What the front desk opened the record for.
              <Button size="sm" variant="primary" onClick={() => setBooking(true)}>
                {t('appointments.book')}
              </Button>
            ) : null}
          </>
        }
      />
      {photo.picker}
      {/* As wide as its words: a red band across the page would shout louder than it says. */}
      <div className="flex empty:hidden">
        <AllergyStrip patientId={patient.id} />
      </div>
      {patient.emergencyUntil ? (
        <Notice tone="flag" title={t('patients.emergency.active')}>
          {t('patients.emergency.activeUntil', { when: format.dateTime(patient.emergencyUntil) })}
        </Notice>
      ) : null}
      <Tabs
        label={t('patients.one')}
        items={tabs}
        value={tab}
        onChange={(next) => setParams(next === 'overview' ? {} : { tab: next }, { replace: true })}
      />
      {starting ? <StartEncounterDialog patientId={patient.id} onClose={() => setStarting(false)} /> : null}
      {booking ? (
        <AppointmentDialog seed={{ patientId: patient.id }} onClose={() => setBooking(false)} onSaved={() => void screen.refresh()} />
      ) : null}
      {emergency ? (
        <ReasonDialog
          title={t('patients.emergency.open')}
          description={t('patients.emergency.body')}
          label={t('patients.emergency.reason')}
          confirmLabel={t('patients.emergency.confirm')}
          destructive
          pending={change.busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => setEmergency(false)}
          onConfirm={(reason) =>
            void change
              .run(() => apiPost<PatientDto>(API.PATIENTS.EMERGENCY(patient.id), { reason }), t('patients.emergency.opened'))
              .then((done) => {
                if (done === undefined) return;
                setEmergency(false);
                navigate(routePath('patientView', { id: patient.id }), { replace: true });
              })
          }
        />
      ) : null}
    </div>
  );
}

/** What the line under the name does not already say, beside everything that has happened. */
function Overview({ patient }: { patient: PatientDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can } = useAuth();
  const { emergencyContactName, emergencyContactRelation, emergencyContactPhone } = patient;
  const facts: [string, ReactNode][] = [
    [t('fields.dateOfBirth'), patient.dateOfBirth ? format.date(patient.dateOfBirth) : null],
    [t('fields.nationalId'), patient.nationalId],
    [t('fields.email'), patient.email],
    [t('fields.address'), [patient.address, patient.city].filter(Boolean).join(', ')],
    [
      t('patients.sections.emergency'),
      emergencyContactName || emergencyContactPhone ? (
        <>
          {emergencyContactName}
          {emergencyContactRelation ? ` (${emergencyContactRelation})` : null}
          {emergencyContactPhone ? (
            <span className="block">
              <PhoneLink number={emergencyContactPhone} />
            </span>
          ) : null}
        </>
      ) : null,
    ],
    [
      t('patients.contactBy'),
      [patient.allowEmail ? t('fields.email') : null, patient.allowSms ? t('patients.sms') : null].filter(Boolean).join(', ') || t('patients.noContact'),
    ],
    [t('patients.homeBranch'), patient.branchName],
    [t('fields.registered'), format.date(patient.createdAt)],
  ];
  // What nobody has asked yet, in one line: a column of dashes would say it eight times.
  const missing = [
    ...(patient.phone ? [] : [t('fields.phone')]),
    ...(patient.bloodGroup ? [] : [t('fields.bloodGroup')]),
    ...facts.filter(([, value]) => !value).map(([label]) => label),
  ];
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <section className="max-w-xl min-w-0">
        <h2 className="flex min-h-8 items-center text-md font-semibold text-ink">{t('patients.details')}</h2>
        <dl className="mt-1.5">
          {facts.map(([label, value]) =>
            value ? (
              <DetailRow key={label} label={label}>
                {value}
              </DetailRow>
            ) : null,
          )}
          {missing.length > 0 ? (
            <DetailRow label={t('patients.missing')}>
              <span className="text-graphite-500">{missing.join(', ')}</span>
            </DetailRow>
          ) : null}
        </dl>
        {patient.notes ? (
          <dl className="mt-3 border-t border-rule-subtle pt-3">
            <DetailItem label={t('fields.notes')}>
              <span className="whitespace-pre-line">{patient.notes}</span>
            </DetailItem>
          </dl>
        ) : null}
      </section>
      <div className="min-w-0">
        {can(P.Clinical.View) ? (
          <Timeline patientId={patient.id} />
        ) : can(P.Appointment.View) ? (
          <section aria-labelledby="patient-appointments">
            <h2 id="patient-appointments" className="flex min-h-8 items-center text-md font-semibold text-ink">
              {t('nav.appointments')}
            </h2>
            <div className="mt-1 border-t border-rule-subtle">
              <PatientAhead patientId={patient.id} />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** The patient's photo is rarely changed, so what can be done to it is in the record's menu. */
function usePhoto(patient: PatientDto): { actions: ActionMenuItem[]; picker: ReactNode } {
  const [removing, setRemoving] = useState(false);
  const { t } = useTranslation();
  const { can } = useAuth();
  const change = useChange();
  const picker = useRef<HTMLInputElement>(null);
  if (!can(P.Patient.Update)) return { actions: [], picker: null };
  const upload = (file: File) => {
    const form = new FormData();
    form.append('file', file);
    void change.run(() => apiPost(API.PATIENTS.PHOTO(patient.id), form), t('patients.photoSaved'));
  };
  const remove = async () => {
    await change.run(async () => {
      await apiDelete(API.PATIENTS.PHOTO(patient.id));
      return true;
    }, t('patients.photoRemoved'));
    setRemoving(false);
  };
  return {
    actions: [
      {
        key: 'photo',
        label: t(patient.photoUrl ? 'patients.changePhoto' : 'patients.addPhoto'),
        disabled: change.busy,
        onSelect: () => picker.current?.click(),
      },
      ...(patient.photoUrl
        ? [{ key: 'removePhoto', label: t('patients.removePhoto'), danger: true, disabled: change.busy, onSelect: () => setRemoving(true) }]
        : []),
    ],
    picker: (
      <>
      <input
        ref={picker}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('patients.photo')}
        accept="image/png,image/jpeg,image/webp"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) upload(file);
        }}
      />
      {removing ? (
        <ConfirmDialog
          title={t('patients.removePhotoTitle')}
          description={patient.fullName}
          confirmLabel={t('common.remove')}
          pending={change.busy}
          onConfirm={() => void remove()}
          onClose={() => setRemoving(false)}
        />
      ) : null}
      </>
    ),
  };
}

/** Each part of the record on its own tab is the list page's grid, for this patient. */
const usePatientParams = (patientId: number) => useMemo(() => ({ patientId }), [patientId]);

/** One primary button to a screen: the head's own (a consultation, an appointment) or, for whoever has neither, the tab's. */
const useTabButton = () => {
  const { can } = useAuth();
  return can([P.Encounter.Write, P.Appointment.Manage]) ? 'secondary' : 'primary';
};

/** For whoever reads no clinical record: all of the patient's appointments, and only here. */
function Appointments({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const appointments = useAppointmentGrid({ withPatient: false });
  return (
    <>
      <GridCard<{ id: number }>
        title={t('nav.appointments')}
        {...appointments.grid}
        additionalParams={usePatientParams(patientId)}
      />
      {appointments.dialogs}
    </>
  );
}

/** What is ahead in a line each, then every visit: one list, as long as it is. */
function Visits({ patientId }: { patientId: number }) {
  return (
    <div className="-mt-3 space-y-8">
      <PatientAhead patientId={patientId} />
      <PatientVisits patientId={patientId} />
    </div>
  );
}

function Prescriptions({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const variant = useTabButton();
  return (
    <GridCard<{ id: number }>
      title={t('nav.prescriptions')}
      {...usePrescriptionGrid({ withPatient: false })}
      additionalParams={usePatientParams(patientId)}
      actions={
        can(P.Prescription.Write) ? (
          <Link className={buttonClass(variant, 'sm')} to={`${ROUTES.prescriptionNew.path}?patientId=${patientId}`}>
            {t('prescriptions.new')}
          </Link>
        ) : null
      }
    />
  );
}

function Laboratory({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const variant = useTabButton();
  const [requesting, setRequesting] = useState(false);
  return (
    <>
      <GridCard<{ id: number }>
        title={t('nav.labOrders')}
        {...useLabOrderGrid({ withPatient: false })}
        additionalParams={usePatientParams(patientId)}
        actions={
          can(P.Lab.Request) ? (
            <Button size="sm" variant={variant} onClick={() => setRequesting(true)}>
              {t('labOrders.new')}
            </Button>
          ) : null
        }
      />
      {requesting ? (
        <RequestTestsDialog
          patientId={patientId}
          onClose={() => setRequesting(false)}
          onSaved={(order) => navigate(routePath('labOrderView', { id: order.id }))}
        />
      ) : null}
    </>
  );
}

function Documents({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const variant = useTabButton();
  const [adding, setAdding] = useState(false);
  const documents = useDocumentGrid({ withPatient: false });
  return (
    <>
      <GridCard<DocumentRow>
        title={t('nav.documents')}
        {...documents.grid}
        additionalParams={usePatientParams(patientId)}
        actions={
          can(P.Document.Upload) ? (
            <Button size="sm" variant={variant} onClick={() => setAdding(true)}>
              {t('documents.add')}
            </Button>
          ) : null
        }
      />
      {adding ? <DocumentDialog patientId={patientId} onClose={() => setAdding(false)} onSaved={documents.refresh} /> : null}
      {documents.dialogs}
    </>
  );
}
