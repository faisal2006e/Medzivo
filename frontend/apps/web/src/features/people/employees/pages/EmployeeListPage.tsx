import { useMemo, useReducer, useState } from 'react';
import type { CustomContextMenuItem } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { rowMenuIcon } from '@/components/grid/columns';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/toast';
import { Can } from '@/features/auth/Can';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { ROUTES, routePath } from '@/routes/access';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { useDeleteEmployee, useSetEmployeeActive } from '../api';
import { employeeColumns } from '../columns';
import { ActiveDialog } from '../../components/ActiveDialog';
import type { EmployeeListRow } from '../types';

const REQUIRED_FIELDS = ['id', 'fullName', 'isActive', 'username'];

type Pending = { kind: 'delete' | 'active'; row: EmployeeListRow } | null;

/** `/people/employees` (Employee.View). */
export default function EmployeeListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const { can } = useAuth();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [pending, setPending] = useState<Pending>(null);
  const setActive = useSetEmployeeActive();
  const deleteEmployee = useDeleteEmployee();
  const mayManage = can(P.Employee.Manage);
  const columns = useMemo(() => employeeColumns(t, mayManage), [t, mayManage]);

  const edit = (row: EmployeeListRow) => navigate(routePath('employeeEdit', { id: row.id }));

  const changeStatus = async (row: EmployeeListRow, active: boolean) => {
    try {
      await setActive.mutateAsync({ id: row.id, active });
      toast.success(
        t(active ? 'employees.toasts.activated' : 'employees.toasts.deactivated', {
          name: row.fullName,
        }),
      );
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setPending(null);
    }
  };

  const remove = async (row: EmployeeListRow) => {
    try {
      await deleteEmployee.mutateAsync(row.id);
      toast.success(t('employees.toasts.deleted', { name: row.fullName }));
      refresh();
    } catch (error) {
      if (toApiError(error).code === ErrorCode.InUse && row.username) {
        toast.error(t('employees.inUse', { name: row.fullName, username: row.username }));
      } else report(error);
    } finally {
      setPending(null);
    }
  };

  const rowMenuItems = useMemo<CustomContextMenuItem[]>(
    () =>
      mayManage
        ? [
            {
              label: (row: EmployeeListRow) =>
                row.isActive ? t('employees.actions.deactivate') : t('employees.actions.activate'),
              icon: (row: EmployeeListRow) => rowMenuIcon(row.isActive ? 'userX' : 'userCheck'),
              onClick: (row: EmployeeListRow) => setPending({ kind: 'active', row }),
              dividerBefore: true,
            },
          ]
        : [],
    [mayManage, t],
  );

  return (
    <>
      <ResourceListPage<EmployeeListRow>
        gridId="employees"
        apiUrl={API.EMPLOYEES.LIST}
        i18nKey="employees"
        columns={columns}
        requiredFields={REQUIRED_FIELDS}
        refreshToken={refreshToken}
        exportFilename="employees"
        actions={
          <Can permission={P.Employee.Manage}>
            <Button
              size="sm"
              variant="primary"
              icon="plus"
              onClick={() => navigate(ROUTES.employeeNew.path)}
            >
              {t('employees.add')}
            </Button>
          </Can>
        }
        {...(mayManage
          ? {
              onOpen: edit,
              onEdit: edit,
              onDelete: (row: EmployeeListRow) => setPending({ kind: 'delete', row }),
            }
          : {})}
        rowMenuItems={rowMenuItems}
      />

      {pending?.kind === 'active' ? (
        <ActiveDialog
          of="employees"
          name={pending.row.fullName}
          isActive={pending.row.isActive}
          username={pending.row.username}
          pending={setActive.isPending}
          onConfirm={() => void changeStatus(pending.row, !pending.row.isActive)}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'delete' ? (
        <ConfirmDialog
          title={t('employees.confirmDelete.title', { name: pending.row.fullName })}
          description={
            pending.row.username
              ? t('employees.confirmDelete.bodyLinked', { username: pending.row.username })
              : t('employees.confirmDelete.body')
          }
          confirmLabel={t('employees.confirmDelete.confirm')}
          pending={deleteEmployee.isPending}
          onConfirm={() => void remove(pending.row)}
          onClose={() => setPending(null)}
        />
      ) : null}
    </>
  );
}
