import { useMemo, useReducer, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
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
import { useDeleteRole } from '../api';
import { roleColumns } from '../columns';
import type { RoleListRow } from '../types';

const REQUIRED_FIELDS = ['id', 'name', 'isSystem', 'userCount'];

/** `/people/roles` (Role.View). */
export default function RoleListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const { can } = useAuth();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [deleting, setDeleting] = useState<RoleListRow | null>(null);
  const deleteRole = useDeleteRole();
  const columns = useMemo(() => roleColumns(t), [t]);
  const mayManage = can(P.Role.Manage);

  const open = (row: RoleListRow) => navigate(routePath('roleView', { id: row.id }));

  const remove = async (row: RoleListRow) => {
    try {
      await deleteRole.mutateAsync(row.id);
      toast.success(t('roles.toasts.deleted', { name: row.name }));
      refresh();
    } catch (error) {
      if (toApiError(error).code === ErrorCode.InUse)
        toast.error(t('roles.inUse', { name: row.name, count: row.userCount }));
      else report(error);
    } finally {
      setDeleting(null);
    }
  };

  return (
    <>
      <ResourceListPage<RoleListRow>
        gridId="roles"
        apiUrl={API.ROLES.LIST}
        i18nKey="roles"
        columns={columns}
        requiredFields={REQUIRED_FIELDS}
        refreshToken={refreshToken}
        exportFilename="roles"
        actions={
          <Can permission={P.Role.Manage}>
            <Button
              size="sm"
              variant="primary"
              icon="plus"
              onClick={() => navigate(ROUTES.roleNew.path)}
            >
              {t('roles.add')}
            </Button>
          </Can>
        }
        onOpen={open}
        {...(mayManage ? { onEdit: open } : {})}
        {...(mayManage
          ? {
              onDelete: (row: RoleListRow) => {
                if (row.isSystem) toast.warning(t('roles.readOnlySystem'));
                else setDeleting(row);
              },
            }
          : {})}
      />

      {deleting ? (
        <ConfirmDialog
          title={t('roles.confirmDelete.title', { name: deleting.name })}
          description={
            deleting.userCount > 0
              ? t('roles.confirmDelete.bodyInUse', { count: deleting.userCount })
              : t('roles.confirmDelete.body')
          }
          confirmLabel={t('roles.confirmDelete.confirm')}
          pending={deleteRole.isPending}
          onConfirm={() => void remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </>
  );
}
