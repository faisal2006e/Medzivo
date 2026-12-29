import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { codeColumn, numberColumn, textColumn } from '@/components/grid/columns';
import type { FieldSpec } from '@/features/clinical/FieldsDialog';
import type { SaveLabTestRequest } from '@/types/api';
import { answer, CatalogPage } from './CatalogPage';

const NAMES = ['code', 'name', 'category', 'sample', 'unit', 'rangeLow', 'rangeHigh', 'rangeText'];
const RANGE = [0, 100_000_000] as const;

/** `/setup/lab-tests` (Catalog.Manage). The low and the high decide what is marked as out of range. */
export default function LabTestListPage() {
  const { t } = useTranslation();
  const columns = useMemo(
    () => [
      codeColumn('code', t('fields.code'), 90),
      textColumn('category', t('fields.category'), 125),
      textColumn('sample', t('labTests.sample'), 125),
      textColumn('unit', t('labTests.unit'), 85),
      numberColumn('rangeLow', t('labTests.rangeLow'), 112),
      numberColumn('rangeHigh', t('labTests.rangeHigh'), 90),
      textColumn('rangeText', t('labTests.rangeText'), 150),
    ],
    [t],
  );
  const fields = useMemo<FieldSpec[]>(
    () => [
      { name: 'code', label: t('fields.code'), required: true, max: 20 },
      { name: 'name', label: t('fields.name'), required: true, max: 200 },
      { name: 'category', label: t('fields.category'), max: 100 },
      { name: 'sample', label: t('labTests.sample'), hint: t('labTests.sampleHint'), max: 100 },
      { name: 'rangeLow', label: t('labTests.rangeLow'), kind: 'decimal', range: RANGE },
      { name: 'rangeHigh', label: t('labTests.rangeHigh'), hint: t('labTests.rangeHint'), kind: 'decimal', range: RANGE },
      { name: 'unit', label: t('labTests.unit'), max: 30 },
      { name: 'rangeText', label: t('labTests.rangeText'), hint: t('labTests.rangeTextHint'), max: 200 },
    ],
    [t],
  );
  return (
    <CatalogPage<SaveLabTestRequest>
      i18nKey="labTests"
      gridId="lab-tests"
      endpoint={API.LAB_TESTS}
      nameWidth={260}
      columns={columns}
      fields={fields}
      names={NAMES}
      toRequest={(values) => ({
        code: answer(values, 'code') ?? '',
        name: answer(values, 'name') ?? '',
        category: answer(values, 'category'),
        sample: answer(values, 'sample'),
        unit: answer(values, 'unit'),
        rangeLow: answer(values, 'rangeLow'),
        rangeHigh: answer(values, 'rangeHigh'),
        rangeText: answer(values, 'rangeText'),
        isActive: values.isActive === true,
      })}
    />
  );
}
