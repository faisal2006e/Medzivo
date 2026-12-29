import React, { useMemo, useReducer, useState } from 'react';
import type { Column, CustomContextMenuItem } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/client';
import { openCell, rowMenuIcon } from '@/components/grid/columns';
import {
  boolParam,
  ChoiceFilter,
  compactParams,
  ClearFilters,
  GridToolbar,
  useSeededFilters,
} from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { translateKey } from '@/i18n';
import { ErrorCode } from '@/types/envelope';
import type { PermissionRequirement } from '@/types/permissions';
import { useMasterDelete, useMasterSetActive, useMasterSetDefault, type MasterApi } from './api';

/** The fields every master list row carries (docs/12 §2). */
export interface MasterRow {
  id: number;
  name: string;
  isActive: boolean;
  isDefault?: boolean;
  productCount?: number;
}

export interface MasterFormRenderProps {
  /** The record to edit, or null to create one. */
  id: number | null;
  onClose: () => void;
  onSaved: (name: string, created: boolean) => void;
}

export interface MasterListPageProps<TDto extends { id: number }, TSave> {
  gridId: string;
  apiUrl: string;
  /**
   * i18n namespace. Besides the list page's `title` / `subtitle` / `empty`, it
   * holds `add`, `actions.*`, `toasts.*`, `confirmDelete.*`,
   * `confirmDeactivate.*`, `inUse` and — for a list with a default —
   * `defaultLocked` (masters.test.ts checks every namespace has them).
   */
  i18nKey: string;
  columns: Column[];
  /** Read by the row actions even when their columns are hidden. Module scope. */
  requiredFields: string[];
  /** Who may add, edit, activate, deactivate and delete. */
  managePermission: PermissionRequirement;
  api: MasterApi<TDto, TSave>;
  renderForm: (props: MasterFormRenderProps) => React.ReactNode;
  /** Taxes and locations: one record is the default, and it can be made so from the menu. */
  hasDefault?: boolean;
  /** Filters beside the built-in status filter (a location's type). */
  extraFilters?: React.ReactNode;
  /** Their grid parameters, set ones only. Memoise. */
  extraParams?: Record<string, unknown>;
  onClearExtraFilters?: () => void;
}

const STATUS_FILTER = ['isActive'] as const;

type Pending<TRow> = { kind: 'delete' | 'deactivate'; row: TRow } | null;

/**
 * A master list — brands, units, taxes, locations: the grid, an Add button,
 * a row menu (edit, activate/deactivate, make default, delete) and the modal
 * form. A delete the server refuses because the record is still used (422
 * IN_USE) is explained in words that say what to do instead.
 */
export function MasterListPage<TRow extends MasterRow, TDto extends { id: number }, TSave>({
  gridId,
  apiUrl,
  i18nKey,
  columns,
  requiredFields,
  managePermission,
  api,
  renderForm,
  hasDefault = false,
  extraFilters,
  extraParams,
  onClearExtraFilters,
}: MasterListPageProps<TDto, TSave>) {
  const { t } = useTranslation();
  const toast = useToast();
  // Every master grid declares `isActive` (docs/12 §2).
  const [filters, setFilter, clearFilters] = useSeededFilters(STATUS_FILTER);
  const params = useMemo(
    () => compactParams({ isActive: boolParam(filters.isActive), ...extraParams }),
    [filters, extraParams],
  );
  const statusOptions = useMemo(
    () => [
      { value: 'true', label: t('common.active') },
      { value: 'false', label: t('common.inactive') },
    ],
    [t],
  );
  const report = useErrorReporter();
  const { can } = useAuth();
  const mayManage = can(managePermission);
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [editing, setEditing] = useState<{ id: number | null } | null>(null);
  const [pending, setPending] = useState<Pending<TRow>>(null);
  const setActive = useMasterSetActive(api);
  const remove = useMasterDelete(api);
  const setDefault = useMasterSetDefault(api);

  const text = (key: string, vars?: Record<string, unknown>) =>
    translateKey(`${i18nKey}.${key}`, vars);

  const changeStatus = async (row: TRow, active: boolean) => {
    try {
      await setActive.mutateAsync({ id: row.id, active });
      toast.success(text(active ? 'toasts.activated' : 'toasts.deactivated', { name: row.name }));
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setPending(null);
    }
  };

  const makeDefault = async (row: TRow) => {
    try {
      await setDefault.mutateAsync(row.id);
      toast.success(text('toasts.madeDefault', { name: row.name }));
      refresh();
    } catch (error) {
      report(error);
    }
  };

  const doDelete = async (row: TRow) => {
    try {
      await remove.mutateAsync(row.id);
      toast.success(text('toasts.deleted', { name: row.name }));
      refresh();
    } catch (error) {
      if (toApiError(error).code === ErrorCode.InUse) {
        toast.error(text('inUse', { name: row.name, count: row.productCount ?? 0 }));
      } else report(error);
    } finally {
      setPending(null);
    }
  };

  /** The default record cannot be deactivated or deleted (422); say so before asking the server. */
  const guardDefault = (row: TRow, then: () => void) => {
    if (hasDefault && row.isDefault) toast.warning(text('defaultLocked', { name: row.name }));
    else then();
  };

  const rowMenuItems = useMemo<CustomContextMenuItem[]>(() => {
    if (!mayManage) return [];
    const items: CustomContextMenuItem[] = [
      {
        label: (row: TRow) =>
          row.isActive ? text('actions.deactivate') : text('actions.activate'),
        icon: (row: TRow) => rowMenuIcon(row.isActive ? 'ban' : 'checkCircle'),
        onClick: (row: TRow) => {
          if (!row.isActive) void changeStatus(row, true);
          else guardDefault(row, () => setPending({ kind: 'deactivate', row }));
        },
        dividerBefore: true,
      },
    ];
    if (hasDefault) {
      items.push({
        label: (row: TRow) =>
          row.isDefault ? text('actions.isDefault') : text('actions.setDefault'),
        icon: rowMenuIcon('star'),
        onClick: (row: TRow) => {
          if (row.isDefault) toast.info(text('actions.isDefault'));
          else if (!row.isActive) toast.warning(text('defaultInactive', { name: row.name }));
          else void makeDefault(row);
        },
      });
    }
    return items;
    // The handlers close over stable mutation and toast handles; the menu only
    // needs rebuilding when the permission or the namespace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mayManage, hasDefault, i18nKey]);

  const edit = (row: TRow) => setEditing({ id: row.id });
  // The name opens the record, unless the list draws its names in a way of its own.
  const opening = useMemo(
    () =>
      columns.map((column) =>
        mayManage && column.field === 'name' && !column.cellRenderer
          ? { ...column, cellRenderer: openCell((row: TRow) => setEditing({ id: row.id })) }
          : column,
      ),
    [columns, mayManage],
  );

  return (
    <>
      <ResourceListPage<TRow>
        gridId={gridId}
        apiUrl={apiUrl}
        i18nKey={i18nKey}
        columns={opening}
        requiredFields={requiredFields}
        refreshToken={refreshToken}
        exportFilename={gridId}
        additionalParams={params}
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <ChoiceFilter
              label={t('common.status')}
              options={statusOptions}
              value={filters.isActive}
              onChange={(value) => setFilter('isActive', value)}
            />
            {extraFilters}
            <ClearFilters
              filtered={Object.keys(params).length > 0}
              onClear={() => {
                clearFilters();
                onClearExtraFilters?.();
              }}
            />
          </GridToolbar>
        }
        actions={
          mayManage ? (
            <Button
              size="sm"
              variant="primary"
              icon="plus"
              onClick={() => setEditing({ id: null })}
            >
              {text('add')}
            </Button>
          ) : null
        }
        {...(mayManage
          ? {
              onOpen: edit,
              onEdit: edit,
              onDelete: (row: TRow) => guardDefault(row, () => setPending({ kind: 'delete', row })),
            }
          : {})}
        rowMenuItems={rowMenuItems}
      />

      {editing
        ? renderForm({
            id: editing.id,
            onClose: () => setEditing(null),
            onSaved: (name, created) => {
              toast.success(text(created ? 'toasts.created' : 'toasts.updated', { name }));
              setEditing(null);
              refresh();
            },
          })
        : null}

      {pending?.kind === 'deactivate' ? (
        <ConfirmDialog
          title={text('confirmDeactivate.title', { name: pending.row.name })}
          description={text('confirmDeactivate.body')}
          confirmLabel={text('actions.deactivate')}
          destructive={false}
          pending={setActive.isPending}
          onConfirm={() => void changeStatus(pending.row, false)}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'delete' ? (
        <ConfirmDialog
          title={text('confirmDelete.title', { name: pending.row.name })}
          description={text('confirmDelete.body')}
          confirmLabel={text('confirmDelete.confirm')}
          pending={remove.isPending}
          onConfirm={() => void doDelete(pending.row)}
          onClose={() => setPending(null)}
        />
      ) : null}
    </>
  );
}
