import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { ClearFilters, compactParams, GridToolbar, idParam, LookupFilter, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { Can } from '@/features/auth/Can';
import { P } from '@/types/permissions';
import { DocumentDialog } from './DocumentDialog';
import { useDocumentGrid, type DocumentRow } from './useDocumentGrid';

const FILTER_KEYS = ['patientId'] as const;

/** `/documents` (Document.View): every file on every record this person may open. */
export default function DocumentListPage() {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [filters, setFilter, clearFilters] = useSeededFilters(FILTER_KEYS);
  const params = useMemo(() => compactParams({ patientId: idParam(filters.patientId) }), [filters]);
  const documents = useDocumentGrid({ withPatient: true });
  return (
    <>
      <ResourceListPage<DocumentRow>
        {...documents.grid}
        i18nKey="documents"
        additionalParams={params}
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <LookupFilter
              label={t('fields.patient')}
              endpoint={API.PATIENTS.LOOKUP}
              value={filters.patientId}
              onChange={(value) => setFilter('patientId', value)}
            />
            <ClearFilters filtered={Object.keys(params).length > 0} onClear={clearFilters} />
          </GridToolbar>
        }
        actions={
          <Can permission={P.Document.Upload}>
            <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding(true)}>
              {t('documents.add')}
            </Button>
          </Can>
        }
      />
      {adding ? <DocumentDialog onClose={() => setAdding(false)} onSaved={documents.refresh} /> : null}
      {documents.dialogs}
    </>
  );
}
