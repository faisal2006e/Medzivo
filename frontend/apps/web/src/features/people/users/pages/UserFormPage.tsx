import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { lookup } from '@/api/lookup';
import { useHost } from '@/app/host';
import {
  ConflictNotice,
  FormActions,
  FormCheckbox,
  FormInput,
  FormMultiSelect,
  FormSelect,
  passwordRuleText,
  useServerErrors,
} from '@/components/form';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { Button, buttonClass } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormSection } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { ShowPasswordToggle } from '@/components/ui/ShowPasswordToggle';
import { useToast } from '@/components/ui/toast';
import { BRANCH_LOOKUP } from '@/features/clinical/branches';
import { useAuth } from '@/hooks/useAuth';
import { useBusinessClock } from '@/hooks/useBusinessClock';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES } from '@/routes/access';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import { ActiveDialog } from '../../components/ActiveDialog';
import { EditedName } from '../../components/EditedName';
import { RecordPending } from '../../components/RecordPending';
import {
  useCreateUser,
  useDeleteUser,
  useResetAuthenticator,
  useSetUserActive,
  useUpdateUser,
  useUser,
} from '../api';
import { ResetPasswordDialog } from '../components/ResetPasswordDialog';
import { SupportAccountDialog } from '../components/SupportAccountDialog';
import { UserStatusBadges } from '../components/UserStatusBadges';
import {
  EMPTY_USER_FORM,
  toCreateUserRequest,
  toUpdateUserRequest,
  userFormSchema,
  userToFormValues,
  type UserFormValues,
} from '../schemas';
import type { UserDto } from '../types';

/**
 * `/people/users/new` (User.Create) and `/people/users/:id/edit` (User.Update).
 *
 * The edit form carries the `rowVersion` it read; if someone else saved the
 * user meanwhile the server answers 409 CONCURRENCY_CONFLICT and the page says
 * so, offering to reload their version rather than overwrite it.
 */
export default function UserFormPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const report = useErrorReporter();
  const { id } = useParams();
  const userId = id === undefined ? null : Number(id);
  const valid = userId === null || (Number.isInteger(userId) && userId > 0);
  const query = useUser(valid ? userId : null);

  if (!valid) return <NotFoundPage />;
  // Only what was never read: a later read that fails must not take the work off the screen.
  if (userId !== null && query.data === undefined)
    return (
      <RecordPending
        parent={{ to: ROUTES.users.path, label: t('nav.users') }}
        title={t('users.edit')}
        query={query}
      />
    );

  const user = query.data ?? null;
  // Medzivo Support is not edited here (docs/27): what it is, and back to the list.
  if (user?.isSupport) return <SupportAccountDialog onClose={() => navigate(ROUTES.users.path)} />;

  const loadLatest = async () => {
    const latest = await query.refetch();
    if (latest.isError) report(latest.error);
  };

  // Remounted with each version read, so a reload after a conflict starts from the server's values.
  return (
    <UserEditor
      key={user ? `${user.id}:${user.rowVersion}` : 'new'}
      user={user}
      onReload={() => void loadLatest()}
    />
  );
}

function UserEditor({ user, onReload }: { user: UserDto | null; onReload: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const { user: me, can } = useAuth();
  const { authenticator } = useHost();
  const mode = user ? 'edit' : 'create';
  const isSelf = user !== null && me?.id === user.id;
  const now = useBusinessClock(60_000);

  const [conflict, setConflict] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [dialog, setDialog] = useState<'reset' | 'delete' | 'active' | 'authenticator' | null>(
    null,
  );

  const createUser = useCreateUser();
  const updateUser = useUpdateUser(user?.id ?? 0);
  const setActive = useSetUserActive();
  const deleteUser = useDeleteUser();
  const resetAuthenticator = useResetAuthenticator();

  const roles = useMemo(() => lookup(API.ROLES.LOOKUP), []);
  const employees = useMemo(() => lookup(API.EMPLOYEES.LOOKUP), []);

  const policy = me?.settings.password;
  const schema = useMemo(() => userFormSchema(t, mode, policy), [t, mode, policy]);
  const form = useForm<UserFormValues>({
    resolver: zodResolver(schema),
    defaultValues: user ? userToFormValues(user) : EMPTY_USER_FORM,
  });
  const applyServerErrors = useServerErrors(form);
  const allBranches = useWatch({ control: form.control, name: 'allBranches' });
  const { isDirty } = form.formState;
  useUnsavedChanges(isDirty);
  useTabTitle(user ? t('tabs.editing', { name: user.fullName }) : null);

  const submit = form.handleSubmit(async (values) => {
    setConflict(false);
    try {
      if (user) {
        await updateUser.mutateAsync(toUpdateUserRequest(values, user.rowVersion));
        toast.success(t('users.toasts.updated', { name: values.fullName.trim() }));
      } else {
        await createUser.mutateAsync(toCreateUserRequest(values));
        toast.success(t('users.toasts.created', { name: values.fullName.trim() }));
      }
      navigate(ROUTES.users.path, { replace: true });
    } catch (error) {
      if (toApiError(error).code === ErrorCode.ConcurrencyConflict) {
        setConflict(true);
        return;
      }
      report(error, applyServerErrors);
    }
  });

  const toggleActive = async (active: boolean) => {
    if (!user) return;
    try {
      await setActive.mutateAsync({ id: user.id, active });
      toast.success(
        t(active ? 'users.toasts.activated' : 'users.toasts.deactivated', { name: user.fullName }),
      );
      setDialog(null);
    } catch (error) {
      setDialog(null);
      report(error);
    }
  };

  const remove = async () => {
    if (!user) return;
    try {
      await deleteUser.mutateAsync(user.id);
      toast.success(t('users.toasts.deleted', { name: user.fullName }));
      navigate(ROUTES.users.path, { replace: true });
    } catch (error) {
      setDialog(null);
      report(error);
    }
  };

  const dropAuthenticator = async () => {
    if (!user) return;
    try {
      await resetAuthenticator.mutateAsync(user.id);
      toast.success(t('users.toasts.authenticatorReset', { name: user.fullName }));
    } catch (error) {
      report(error);
    } finally {
      setDialog(null);
    }
  };

  const saving = createUser.isPending || updateUser.isPending;
  const mayUpdate = can(P.User.Update);
  const mayDelete = can(P.User.Delete);

  // What is rarely done to an account. Nobody does these to their own.
  const menu: ActionMenuItem[] = [];
  if (user && !isSelf) {
    if (mayUpdate && authenticator && user.hasAuthenticator)
      menu.push({
        key: 'authenticator',
        label: t('users.actions.resetAuthenticator'),
        onSelect: () => setDialog('authenticator'),
      });
    if (mayUpdate)
      menu.push({
        key: 'active',
        label: t(`users.actions.${user.isActive ? 'deactivate' : 'activate'}`),
        onSelect: () => setDialog('active'),
      });
    if (mayDelete)
      menu.push({
        key: 'delete',
        label: t('common.delete'),
        danger: true,
        separated: true,
        onSelect: () => setDialog('delete'),
      });
  }

  // The dialogs are SIBLINGS of the form, not children: React bubbles a submit
  // through portals, so a dialog's own form nested here would submit this one too.
  return (
    <>
      <form onSubmit={submit} noValidate className="max-w-4xl space-y-6">
        <PageHeader
          parent={{ to: ROUTES.users.path, label: t('nav.users') }}
          title={t(user ? 'users.edit' : 'users.new')}
          subtitle={
            user ? (
              <EditedName
                name={user.fullName}
                state={
                  <UserStatusBadges
                    isActive={user.isActive}
                    isLockedOut={
                      user.lockoutEndAt !== null &&
                      new Date(user.lockoutEndAt).getTime() > now.getTime()
                    }
                  />
                }
                facts={[
                  user.lastLoginAt
                    ? t('users.lastLogin', { when: format.dateTime(user.lastLoginAt) })
                    : t('users.neverSignedIn'),
                ]}
              />
            ) : undefined
          }
          actions={
            user && (mayUpdate || mayDelete) ? (
              <>
                {menu.length > 0 ? (
                  <ActionMenu label={t('patients.more', { name: user.fullName })} items={menu} />
                ) : null}
                {mayUpdate ? (
                  <Button size="sm" onClick={() => setDialog('reset')}>
                    {t('users.actions.resetPassword')}
                  </Button>
                ) : null}
              </>
            ) : null
          }
        />

        {conflict ? <ConflictNotice onLoad={onReload} /> : null}

        <div>
          <FormSection title={t('users.sections.account')}>
            <FormInput
              control={form.control}
              name="fullName"
              label={t('users.fields.fullName')}
              required
              maxLength={100}
              autoComplete="off"
            />
            <FormInput
              control={form.control}
              name="email"
              label={t('users.fields.email')}
              type="email"
              maxLength={256}
              autoComplete="off"
            />
            <FormInput
              control={form.control}
              name="username"
              label={t('users.fields.username')}
              required={mode === 'create'}
              readOnly={mode === 'edit'}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              hint={
                mode === 'create'
                  ? t('users.fields.usernameHint')
                  : t('users.fields.usernameImmutable')
              }
            />
            {mode === 'create' ? (
              <>
                <div className="space-y-2">
                  <FormInput
                    control={form.control}
                    name="password"
                    label={t('users.fields.password')}
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    hint={passwordRuleText(t, policy)}
                  />
                  <ShowPasswordToggle checked={showPassword} onChange={setShowPassword} />
                </div>
                <FormCheckbox
                  control={form.control}
                  name="mustChangePassword"
                  label={t('users.fields.mustChangePassword')}
                  hint={t('users.fields.mustChangePasswordHint')}
                  wide
                />
              </>
            ) : null}
          </FormSection>

          <FormSection title={t('users.sections.access')} hint={t('users.sections.accessHint')}>
            <FormSelect
              control={form.control}
              name="roleId"
              label={t('users.fields.role')}
              required
              disabled={isSelf}
              hint={isSelf ? t('users.fields.ownRole') : undefined}
              placeholder={t('users.fields.rolePlaceholder')}
              {...roles}
            />
            <FormSelect
              control={form.control}
              name="employeeId"
              label={t('users.fields.employee')}
              clearable
              placeholder={t('users.fields.employeePlaceholder')}
              hint={t('users.fields.employeeHint')}
              {...employees}
            />
            <FormCheckbox
              control={form.control}
              name="allBranches"
              label={t('users.fields.allBranches')}
              hint={allBranches && !isSelf ? t('users.fields.allBranchesHint') : undefined}
              disabled={isSelf}
              wide
            />
            {allBranches ? null : (
              <FormMultiSelect
                control={form.control}
                name="branchIds"
                label={t('users.fields.branches')}
                hint={t('users.fields.branchesHint')}
                required
                disabled={isSelf}
                wide
                sorted
                {...BRANCH_LOOKUP}
              />
            )}
          </FormSection>
        </div>

        <FormActions state={saving ? 'saving' : isDirty ? 'unsaved' : user ? 'saved' : null}>
          <Link to={ROUTES.users.path} className={buttonClass('secondary')}>
            {t('common.cancel')}
          </Link>
          <Button
            type="submit"
            variant="primary"
            busy={saving}
            disabled={Boolean(user) && !isDirty}
          >
            {mode === 'create' ? t('users.actions.create') : t('common.saveChanges')}
          </Button>
        </FormActions>
      </form>

      {dialog === 'reset' && user ? (
        <ResetPasswordDialog
          userId={user.id}
          userName={user.fullName}
          typed={isDirty}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'active' && user ? (
        <ActiveDialog
          of="users"
          name={user.fullName}
          isActive={user.isActive}
          typed={isDirty}
          pending={setActive.isPending}
          onConfirm={() => void toggleActive(!user.isActive)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'authenticator' && user ? (
        <ConfirmDialog
          title={t('users.confirmAuthenticator.title', { name: user.fullName })}
          description={
            <div className="space-y-2">
              <p>{t('users.confirmAuthenticator.body')}</p>
              {isDirty ? <p>{t('people.typedLost')}</p> : null}
            </div>
          }
          confirmLabel={t('users.actions.resetAuthenticator')}
          destructive={false}
          pending={resetAuthenticator.isPending}
          onConfirm={() => void dropAuthenticator()}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'delete' && user ? (
        <ConfirmDialog
          title={t('users.confirmDelete.title', { name: user.fullName })}
          description={t('users.confirmDelete.body')}
          confirmLabel={t('users.confirmDelete.confirm')}
          pending={deleteUser.isPending}
          onConfirm={() => void remove()}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </>
  );
}
