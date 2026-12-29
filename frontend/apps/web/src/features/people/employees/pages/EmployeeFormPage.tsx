import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { lookup } from '@/api/lookup';
import {
  FormActions,
  FormDate,
  FormInput,
  FormSelect,
  FormTextarea,
  useServerErrors,
} from '@/components/form';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Badge } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormSection } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/components/ui/toast';
import { Can } from '@/features/auth/Can';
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
  useCreateEmployee,
  useDeleteEmployee,
  useEmployee,
  useSetEmployeeActive,
  useUpdateEmployee,
} from '../api';
import {
  EMPTY_EMPLOYEE_FORM,
  employeeFormSchema,
  employeeToFormValues,
  toSaveEmployeeRequest,
  type EmployeeFormValues,
} from '../schemas';
import type { EmployeeDto } from '../types';

/** `/people/employees/new` and `/people/employees/:id/edit` (Employee.Manage). */
export default function EmployeeFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const employeeId = id === undefined ? null : Number(id);
  const valid = employeeId === null || (Number.isInteger(employeeId) && employeeId > 0);
  const query = useEmployee(valid ? employeeId : null);

  if (!valid) return <NotFoundPage />;
  // Only what was never read: a later read that fails must not take the work off the screen.
  if (employeeId !== null && query.data === undefined)
    return (
      <RecordPending
        parent={{ to: ROUTES.employees.path, label: t('nav.employees') }}
        title={t('employees.edit')}
        query={query}
      />
    );

  const employee = query.data ?? null;
  return (
    <EmployeeEditor
      key={employee ? `${employee.id}:${employee.updatedAt ?? ''}` : 'new'}
      employee={employee}
    />
  );
}

function EmployeeEditor({ employee }: { employee: EmployeeDto | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const [dialog, setDialog] = useState<'delete' | 'active' | null>(null);

  const createEmployee = useCreateEmployee();
  const updateEmployee = useUpdateEmployee(employee?.id ?? 0);
  const setActive = useSetEmployeeActive();
  const deleteEmployee = useDeleteEmployee();
  const branches = useMemo(() => lookup(API.BRANCHES.LOOKUP), []);

  const schema = useMemo(() => employeeFormSchema(t), [t]);
  const form = useForm<EmployeeFormValues>({
    resolver: zodResolver(schema),
    defaultValues: employee ? employeeToFormValues(employee) : EMPTY_EMPLOYEE_FORM,
  });
  const applyServerErrors = useServerErrors(form);
  const { isDirty } = form.formState;
  useUnsavedChanges(isDirty);
  useTabTitle(employee ? t('tabs.editing', { name: employee.fullName }) : null);

  const submit = form.handleSubmit(async (values) => {
    try {
      const body = toSaveEmployeeRequest(values);
      if (employee) {
        await updateEmployee.mutateAsync(body);
        toast.success(t('employees.toasts.updated', { name: body.fullName }));
      } else {
        const created = await createEmployee.mutateAsync(body);
        toast.success(
          t('employees.toasts.created', { name: created.fullName, code: created.code }),
        );
      }
      navigate(ROUTES.employees.path, { replace: true });
    } catch (error) {
      report(error, applyServerErrors);
    }
  });

  const toggleActive = async (active: boolean) => {
    if (!employee) return;
    try {
      await setActive.mutateAsync({ id: employee.id, active });
      toast.success(
        t(active ? 'employees.toasts.activated' : 'employees.toasts.deactivated', {
          name: employee.fullName,
        }),
      );
    } catch (error) {
      report(error);
    } finally {
      setDialog(null);
    }
  };

  const remove = async () => {
    if (!employee) return;
    try {
      await deleteEmployee.mutateAsync(employee.id);
      toast.success(t('employees.toasts.deleted', { name: employee.fullName }));
      navigate(ROUTES.employees.path, { replace: true });
    } catch (error) {
      setDialog(null);
      if (toApiError(error).code === ErrorCode.InUse && employee.username) {
        toast.error(
          t('employees.inUse', { name: employee.fullName, username: employee.username }),
        );
      } else report(error);
    }
  };

  const saving = createEmployee.isPending || updateEmployee.isPending;

  return (
    <>
      <form onSubmit={submit} noValidate className="max-w-4xl space-y-6">
        <PageHeader
          parent={{ to: ROUTES.employees.path, label: t('nav.employees') }}
          title={t(employee ? 'employees.edit' : 'employees.new')}
          subtitle={
            employee ? (
              <EditedName
                name={employee.fullName}
                state={employee.isActive ? null : <Badge>{t('common.inactive')}</Badge>}
                facts={[
                  employee.code,
                  employee.hireDate &&
                    t('employees.hiredOn', { date: format.date(employee.hireDate) }),
                  employee.username && t('employees.linkedUser', { username: employee.username }),
                ]}
              />
            ) : (
              t('employees.newSubtitle')
            )
          }
          actions={
            employee ? (
              <Can permission={P.Employee.Manage}>
                <ActionMenu
                  label={t('patients.more', { name: employee.fullName })}
                  items={[
                    {
                      key: 'active',
                      label: t(`employees.actions.${employee.isActive ? 'deactivate' : 'activate'}`),
                      onSelect: () => setDialog('active'),
                    },
                    {
                      key: 'delete',
                      label: t('common.delete'),
                      danger: true,
                      separated: true,
                      onSelect: () => setDialog('delete'),
                    },
                  ]}
                />
              </Can>
            ) : null
          }
        />

        <div>
          <FormSection title={t('employees.sections.identity')}>
            <FormInput
              control={form.control}
              name="fullName"
              label={t('employees.fields.fullName')}
              required
              maxLength={100}
              autoComplete="off"
            />
            <FormInput
              control={form.control}
              name="designation"
              label={t('employees.fields.designation')}
              maxLength={100}
              autoComplete="off"
            />
            <FormSelect
              control={form.control}
              name="branchId"
              label={t('employees.fields.branch')}
              clearable
              placeholder={t('employees.fields.branchPlaceholder')}
              {...branches}
            />
            <FormDate
              control={form.control}
              name="hireDate"
              label={t('employees.fields.hireDate')}
              className="sm:max-w-44"
            />
            <FormInput
              control={form.control}
              name="code"
              label={t('employees.fields.code')}
              maxLength={20}
              autoComplete="off"
              className="sm:max-w-44"
              hint={employee ? undefined : t('employees.fields.codeHint')}
            />
          </FormSection>

          <FormSection title={t('employees.sections.contact')}>
            <FormInput
              control={form.control}
              name="phone"
              label={t('employees.fields.phone')}
              type="tel"
              maxLength={30}
              autoComplete="off"
            />
            <FormInput
              control={form.control}
              name="email"
              label={t('employees.fields.email')}
              type="email"
              maxLength={256}
              autoComplete="off"
            />
            <FormTextarea
              control={form.control}
              name="address"
              label={t('employees.fields.address')}
              maxLength={500}
              rows={2}
              wide
            />
          </FormSection>
        </div>

        <FormActions state={saving ? 'saving' : isDirty ? 'unsaved' : employee ? 'saved' : null}>
          <Link to={ROUTES.employees.path} className={buttonClass('secondary')}>
            {t('common.cancel')}
          </Link>
          <Button type="submit" variant="primary" busy={saving} disabled={Boolean(employee) && !isDirty}>
            {employee ? t('common.saveChanges') : t('employees.actions.create')}
          </Button>
        </FormActions>
      </form>

      {dialog === 'active' && employee ? (
        <ActiveDialog
          of="employees"
          name={employee.fullName}
          isActive={employee.isActive}
          username={employee.username}
          typed={isDirty}
          pending={setActive.isPending}
          onConfirm={() => void toggleActive(!employee.isActive)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'delete' && employee ? (
        <ConfirmDialog
          title={t('employees.confirmDelete.title', { name: employee.fullName })}
          description={
            employee.username
              ? t('employees.confirmDelete.bodyLinked', { username: employee.username })
              : t('employees.confirmDelete.body')
          }
          confirmLabel={t('employees.confirmDelete.confirm')}
          pending={deleteEmployee.isPending}
          onConfirm={() => void remove()}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </>
  );
}
