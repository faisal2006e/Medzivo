import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { apiPost, apiPut, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import {
  ConflictNotice,
  FormActions,
  FormCheckbox,
  FormDate,
  FormInput,
  FormSelect,
  FormTextarea,
  useServerErrors,
} from '@/components/form';
import { Button, buttonClass } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormSection } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { BRANCH_LOOKUP } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { BLOOD_GROUPS, choices, GENDERS } from '@/features/clinical/options';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES, routePath } from '@/routes/access';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import type { PatientDto } from '@/types/api';
import { ErrorCode } from '@/types/envelope';
import { useFormat } from '@/utils/format';
import { usePatient } from '../api';
import {
  EMPTY_PATIENT,
  patientSchema,
  patientToValues,
  toSavePatient,
  type PatientFormValues,
} from '../schema';

/** Somebody already registered who may be the same person, from the server's 409. */
interface Match {
  id: number;
  code: string;
  fullName: string;
  dateOfBirth: string | null;
  phone: string | null;
}

/** `/patients/new` (Patient.Create) and `/patients/:id/edit` (Patient.Update). */
export default function PatientFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const patientId = id === undefined ? null : Number(id);
  const valid = patientId === null || (Number.isInteger(patientId) && patientId > 0);
  const query = usePatient(valid ? patientId : null);
  const report = useErrorReporter();
  /** Counts the times somebody chose to let go of what they typed and read the record again. */
  const [round, setRound] = useState(0);

  if (!valid) return <NotFoundPage />;
  if (patientId !== null && query.isPending) return <FormSkeleton rows={6} />;
  // Only while there is nothing to show: a later reading that fails must not take a half-filled form away.
  if (patientId !== null && !query.data)
    return (
      <>
        <PageHeader parent={{ to: ROUTES.patients.path, label: t('nav.patients') }} title={t('patients.edit')} />
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </>
    );
  const patient = query.data ?? null;
  return (
    <PatientEditor
      key={`${patient?.id ?? 'new'}:${round}`}
      patient={patient}
      onLoadLatest={() =>
        void query.refetch().then((again) => {
          if (again.isSuccess) setRound((count) => count + 1);
          else report(again.error);
        })
      }
    />
  );
}

function PatientEditor({
  patient: latest,
  onLoadLatest,
}: {
  patient: PatientDto | null;
  onLoadLatest: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const { user } = useAuth();
  const invalidate = useInvalidateClinical();
  const today = format.today();
  const [conflict, setConflict] = useState(false);
  const [matches, setMatches] = useState<Match[]>([]);
  /** The version the form was filled from: the one that is saved against. */
  const [patient, setPatient] = useState(latest);

  const home = user?.branches.find((branch) => branch.isDefault);
  const schema = useMemo(() => patientSchema(t, today), [t, today]);
  const form = useForm<PatientFormValues>({
    resolver: zodResolver(schema),
    defaultValues: patient
      ? patientToValues(patient)
      : { ...EMPTY_PATIENT, branchId: home ? String(home.id) : '' },
  });
  const applyServerErrors = useServerErrors(form);
  const { isDirty, isSubmitting: busy } = form.formState;
  const { reset } = form;
  // The record was read again meanwhile (a new photo, a change on another tab). An untouched form
  // follows it; one that somebody is typing in keeps every word, and saving says what happened.
  if (latest && !isDirty && latest.rowVersion !== patient?.rowVersion) setPatient(latest);
  useEffect(() => {
    if (patient) reset(patientToValues(patient));
  }, [patient, reset]);
  useUnsavedChanges(isDirty);
  useTabTitle(patient ? t('tabs.editing', { name: patient.fullName }) : null);

  const save = async (values: PatientFormValues, confirmedNew: boolean) => {
    setConflict(false);
    try {
      const body = toSavePatient(values, patient?.rowVersion ?? null, confirmedNew);
      const saved = patient
        ? await apiPut<PatientDto>(API.PATIENTS.DETAIL(patient.id), body)
        : await apiPost<PatientDto>(API.PATIENTS.LIST, body);
      toast.success(
        t(patient ? 'patients.saved' : 'patients.registered', {
          name: saved.fullName,
          code: saved.code,
        }),
      );
      void invalidate();
      navigate(routePath('patientView', { id: saved.id }), { replace: true });
    } catch (error) {
      const problem = toApiError(error);
      setMatches([]);
      if (problem.code === ErrorCode.ConcurrencyConflict) setConflict(true);
      else if (Array.isArray(problem.meta?.matches)) setMatches(problem.meta.matches as Match[]);
      else report(error, applyServerErrors);
    }
  };

  const submit = form.handleSubmit((values) => save(values, false));
  const { control } = form;

  return (
    <>
      <form onSubmit={submit} noValidate className="max-w-4xl space-y-6">
        <PageHeader
          parent={
            patient
              ? { to: routePath('patientView', { id: patient.id }), label: patient.fullName }
              : { to: ROUTES.patients.path, label: t('nav.patients') }
          }
          title={t(patient ? 'patients.edit' : 'patients.new')}
          subtitle={patient ? `${patient.fullName}, ${patient.code}` : t('patients.newSubtitle')}
        />

        {conflict ? <ConflictNotice onLoad={onLoadLatest} /> : null}

        <div>
          <FormSection title={t('patients.sections.person')}>
            <FormInput control={control} name="fullName" label={t('fields.fullName')} required maxLength={150} autoComplete="off" />
            <FormSelect
              control={control}
              name="gender"
              label={t('fields.gender')}
              required
              options={choices('patients.genders', GENDERS)}
              searchable={false}
            />
            <FormDate control={control} name="dateOfBirth" label={t('fields.dateOfBirth')} max={today} />
            <FormSelect
              control={control}
              name="bloodGroup"
              label={t('fields.bloodGroup')}
              clearable
              options={BLOOD_GROUPS.map((group) => ({ value: group, label: group }))}
            />
            <FormInput control={control} name="nationalId" label={t('fields.nationalId')} maxLength={50} autoComplete="off" />
            <FormSelect
              control={control}
              name="branchId"
              label={t('patients.homeBranch')}
              hint={t('patients.homeBranchHint')}
              clearable
              {...BRANCH_LOOKUP}
            />
          </FormSection>

          <FormSection title={t('patients.sections.contact')} hint={t('patients.sections.contactHint')}>
            {/* What the patient agreed to stands under the number or address it is about. */}
            <div className="space-y-2.5">
              <FormInput control={control} name="phone" label={t('fields.phone')} type="tel" maxLength={30} autoComplete="off" />
              <FormCheckbox control={control} name="allowSms" label={t('patients.allowSms')} />
            </div>
            <div className="space-y-2.5">
              <FormInput control={control} name="email" label={t('fields.email')} type="email" maxLength={256} autoComplete="off" />
              <FormCheckbox control={control} name="allowEmail" label={t('patients.allowEmail')} />
            </div>
            <FormTextarea control={control} name="address" label={t('fields.address')} rows={2} maxLength={500} wide />
            <FormInput control={control} name="city" label={t('fields.city')} maxLength={100} autoComplete="off" />
          </FormSection>

          <FormSection title={t('patients.sections.emergency')}>
            <FormInput control={control} name="emergencyContactName" label={t('fields.name')} maxLength={150} autoComplete="off" />
            <FormInput control={control} name="emergencyContactRelation" label={t('fields.relation')} maxLength={50} autoComplete="off" />
            <FormInput control={control} name="emergencyContactPhone" label={t('fields.phone')} type="tel" maxLength={30} autoComplete="off" />
          </FormSection>

          <FormSection title={t('patients.sections.notes')} hint={t('patients.sections.notesHint')} cols={1}>
            <FormTextarea control={control} name="notes" label={t('fields.notes')} rows={3} maxLength={2000} />
          </FormSection>
        </div>

        <FormActions state={busy ? 'saving' : isDirty ? 'unsaved' : patient ? 'saved' : null}>
          <Link
            to={patient ? routePath('patientView', { id: patient.id }) : ROUTES.patients.path}
            className={buttonClass('secondary')}
          >
            {t('common.cancel')}
          </Link>
          <Button type="submit" variant="primary" busy={busy} disabled={Boolean(patient) && !isDirty}>
            {patient ? t('common.saveChanges') : t('patients.register')}
          </Button>
        </FormActions>
      </form>

      {matches.length > 0 ? (
        <Dialog
          title={t('patients.duplicateTitle')}
          description={t('patients.duplicateBody')}
          // Not while it is being registered: closing would look like it was stopped.
          onClose={busy ? () => undefined : () => setMatches([])}
          footer={
            <>
              <Button disabled={busy} onClick={() => setMatches([])}>
                {t('common.cancel')}
              </Button>
              {/* Not the blue one: a second record for one person splits their history. */}
              <Button busy={busy} onClick={form.handleSubmit((values) => save(values, true))}>
                {t('patients.duplicateConfirm')}
              </Button>
            </>
          }
        >
          <ul className="divide-y divide-rule-subtle">
            {matches.map((match) => (
              <li key={match.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {match.fullName}
                    <span className="ms-2 text-sm font-normal text-graphite-500">{match.code}</span>
                  </p>
                  <p className="text-sm text-graphite-600">
                    {[
                      match.dateOfBirth ? t('patients.born', { date: format.date(match.dateOfBirth) }) : t('patients.noBirthDate'),
                      match.phone ?? t('patients.noPhone'),
                    ].join(' · ')}
                  </p>
                </div>
                <Link
                  className={buttonClass('secondary', 'sm')}
                  to={routePath('patientView', { id: match.id })}
                  aria-label={`${t('patients.duplicateOpen')}: ${match.fullName}, ${match.code}`}
                  onClick={() => setMatches([])}
                >
                  {t('patients.duplicateOpen')}
                </Link>
              </li>
            ))}
          </ul>
        </Dialog>
      ) : null}
    </>
  );
}
