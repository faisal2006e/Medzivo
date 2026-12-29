import { useCallback, useMemo, useReducer, useState } from 'react';
import type { CustomContextMenuItem } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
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
import { P } from '@/types/permissions';
import { useDeleteUser, useSetUserActive } from '../api';
import { userColumns } from '../columns';
import { ActiveDialog } from '../../components/ActiveDialog';
import { ResetPasswordDialog } from '../components/ResetPasswordDialog';
import { SupportAccountDialog } from '../components/SupportAccountDialog';
import type { UserListRow } from '../types';

/** Read by the name, the status and the row actions even when their columns are hidden. Module scope: a stable reference. */
const REQUIRED_FIELDS = ['id', 'fullName', 'isActive', 'isLockedOut', 'isSupport'];

type Pending = { kind: 'delete' | 'active' | 'reset' | 'support'; row: UserListRow } | null;

/** Medzivo Support is Medzivo's (docs/27): every action on its row explains that instead. */
function unlessSupport(
  act: (row: UserListRow) => void,
  explain: (row: UserListRow) => void,
): (row: UserListRow) => void {
  return (row) => (row.isSupport ? explain(row) : act(row));
}

/** `/people/users` (User.View). */
export default function UserListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const { can } = useAuth();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [pending, setPending] = useState<Pending>(null);

  const setActive = useSetUserActive();
  const deleteUser = useDeleteUser();
  const mayUpdate = can(P.User.Update);
  const columns = useMemo(() => userColumns(t, mayUpdate), [t, mayUpdate]);
  const mayDelete = can(P.User.Delete);

  const explainSupport = useCallback(
    (row: UserListRow) => setPending({ kind: 'support', row }),
    [],
  );
  const edit = unlessSupport(
    (row) => navigate(routePath('userEdit', { id: row.id })),
    explainSupport,
  );

  const changeStatus = async (row: UserListRow, active: boolean) => {
    try {
      await setActive.mutateAsync({ id: row.id, active });
      toast.success(
        t(active ? 'users.toasts.activated' : 'users.toasts.deactivated', { name: row.fullName }),
      );
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setPending(null);
    }
  };

  const remove = async (row: UserListRow) => {
    try {
      await deleteUser.mutateAsync(row.id);
      toast.success(t('users.toasts.deleted', { name: row.fullName }));
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setPending(null);
    }
  };

  const rowMenuItems = useMemo<CustomContextMenuItem[]>(
    () =>
      mayUpdate
        ? [
            {
              label: (row: UserListRow) =>
                row.isActive ? t('users.actions.deactivate') : t('users.actions.activate'),
              icon: (row: UserListRow) => rowMenuIcon(row.isActive ? 'userX' : 'userCheck'),
              onClick: unlessSupport((row) => setPending({ kind: 'active', row }), explainSupport),
              dividerBefore: true,
            },
            {
              label: t('users.actions.resetPassword'),
              icon: rowMenuIcon('key'),
              onClick: unlessSupport((row) => setPending({ kind: 'reset', row }), explainSupport),
            },
          ]
        : [],
    [explainSupport, mayUpdate, t],
  );

  return (
    <>
      <ResourceListPage<UserListRow>
        gridId="users"
        apiUrl={API.USERS.LIST}
        i18nKey="users"
        columns={columns}
        requiredFields={REQUIRED_FIELDS}
        refreshToken={refreshToken}
        exportFilename="users"
        actions={
          <Can permission={P.User.Create}>
            <Button
              size="sm"
              variant="primary"
              icon="plus"
              onClick={() => navigate(ROUTES.userNew.path)}
            >
              {t('users.add')}
            </Button>
          </Can>
        }
        {...(mayUpdate ? { onOpen: edit, onEdit: edit } : {})}
        {...(mayDelete
          ? {
              onDelete: unlessSupport((row) => setPending({ kind: 'delete', row }), explainSupport),
            }
          : {})}
        rowMenuItems={rowMenuItems}
      />

      {pending?.kind === 'support' ? (
        <SupportAccountDialog onClose={() => setPending(null)} />
      ) : null}
      {pending?.kind === 'reset' ? (
        <ResetPasswordDialog
          userId={pending.row.id}
          userName={pending.row.fullName}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'active' ? (
        <ActiveDialog
          of="users"
          name={pending.row.fullName}
          isActive={pending.row.isActive}
          pending={setActive.isPending}
          onConfirm={() => void changeStatus(pending.row, !pending.row.isActive)}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'delete' ? (
        <ConfirmDialog
          title={t('users.confirmDelete.title', { name: pending.row.fullName })}
          description={t('users.confirmDelete.body')}
          confirmLabel={t('users.confirmDelete.confirm')}
          pending={deleteUser.isPending}
          onConfirm={() => void remove(pending.row)}
          onClose={() => setPending(null)}
        />
      ) : null}
    </>
  );
}
