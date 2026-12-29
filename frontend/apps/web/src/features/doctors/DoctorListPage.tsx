import { useCallback, useMemo, useReducer, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { lookup } from '@/api/lookup';
import { queryKeys } from '@/api/queryKeys';
import { blankToNull, idOrNull } from '@/components/form';
import { booleanBadgeColumn, openColumn, rowMenuIcon, textColumn } from '@/components/grid/columns';
import { ClearFilters, boolParam, ChoiceFilter, compactParams, GridToolbar, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { FieldsDialog, type Answers, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { useLetterPads } from '@/features/letterPads/api';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { ROUTES } from '@/routes/access';
import type { DoctorDto, SaveDoctorRequest } from '@/types/api';

const REQUIRED = ['id', 'displayName', 'isActive'];
const KEYS = ['isActive'] as const;
const USERS = lookup(API.USERS.LOOKUP);
const text = (value: string | null | undefined) => value ?? '';
interface DoctorRow {
  id: number;
  displayName: string;
  isActive: boolean;
}

/** `/setup/doctors` (Doctor.Manage): who may be booked and sign, with their letter pad and signature. */
export default function DoctorListPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const toast = useToast();
  const report = useErrorReporter();
  const { user } = useAuth();
  const pads = useLetterPads();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [editing, setEditing] = useState<DoctorDto | 'new' | null>(null);
  const [showing, setShowing] = useState<DoctorDto | null>(null);
  const [deactivating, setDeactivating] = useState<DoctorRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [filters, setFilter, clearFilters] = useSeededFilters(KEYS);
  const params = useMemo(() => compactParams({ isActive: boolParam(filters.isActive) }), [filters]);
  const open = useCallback(
    async (id: number, show: (doctor: DoctorDto) => void) => {
      try {
        show(await apiGet<DoctorDto>(API.DOCTORS.DETAIL(id)));
      } catch (error) {
        report(error);
      }
    },
    [report],
  );
  const edit = (row: DoctorRow) => void open(row.id, setEditing);
  const columns = useMemo(
    () => [
      openColumn<DoctorRow>('displayName', t('fields.name'), 210, (row) => void open(row.id, setEditing)),
      textColumn('speciality', t('doctors.speciality'), 170),
      textColumn('registrationNumber', t('doctors.registration'), 140),
      booleanBadgeColumn('hasSignature', t('doctors.signature'), { trueLabel: t('doctors.hasSignature'), falseLabel: t('doctors.missingSignature'), falseTone: 'flag', usual: true }, 130),
      textColumn('phone', t('fields.phone'), 145),
      textColumn('qualifications', t('doctors.qualifications'), 200),
      booleanBadgeColumn('isActive', t('common.status'), { trueLabel: t('common.active'), falseLabel: t('common.inactive'), usual: true }, 100),
      textColumn('username', t('doctors.signsInAs'), 140, { visible: false }),
    ],
    [open, t],
  );
  const fields = useMemo<FieldSpec[]>(
    () => [
      { name: 'displayName', label: t('doctors.displayName'), hint: t('doctors.displayNameHint'), required: true, max: 100 },
      { name: 'speciality', label: t('doctors.speciality'), max: 100 },
      { name: 'qualifications', label: t('doctors.qualifications'), hint: t('doctors.qualificationsHint'), max: 300, wide: true },
      { name: 'registrationNumber', label: t('doctors.registration'), max: 50 },
      { name: 'letterPadId', label: t('doctors.letterPad'), hint: t('doctors.letterPadHint'), kind: 'select', options: (pads.data ?? []).map((pad) => ({ value: String(pad.id), label: pad.name })) },
      { name: 'phone', label: t('fields.phone'), kind: 'tel', max: 30 },
      { name: 'email', label: t('fields.email'), kind: 'email', max: 256 },
      { name: 'userId', label: t('doctors.account'), hint: t('doctors.accountHint'), kind: 'select', source: USERS },
      { name: 'visitMinutes', label: t('doctors.visitMinutes'), kind: 'whole', required: true, range: [5, 240] },
    ],
    [t, pads.data],
  );
  const changed = () => {
    refresh();
    void client.invalidateQueries({ queryKey: queryKeys.doctors.all });
  };
  const setActive = async (row: DoctorRow) => {
    setBusy(true);
    try {
      await apiPost(`${API.DOCTORS.DETAIL(row.id)}/${row.isActive ? 'deactivate' : 'activate'}`);
      toast.success(t(row.isActive ? 'doctors.deactivated' : 'doctors.activated', { name: row.displayName }));
      changed();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
      setDeactivating(null);
    }
  };
  const menu = [
    { label: t('doctors.signature'), icon: rowMenuIcon('signature'), dividerBefore: true, onClick: (row: DoctorRow) => void open(row.id, setShowing) },
    {
      label: (row: DoctorRow) => t(row.isActive ? 'doctors.deactivate' : 'doctors.activate'),
      icon: (row: DoctorRow) => rowMenuIcon(row.isActive ? 'ban' : 'checkCircle'),
      onClick: (row: DoctorRow) => (row.isActive ? setDeactivating(row) : void setActive(row)),
    },
  ];
  const doctor = editing === 'new' ? null : editing;
  return (
    <>
      <ResourceListPage<DoctorRow>
        gridId="doctors"
        apiUrl={API.DOCTORS.LIST}
        i18nKey="doctors"
        columns={columns}
        requiredFields={REQUIRED}
        additionalParams={params}
        refreshToken={refreshToken}
        exportFilename="doctors"
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <ChoiceFilter
              label={t('common.status')}
              options={[
                { value: 'true', label: t('common.active') },
                { value: 'false', label: t('common.inactive') },
              ]}
              value={filters.isActive}
              onChange={(value) => setFilter('isActive', value)}
            />
            <ClearFilters filtered={Object.keys(params).length > 0} onClear={clearFilters} />
          </GridToolbar>
        }
        actions={
          <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing('new')}>
            {t('doctors.add')}
          </Button>
        }
        // One thing, so the row's menu names it once.
        onOpen={edit}
        onEdit={edit}
        rowMenuItems={menu}
      />
      {editing ? (
        <FieldsDialog<Answers>
          key={doctor?.id ?? 'new'}
          wide
          title={t(doctor ? 'doctors.edit' : 'doctors.add')}
          editing={doctor !== null}
          description={doctor?.displayName}
          fields={fields}
          values={{
            displayName: text(doctor?.displayName),
            speciality: text(doctor?.speciality),
            qualifications: text(doctor?.qualifications),
            registrationNumber: text(doctor?.registrationNumber),
            visitMinutes: String(doctor?.visitMinutes ?? 15),
            phone: text(doctor?.phone),
            email: text(doctor?.email),
            userId: String(doctor?.userId ?? ''),
            letterPadId: String(doctor?.letterPadId ?? ''),
          }}
          onClose={() => setEditing(null)}
          onSubmit={async (values) => {
            const said = (name: string) => blankToNull(String(values[name]));
            const body: SaveDoctorRequest = {
              userId: idOrNull(String(values.userId)),
              displayName: String(values.displayName).trim(),
              speciality: said('speciality'),
              qualifications: said('qualifications'),
              registrationNumber: said('registrationNumber'),
              phone: said('phone'),
              email: said('email'),
              visitMinutes: Number(values.visitMinutes),
              letterPadId: idOrNull(String(values.letterPadId)),
            };
            if (doctor) await apiPut(API.DOCTORS.DETAIL(doctor.id), body);
            else await apiPost(API.DOCTORS.LIST, body);
            toast.success(t('doctors.saved', { name: body.displayName }));
            changed();
            setEditing(null);
          }}
        />
      ) : null}
      {deactivating ? (
        <ConfirmDialog
          title={t('doctors.deactivateTitle', { name: deactivating.displayName })}
          description={t('doctors.deactivateBody')}
          confirmLabel={t('doctors.deactivate')}
          destructive={false}
          pending={busy}
          onClose={() => setDeactivating(null)}
          onConfirm={() => void setActive(deactivating)}
        />
      ) : null}
      {showing ? (
        <SignatureDialog doctor={showing} mine={user?.doctor?.id === showing.id} onClose={() => setShowing(null)} />
      ) : null}
    </>
  );
}

/** A signature belongs to its doctor: here it is only seen, and the doctor adds it on their own profile. */
function SignatureDialog({ doctor, mine, onClose }: { doctor: DoctorDto; mine: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog
      title={t('doctors.signatureOf', { name: doctor.displayName })}
      description={t('doctors.signatureHint')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      <div className="grid h-32 place-items-center rounded-lg border border-rule bg-white p-4">
        {doctor.signatureUrl ? (
          <img src={doctor.signatureUrl} alt={t('doctors.signatureOf', { name: doctor.displayName })} className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-sm text-graphite-500">{t('doctors.noSignature')}</span>
        )}
      </div>
      <p className="mt-3 text-sm text-graphite-600">
        {mine ? (
          <>
            {t('doctors.signatureYours')}{' '}
            <Link className="text-pen-700 underline-offset-2 hover:underline" to={ROUTES.profile.path} onClick={onClose}>
              {t('doctors.openProfile')}
            </Link>
          </>
        ) : (
          t('doctors.signatureOwn')
        )}
      </p>
    </Dialog>
  );
}
