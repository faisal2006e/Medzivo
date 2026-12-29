import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toApiError } from '@/api/client';
import { FormActions, FormInput, FormTextarea, useServerErrors } from '@/components/form';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button, buttonClass } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES } from '@/routes/access';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import { EditedName } from '../../components/EditedName';
import { RecordPending } from '../../components/RecordPending';
import {
  useCreateRole,
  useDeleteRole,
  usePermissionCatalog,
  useRole,
  useUpdateRole,
  useUpdateRolePermissions,
} from '../api';
import { PermissionMatrix } from '../components/PermissionMatrix';
import {
  EMPTY_ROLE_FORM,
  roleFormSchema,
  roleToFormValues,
  sameCodes,
  toCreateRoleRequest,
  toUpdateRoleRequest,
  type RoleFormValues,
} from '../schemas';
import type { PermissionGroupDto, RoleDto } from '../types';

/**
 * `/people/roles/new` (Role.Manage) and `/people/roles/:id` (Role.View).
 *
 * A role is its name, description and permission matrix. It is read-only when
 * it is a system role (Super Admin holds every permission implicitly and cannot
 * be edited) or when the user lacks Role.Manage.
 */
export default function RoleFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const roleId = id === undefined ? null : Number(id);
  const valid = roleId === null || (Number.isInteger(roleId) && roleId > 0);
  const role = useRole(valid ? roleId : null);
  const catalog = usePermissionCatalog();
  const mayManage = useAuth().can(P.Role.Manage);

  if (!valid) return <NotFoundPage />;
  // Only what was never read: a later read that fails must not take the work off the screen.
  const missing = roleId !== null && role.data === undefined ? role : catalog;
  if (missing.data === undefined || catalog.data === undefined)
    return (
      <RecordPending
        parent={{ to: ROUTES.roles.path, label: t('nav.roles') }}
        title={t(roleId === null ? 'roles.new' : mayManage ? 'roles.edit' : 'roles.view')}
        query={missing}
      />
    );

  const data = role.data ?? null;
  return (
    <RoleEditor
      key={data ? `${data.id}:${data.updatedAt ?? ''}` : 'new'}
      role={data}
      groups={catalog.data}
    />
  );
}

function RoleEditor({ role, groups }: { role: RoleDto | null; groups: PermissionGroupDto[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const { user, can } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const mayManage = can(P.Role.Manage);
  const readOnly = !mayManage || Boolean(role?.isSystem);
  const granted = useMemo(() => new Set(user?.permissions ?? []), [user]);
  const allCodes = useMemo(
    () => groups.flatMap((group) => group.permissions.map((permission) => permission.code)),
    [groups],
  );

  const createRole = useCreateRole();
  const updateRole = useUpdateRole(role?.id ?? 0);
  const updatePermissions = useUpdateRolePermissions(role?.id ?? 0);
  const deleteRole = useDeleteRole();

  const schema = useMemo(() => roleFormSchema(t), [t]);
  const form = useForm<RoleFormValues>({
    resolver: zodResolver(schema),
    defaultValues: role ? roleToFormValues(role) : EMPTY_ROLE_FORM,
  });
  const applyServerErrors = useServerErrors(form);
  const { isDirty } = form.formState;
  useUnsavedChanges(isDirty);
  useTabTitle(role ? (readOnly ? role.name : t('tabs.editing', { name: role.name })) : null);

  const submit = form.handleSubmit(async (values) => {
    try {
      if (!role) {
        await createRole.mutateAsync(toCreateRoleRequest(values));
        toast.success(t('roles.toasts.created', { name: values.name.trim() }));
        navigate(ROUTES.roles.path, { replace: true });
        return;
      }
      const detailsChanged =
        values.name.trim() !== role.name ||
        (values.description.trim() || null) !== (role.description ?? null);
      const codesChanged = !sameCodes(values.permissionCodes, role.permissionCodes);
      if (detailsChanged) {
        const saved = await updateRole.mutateAsync(toUpdateRoleRequest(values));
        // Saved even if the permissions below fail: the form stops calling them changes.
        form.resetField('name', { defaultValue: saved.name });
        form.resetField('description', { defaultValue: saved.description ?? '' });
      }
      if (codesChanged)
        await updatePermissions.mutateAsync({
          permissionCodes: [...new Set(values.permissionCodes)],
        });
      toast.success(
        detailsChanged || codesChanged
          ? t('roles.toasts.updated', { name: values.name.trim() })
          : t('common.noChanges'),
      );
      navigate(ROUTES.roles.path, { replace: true });
    } catch (error) {
      report(error, applyServerErrors);
    }
  });

  const remove = async () => {
    if (!role) return;
    try {
      await deleteRole.mutateAsync(role.id);
      toast.success(t('roles.toasts.deleted', { name: role.name }));
      navigate(ROUTES.roles.path, { replace: true });
    } catch (error) {
      setConfirmDelete(false);
      const apiError = toApiError(error);
      if (apiError.code === ErrorCode.InUse)
        toast.error(t('roles.inUse', { name: role.name, count: role.userCount }));
      else report(error);
    }
  };

  const saving = createRole.isPending || updateRole.isPending || updatePermissions.isPending;
  const permissionError = form.formState.errors.permissionCodes;

  return (
    <>
      <form onSubmit={submit} noValidate className="max-w-4xl space-y-6">
        <PageHeader
          parent={{ to: ROUTES.roles.path, label: t('nav.roles') }}
          title={!role ? t('roles.new') : readOnly ? role.name : t('roles.edit')}
          subtitle={
            !role ? undefined : readOnly ? (
              t('roles.userCount', { count: role.userCount })
            ) : (
              <EditedName
                name={role.name}
                facts={[t('roles.userCount', { count: role.userCount })]}
              />
            )
          }
          actions={
            role && !readOnly ? (
              <ActionMenu
                label={t('patients.more', { name: role.name })}
                items={[
                  {
                    key: 'delete',
                    label: t('common.delete'),
                    danger: true,
                    onSelect: () => setConfirmDelete(true),
                  },
                ]}
              />
            ) : null
          }
        />

        {readOnly ? (
          <Notice>
            {role?.isSystem ? t('roles.readOnlySystem') : t('roles.readOnlyNoPermission')}
          </Notice>
        ) : null}

        <div>
          {readOnly ? (
            role?.description && !role.isSystem ? (
              <p className="pb-6 text-base text-graphite-700">{role.description}</p>
            ) : null
          ) : (
            <FormSection title={t('roles.sections.details')}>
              <FormInput
                control={form.control}
                name="name"
                label={t('roles.fields.name')}
                required
                maxLength={100}
              />
              <FormTextarea
                control={form.control}
                name="description"
                label={t('roles.fields.description')}
                maxLength={500}
                rows={2}
                wide
              />
            </FormSection>
          )}

          <section
            aria-labelledby="role-permissions-heading"
            className="border-t border-rule pt-6 first:border-t-0 first:pt-0"
          >
            <h2 id="role-permissions-heading" className="text-base font-semibold text-ink">
              {t('roles.sections.permissions')}
            </h2>
            {readOnly ? null : (
              <p className="mt-1 text-sm text-graphite-500">
                {t('roles.sections.permissionsHint')}
              </p>
            )}
            {permissionError?.message ? (
              <Notice tone="strike" live="alert" className="mt-3">
                {permissionError.message}
              </Notice>
            ) : null}
            <div className="mt-1">
              <Controller
                control={form.control}
                name="permissionCodes"
                render={({ field }) => (
                  <PermissionMatrix
                    groups={groups}
                    // Super Admin holds every permission implicitly, whatever rows it has.
                    value={role?.isSuperAdmin ? allCodes : field.value}
                    // In the order the saved ones are in: ticking and unticking leaves nothing to save.
                    onChange={(codes) => field.onChange(codes.toSorted())}
                    readOnly={readOnly}
                    canGrant={(code) => granted.has(code)}
                  />
                )}
              />
            </div>
          </section>
        </div>

        {readOnly ? null : (
          <FormActions state={saving ? 'saving' : isDirty ? 'unsaved' : role ? 'saved' : null}>
            <Link to={ROUTES.roles.path} className={buttonClass('secondary')}>
              {t('common.cancel')}
            </Link>
            <Button
              type="submit"
              variant="primary"
              busy={saving}
              disabled={Boolean(role) && !isDirty}
            >
              {role ? t('common.saveChanges') : t('roles.actions.create')}
            </Button>
          </FormActions>
        )}
      </form>

      {confirmDelete && role ? (
        <ConfirmDialog
          title={t('roles.confirmDelete.title', { name: role.name })}
          description={
            role.userCount > 0
              ? t('roles.confirmDelete.bodyInUse', { count: role.userCount })
              : t('roles.confirmDelete.body')
          }
          confirmLabel={t('roles.confirmDelete.confirm')}
          pending={deleteRole.isPending}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </>
  );
}
