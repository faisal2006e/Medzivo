import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { textColumn } from '@/components/grid/columns';
import type { FieldSpec } from '@/features/clinical/FieldsDialog';
import type { SaveMedicineRequest } from '@/types/api';
import { answer, CatalogPage } from './CatalogPage';

const NAMES = ['name', 'genericName', 'strength', 'form', 'route', 'manufacturer'];

/** `/setup/medicines` (Catalog.Manage). The generic name is what allergies are checked against. */
export default function MedicineListPage() {
  const { t } = useTranslation();
  const columns = useMemo(
    () => [
      textColumn('genericName', t('medicines.genericName'), 220),
      textColumn('strength', t('prescriptions.fields.strength'), 110),
      textColumn('form', t('prescriptions.fields.form'), 110),
      textColumn('route', t('prescriptions.fields.route'), 110),
      textColumn('manufacturer', t('medicines.manufacturer'), 180),
    ],
    [t],
  );
  const fields = useMemo<FieldSpec[]>(
    () => [
      { name: 'name', label: t('fields.name'), required: true, max: 200 },
      { name: 'genericName', label: t('medicines.genericName'), hint: t('medicines.genericHint'), max: 200 },
      { name: 'strength', label: t('prescriptions.fields.strength'), max: 50 },
      { name: 'form', label: t('prescriptions.fields.form'), max: 50 },
      { name: 'route', label: t('prescriptions.fields.route'), max: 50 },
      { name: 'manufacturer', label: t('medicines.manufacturer'), max: 150 },
    ],
    [t],
  );
  return (
    <CatalogPage<SaveMedicineRequest>
      i18nKey="medicines"
      gridId="medicines"
      endpoint={API.MEDICINES}
      nameWidth={220}
      columns={columns}
      fields={fields}
      names={NAMES}
      toRequest={(values) => ({
        name: answer(values, 'name') ?? '',
        genericName: answer(values, 'genericName'),
        strength: answer(values, 'strength'),
        form: answer(values, 'form'),
        route: answer(values, 'route'),
        manufacturer: answer(values, 'manufacturer'),
        isActive: values.isActive === true,
      })}
    />
  );
}
