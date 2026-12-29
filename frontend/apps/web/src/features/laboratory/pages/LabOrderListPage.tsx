import { useState } from 'react';
import { filterParamKey } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { useRecordFilters } from '@/features/clinical/RecordFilters';
import { useAuth } from '@/hooks/useAuth';
import { routePath } from '@/routes/access';
import { P } from '@/types/permissions';
import { LAB_ORDERS_GRID, useLabOrderGrid } from '../grid';
import { RequestTestsDialog } from '../RequestTestsDialog';

/** `?status=…` (the dashboard's "to verify") as the grid's own column filter, which shows it and lets it be cleared. */
function withStatusFilter(params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  const status = next.get('status');
  next.delete('status');
  next.set(
    filterParamKey(LAB_ORDERS_GRID, 'status'),
    JSON.stringify({ conditions: [{ id: 'status-0', operator: 'equals', value: status }], logic: 'AND' }),
  );
  return next.toString();
}

/** `/laboratory` (Lab.View): every request, from the doctor's order to the released report. */
export default function LabOrderListPage() {
  const [params] = useSearchParams();
  // Before the grid is there: it reads its filters from the address once, as it opens.
  return params.get('status') ? <Navigate replace to={{ search: withStatusFilter(params) }} /> : <LabOrders />;
}

function LabOrders() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const grid = useLabOrderGrid({ withPatient: true });
  const { params, toolbar } = useRecordFilters();
  const [requesting, setRequesting] = useState(false);
  return (
    <>
      <ResourceListPage<{ id: number }>
        {...grid}
        i18nKey="labOrders"
        additionalParams={params}
        toolbar={toolbar}
        actions={
          can(P.Lab.Request) ? (
            <Button size="sm" variant="primary" icon="plus" onClick={() => setRequesting(true)}>
              {t('labOrders.new')}
            </Button>
          ) : null
        }
      />
      {requesting ? (
        <RequestTestsDialog
          onClose={() => setRequesting(false)}
          onSaved={(order) => navigate(routePath('labOrderView', { id: order.id }))}
        />
      ) : null}
    </>
  );
}
