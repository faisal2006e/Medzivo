import { useMemo, useReducer, useState } from 'react';
import type { Column } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiPost, apiPut } from '@/api/client';
import { booleanBadgeColumn, openColumn, rowMenuIcon } from '@/components/grid/columns';
import { ClearFilters, boolParam, ChoiceFilter, compactParams, GridToolbar, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/toast';
import { FieldsDialog, type Answers, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { translateKey } from '@/i18n';

/** Every field a row carries, by name: the dialog is filled from the row itself. */
type Row = Record<string, unknown> & { id: number; name: string };
const KEYS = ['isActive'] as const;

/**
 * A clinic's own catalogue — diagnoses, medicines, laboratory tests: the grid, and one dialog for
 * all of an entry. What was already written on records keeps the words it was written with.
 */
export function CatalogPage<TSave>({
  i18nKey,
  gridId,
  endpoint,
  nameWidth,
  columns,
  fields,
  names,
  toRequest,
}: {
  i18nKey: 'diagnoses' | 'medicines' | 'labTests';
  gridId: string;
  endpoint: { LIST: string; DETAIL: (id: number) => string };
  nameWidth: number;
  /** What follows the name. */
  columns: Column[];
  fields: FieldSpec[];
  /** The text fields, as the row and the dialog name them. Module scope. */
  names: string[];
  toRequest: (values: Answers) => TSave;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deactivating, setDeactivating] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [filters, setFilter, clearFilters] = useSeededFilters(KEYS);
  const params = useMemo(() => compactParams({ isActive: boolParam(filters.isActive) }), [filters]);
  const required = useMemo(() => ['id', 'isActive', ...names], [names]);
  const all = useMemo(
    () => [
      openColumn<Row>('name', t('fields.name'), nameWidth, setEditing),
      ...columns,
      // In use is what an entry is expected to be: only the others say what they are.
      booleanBadgeColumn('isActive', t('common.status'), { trueLabel: t('common.active'), falseLabel: t('common.inactive'), usual: true }, 90),
    ],
    [columns, nameWidth, t],
  );
  const asked = useMemo<FieldSpec[]>(
    () => [...fields, { name: 'isActive', label: t('catalogs.isActive'), hint: t('catalogs.isActiveHint'), kind: 'check', wide: true }],
    [fields, t],
  );
  const row = editing === 'new' ? null : editing;
  /** A row carries every field of its entry, so it can be edited, and switched, as it stands. */
  const valuesOf = (one: Row | null): Answers => ({
    ...Object.fromEntries(names.map((name) => [name, one?.[name] == null ? '' : String(one[name])])),
    isActive: one ? Boolean(one.isActive) : true,
  });
  const setActive = async (one: Row, isActive: boolean) => {
    setBusy(true);
    try {
      await apiPut(endpoint.DETAIL(one.id), toRequest({ ...valuesOf(one), isActive }));
      toast.success(t(isActive ? 'catalogs.activated' : 'catalogs.deactivated', { name: one.name }));
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
      setDeactivating(null);
    }
  };
  const menu = [
    {
      label: (one: Row) => t(one.isActive ? 'catalogs.deactivate' : 'catalogs.activate'),
      icon: (one: Row) => rowMenuIcon(one.isActive ? 'ban' : 'checkCircle'),
      onClick: (one: Row) => (one.isActive ? setDeactivating(one) : void setActive(one, true)),
      dividerBefore: true,
    },
  ];
  const remove = async (one: Row) => {
    setBusy(true);
    try {
      await apiDelete(endpoint.DETAIL(one.id));
      toast.success(t('catalogs.deleted', { name: one.name }));
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };
  return (
    <>
      <ResourceListPage<Row>
        gridId={gridId}
        apiUrl={endpoint.LIST}
        i18nKey={i18nKey}
        columns={all}
        requiredFields={required}
        additionalParams={params}
        refreshToken={refreshToken}
        exportFilename={gridId}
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
            {translateKey(`${i18nKey}.add`)}
          </Button>
        }
        onOpen={setEditing}
        onEdit={setEditing}
        onDelete={setDeleting}
        rowMenuItems={menu}
      />
      {editing ? (
        <FieldsDialog
          key={row?.id ?? 'new'}
          wide
          title={translateKey(`${i18nKey}.${row ? 'edit' : 'add'}`)}
          editing={row !== null}
          fields={asked}
          values={valuesOf(row)}
          onClose={() => setEditing(null)}
          onSubmit={async (answers) => {
            const body = toRequest(answers);
            if (row) await apiPut(endpoint.DETAIL(row.id), body);
            else await apiPost(endpoint.LIST, body);
            toast.success(t('catalogs.saved', { name: String(answers.name) }));
            refresh();
            setEditing(null);
          }}
        />
      ) : null}
      {deactivating ? (
        <ConfirmDialog
          title={t('catalogs.deactivateTitle', { name: deactivating.name })}
          description={t('catalogs.deactivateBody')}
          confirmLabel={t('catalogs.deactivate')}
          destructive={false}
          pending={busy}
          onClose={() => setDeactivating(null)}
          onConfirm={() => void setActive(deactivating, false)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('catalogs.deleteTitle', { name: deleting.name })}
          description={t('catalogs.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() => void remove(deleting)}
        />
      ) : null}
    </>
  );
}

/** An answer as the server takes it: trimmed, and nothing for an empty one. */
export const answer = (values: Answers, name: string): string | null => String(values[name] ?? '').trim() || null;
