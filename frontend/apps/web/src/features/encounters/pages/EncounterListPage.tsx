import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { useRecordFilters } from '@/features/clinical/RecordFilters';
import { useAuth } from '@/hooks/useAuth';
import { P } from '@/types/permissions';
import { useEncounterGrid } from '../grid';
import { StartEncounterDialog } from '../StartEncounterDialog';

/** `/consultations` (Clinical.View). */
export default function EncounterListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const grid = useEncounterGrid({ withPatient: true });
  const { params, toolbar } = useRecordFilters();
  const [starting, setStarting] = useState(false);
  return (
    <>
      <ResourceListPage<{ id: number }>
        {...grid}
        i18nKey="encounters"
        additionalParams={params}
        toolbar={toolbar}
        actions={
          can(P.Encounter.Write) ? (
            <Button size="sm" variant="primary" icon="plus" onClick={() => setStarting(true)}>
              {t('encounters.start')}
            </Button>
          ) : null
        }
      />
      {starting ? <StartEncounterDialog onClose={() => setStarting(false)} /> : null}
    </>
  );
}
