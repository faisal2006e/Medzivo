import { useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { FormInput, FormSelect, FormTextarea } from '@/components/form';
import { ChoiceFilter, useSeededFilters } from '@/components/grid/filters';
import { MasterFormDialog } from '@/features/masters/MasterFormDialog';
import { MasterListPage, type MasterFormRenderProps } from '@/features/masters/MasterListPage';
import { P } from '@/types/permissions';
import {
  EMPTY_BRANCH,
  BRANCH_TYPES,
  branchColumns,
  branchSchema,
  branchesApi,
  branchToValues,
  branchTypeLabels,
  toSaveBranch,
  type BranchFormValues,
  type BranchListRow,
  type SaveBranchRequest,
} from './branches';

const REQUIRED_FIELDS = ['id', 'code', 'name', 'isActive', 'isDefault'];

const TYPE_FILTER = ['type'] as const;

/** `/settings/branches` (Settings.View; writes Settings.Update). */
export default function BranchListPage() {
  const { t } = useTranslation();
  const columns = useMemo(() => branchColumns(t), [t]);
  const [filters, setFilter, clearFilters] = useSeededFilters(TYPE_FILTER);
  const typeOptions = useMemo(() => {
    const labels = branchTypeLabels(t);
    return BRANCH_TYPES.map((type) => ({ value: type, label: labels[type] }));
  }, [t]);
  const typeParams = useMemo(
    () =>
      (BRANCH_TYPES as readonly string[]).includes(filters.type) ? { type: filters.type } : {},
    [filters.type],
  );
  return (
    <MasterListPage<BranchListRow, BranchListRow, SaveBranchRequest>
      gridId="branches"
      apiUrl={API.BRANCHES.LIST}
      i18nKey="branches"
      columns={columns}
      requiredFields={REQUIRED_FIELDS}
      managePermission={P.Settings.Update}
      api={branchesApi}
      hasDefault
      renderForm={(props) => <BranchFormDialog {...props} />}
      extraFilters={
        <ChoiceFilter
          label={t('branches.columns.type')}
          options={typeOptions}
          value={filters.type}
          onChange={(value) => setFilter('type', value)}
        />
      }
      extraParams={typeParams}
      onClearExtraFilters={clearFilters}
    />
  );
}

function BranchFormDialog({ id, onClose, onSaved }: MasterFormRenderProps) {
  const { t } = useTranslation();
  const resolver = useMemo(() => zodResolver(branchSchema(t)), [t]);
  const typeOptions = useMemo(() => {
    const labels = branchTypeLabels(t);
    return BRANCH_TYPES.map((type) => ({ value: type, label: labels[type] }));
  }, [t]);
  return (
    <MasterFormDialog<BranchFormValues, BranchListRow, SaveBranchRequest>
      id={id}
      api={branchesApi}
      title={id === null ? t('branches.form.newTitle') : t('branches.form.editTitle')}
      resolver={resolver}
      emptyValues={EMPTY_BRANCH}
      toValues={branchToValues}
      toRequest={toSaveBranch}
      onClose={onClose}
      onSaved={(branch, created) => onSaved(branch.name, created)}
      columns={2}
    >
      {(form) => (
        <>
          <FormInput
            control={form.control}
            name="name"
            label={t('branches.fields.name')}
            required
            maxLength={100}
            autoComplete="off"
          />
          <FormInput
            control={form.control}
            name="code"
            label={t('branches.fields.code')}
            required
            maxLength={20}
            autoComplete="off"
            placeholder={t('branches.fields.codePlaceholder')}
          />
          <FormSelect
            control={form.control}
            name="type"
            label={t('branches.fields.type')}
            required
            options={typeOptions}
            searchable={false}
          />
          <FormInput
            control={form.control}
            name="phone"
            label={t('branches.fields.phone')}
            type="tel"
            maxLength={30}
            autoComplete="off"
          />
          <FormTextarea
            control={form.control}
            name="address"
            label={t('branches.fields.address')}
            maxLength={500}
            rows={2}
            wide
          />
        </>
      )}
    </MasterFormDialog>
  );
}
