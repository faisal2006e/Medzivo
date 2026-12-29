import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { codeColumn, textColumn } from '@/components/grid/columns';
import type { FieldSpec } from '@/features/clinical/FieldsDialog';
import type { SaveDiagnosisRequest } from '@/types/api';
import { answer, CatalogPage } from './CatalogPage';

const NAMES = ['code', 'name', 'category'];

/** `/setup/diagnoses` (Catalog.Manage): the diagnoses this clinic uses, by their ICD-10 codes. */
export default function DiagnosisListPage() {
  const { t } = useTranslation();
  const columns = useMemo(
    () => [codeColumn('code', t('fields.code'), 110), textColumn('category', t('fields.category'), 260)],
    [t],
  );
  const fields = useMemo<FieldSpec[]>(
    () => [
      { name: 'code', label: t('diagnoses.code'), required: true, max: 20 },
      { name: 'category', label: t('fields.category'), max: 100 },
      { name: 'name', label: t('fields.name'), required: true, max: 250, wide: true },
    ],
    [t],
  );
  return (
    <CatalogPage<SaveDiagnosisRequest>
      i18nKey="diagnoses"
      gridId="diagnoses"
      endpoint={API.DIAGNOSES}
      nameWidth={440}
      columns={columns}
      fields={fields}
      names={NAMES}
      toRequest={(values) => ({
        code: answer(values, 'code') ?? '',
        name: answer(values, 'name') ?? '',
        category: answer(values, 'category'),
        isActive: values.isActive === true,
      })}
    />
  );
}
