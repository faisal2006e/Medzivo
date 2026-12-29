import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { useRecordFilters } from '@/features/clinical/RecordFilters';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES } from '@/routes/access';
import { P } from '@/types/permissions';
import { usePrescriptionGrid } from '../grid';

/** `/prescriptions` (Prescription.View). */
export default function PrescriptionListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const grid = usePrescriptionGrid({ withPatient: true });
  const { params, toolbar } = useRecordFilters();
  return (
    <ResourceListPage<{ id: number }>
      {...grid}
      i18nKey="prescriptions"
      additionalParams={params}
      toolbar={toolbar}
      actions={
        can(P.Prescription.Write) ? (
          <Button size="sm" variant="primary" icon="plus" onClick={() => navigate(ROUTES.prescriptionNew.path)}>
            {t('prescriptions.new')}
          </Button>
        ) : null
      }
    />
  );
}
