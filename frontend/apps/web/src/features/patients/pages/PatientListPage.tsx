import { useMemo, useReducer, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { Column, CustomContextMenuItem } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { apiDelete, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import {
  booleanBadgeColumn,
  codeColumn,
  dateColumn,
  dateTimeColumn,
  labelColumn,
  recordColumn,
  rowMenuIcon,
  textColumn,
} from '@/components/grid/columns';
import { ClearFilters, boolParam, ChoiceFilter, compactParams, GridToolbar, idParam, LookupFilter, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useChange } from '@/features/clinical/change';
import { GENDERS, labels } from '@/features/clinical/options';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES, routePath } from '@/routes/access';
import { P } from '@/types/permissions';

interface PatientRow {
  id: number;
  code: string;
  fullName: string;
  isActive: boolean;
}

const REQUIRED_FIELDS = ['id', 'code', 'fullName', 'isActive'];
const FILTER_KEYS = ['branchId', 'isActive'] as const;

/** Two patients may share a name: the record number says which of them it is. */
function About({ code, children }: { code: string; children: ReactNode }) {
  return (
    <>
      <p className="mb-2 text-sm text-graphite-500">{code}</p>
      <p>{children}</p>
    </>
  );
}

function patientColumns(t: TFunction): Column[] {
  return [
    recordColumn<PatientRow>('fullName', t('fields.fullName'), 235, (row) =>
      routePath('patientView', { id: row.id }),
    ),
    codeColumn('code', t('fields.recordNumber'), 120),
    labelColumn('gender', t('fields.gender'), labels('patients.genders', GENDERS), 100),
    dateColumn('dateOfBirth', t('fields.dateOfBirth'), 120),
    textColumn('phone', t('fields.phone'), 145),
    textColumn('nationalId', t('fields.nationalId'), 150, { visible: false }),
    textColumn('bloodGroup', t('fields.bloodGroup'), 115, { visible: false }),
    textColumn('email', t('fields.email'), 200, { visible: false }),
    textColumn('city', t('fields.city'), 125),
    textColumn('branchName', t('fields.branch'), 150, { visible: false }),
    // Nearly everybody is active: only the others are worth a word.
    booleanBadgeColumn('isActive', t('common.status'), { trueLabel: t('common.active'), falseLabel: t('common.inactive'), usual: true }, 90),
    dateTimeColumn('createdAt', t('fields.registered'), 165),
  ];
}

/** `/patients` (Patient.View): the register, and the way into every record. */
export default function PatientListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const change = useChange();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [deleting, setDeleting] = useState<PatientRow | null>(null);
  const [deactivating, setDeactivating] = useState<PatientRow | null>(null);
  const [filters, setFilter, clearFilters] = useSeededFilters(FILTER_KEYS);
  const columns = useMemo(() => patientColumns(t), [t]);
  const params = useMemo(
    () =>
      compactParams({ branchId: idParam(filters.branchId), isActive: boolParam(filters.isActive) }),
    [filters],
  );
  const mayUpdate = can(P.Patient.Update);

  const setActive = async (row: PatientRow, active: boolean) => {
    const done = await change.run(
      () => apiPost(active ? API.PATIENTS.ACTIVATE(row.id) : API.PATIENTS.DEACTIVATE(row.id)),
      t(active ? 'patients.activated' : 'patients.deactivated', { name: row.fullName }),
    );
    setDeactivating(null);
    if (done !== undefined) refresh();
  };

  const rowMenuItems = useMemo<CustomContextMenuItem[]>(
    () =>
      mayUpdate
        ? [
            {
              label: (row: PatientRow) =>
                row.isActive ? t('patients.deactivate') : t('patients.activate'),
              icon: (row: PatientRow) => rowMenuIcon(row.isActive ? 'ban' : 'checkCircle'),
              onClick: (row: PatientRow) => (row.isActive ? setDeactivating(row) : void setActive(row, true)),
              dividerBefore: true,
            },
          ]
        : [],
    // setActive only closes over stable handles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mayUpdate, t],
  );

  return (
    <>
      <ResourceListPage<PatientRow>
        gridId="patients"
        apiUrl={API.PATIENTS.LIST}
        i18nKey="patients"
        columns={columns}
        requiredFields={REQUIRED_FIELDS}
        additionalParams={params}
        refreshToken={refreshToken}
        exportFilename="patients"
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <LookupFilter
              label={t('fields.branch')}
              endpoint={API.BRANCHES.LOOKUP}
              value={filters.branchId}
              onChange={(value) => setFilter('branchId', value)}
            />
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
          can(P.Patient.Create) ? (
            <Button
              size="sm"
              variant="primary"
              icon="plus"
              onClick={() => navigate(ROUTES.patientNew.path)}
            >
              {t('patients.new')}
            </Button>
          ) : null
        }
        onOpen={(row) => navigate(routePath('patientView', { id: row.id }))}
        {...(mayUpdate
          ? { onEdit: (row: PatientRow) => navigate(routePath('patientEdit', { id: row.id })) }
          : {})}
        {...(can(P.Patient.Delete) ? { onDelete: setDeleting } : {})}
        rowMenuItems={rowMenuItems}
      />
      {deactivating ? (
        <ConfirmDialog
          title={t('patients.deactivateTitle', { name: deactivating.fullName })}
          description={<About code={deactivating.code}>{t('patients.deactivateBody')}</About>}
          confirmLabel={t('patients.deactivate')}
          destructive={false}
          pending={change.busy}
          onClose={() => setDeactivating(null)}
          onConfirm={() => void setActive(deactivating, false)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('patients.deleteTitle', { name: deleting.fullName })}
          description={<About code={deleting.code}>{t('patients.deleteBody')}</About>}
          confirmLabel={t('common.delete')}
          pending={change.busy}
          onClose={() => setDeleting(null)}
          onConfirm={() =>
            void change
              .run(async () => {
                await apiDelete(API.PATIENTS.DETAIL(deleting.id));
                return true;
              }, t('patients.deleted', { name: deleting.fullName }))
              .then((done) => {
                setDeleting(null);
                if (done) refresh();
              })
          }
        />
      ) : null}
    </>
  );
}
