import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { z } from 'zod';
import { errorMessage, toApiError } from '@/api/client';
import { useHost } from '@/app/host';
import {
  FormActions,
  FormInput,
  FormSelect,
  FormTextarea,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { AddressInput } from '@/components/ui/AddressInput';
import { Button, buttonClass } from '@/components/ui/Button';
import { Field, FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { LeaveGuard } from '../components/LeaveGuard';
import { SignInDetails, limitsLine } from '../components/PlatformBits';
import type { NewClinicResult, PlanDto } from '../types';

/** "Greenfield Stores Ltd." → `greenfield-stores-ltd`: a first guess at the address. */
export function suggestCode(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '');
}

const CLINIC_CODE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

interface NewClinicValues {
  name: string;
  code: string;
  planId: string;
  trialDays: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  notes: string;
}

/**
 * A new clinic (docs/20 §6): its own database, its Super Admin with a one-time password, a trial on
 * the chosen plan. The password is shown once, here, for the owner.
 */
export default function NewClinicPage() {
  const [created, setCreated] = useState<NewClinicResult | null>(null);
  return created ? <Created result={created} /> : <NewClinicForm onCreated={setCreated} />;
}

function NewClinicForm({ onCreated }: { onCreated: (result: NewClinicResult) => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const host = useHost();
  const queryClient = useQueryClient();
  const plans = useQuery({
    queryKey: platformKeys.plans(),
    queryFn: ({ signal }) => platformApi.plans(signal),
  });
  const settings = useQuery({
    queryKey: platformKeys.settings(),
    queryFn: ({ signal }) => platformApi.settings(signal),
  });
  const [failure, setFailure] = useState<string | null>(null);

  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      name: v.requiredText(100),
      code: z
        .string()
        .trim()
        .toLowerCase()
        .min(1, t('validation.required'))
        .regex(CLINIC_CODE, t('platform.newClinic.codeInvalid')),
      planId: v.requiredSelect(),
      trialDays: z
        .string()
        .trim()
        .refine(
          (value) => /^\d+$/.test(value) && Number(value) <= 90,
          t('validation.wholeBetween', { min: 0, max: 90 }),
        ),
      contactName: v.optionalText(256),
      contactEmail: v.optionalEmail(256),
      contactPhone: v.optionalText(50),
      notes: v.optionalText(2000),
    });
  }, [t]);

  const form = useForm<NewClinicValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      code: '',
      planId: '',
      trialDays: '',
      contactName: '',
      contactEmail: '',
      contactPhone: '',
      notes: '',
    },
  });
  const applyServerErrors = useServerErrors(form);
  // The plan, the trial and the suggested address are put in by the page: only typing counts.
  const typed = Object.keys(form.formState.dirtyFields).length > 0;

  // The page exists to be typed into: the name takes the focus.
  useEffect(() => {
    form.setFocus('name');
  }, [form]);

  // The settings' trial length, and the first plan offered, once they arrive.
  useEffect(() => {
    if (settings.data && form.getValues('trialDays') === '') {
      form.setValue('trialDays', String(settings.data.defaultTrialDays));
    }
  }, [settings.data, form]);
  const offered = useMemo(() => (plans.data ?? []).filter((plan) => plan.isActive), [plans.data]);
  useEffect(() => {
    if (offered.length > 0 && form.getValues('planId') === '')
      form.setValue('planId', String(offered[0]!.id));
  }, [offered, form]);

  // The address follows the name until someone types one of their own.
  const [codeTouched, setCodeTouched] = useState(false);
  const name = useWatch({ control: form.control, name: 'name' });
  useEffect(() => {
    if (!codeTouched) form.setValue('code', suggestCode(name ?? ''));
  }, [name, codeTouched, form]);

  const code = useWatch({ control: form.control, name: 'code' }) ?? '';
  const settledCode = useDebouncedValue(code.trim().toLowerCase(), 350);
  const check = useQuery({
    queryKey: ['platform', 'check-code', settledCode],
    queryFn: ({ signal }) => platformApi.checkCode(settledCode, signal),
    enabled: CLINIC_CODE.test(settledCode),
    staleTime: 10_000,
  });

  const create = useMutation({
    mutationFn: (values: NewClinicValues) =>
      platformApi.createClinic({
        name: values.name.trim(),
        code: values.code.trim().toLowerCase(),
        planId: Number(values.planId),
        trialDays: Number(values.trialDays),
        contactName: blankToNull(values.contactName),
        contactEmail: blankToNull(values.contactEmail),
        contactPhone: blankToNull(values.contactPhone),
        notes: blankToNull(values.notes),
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: platformKeys.all });
      onCreated(result);
    },
    onError: (error) => {
      if (applyServerErrors(error)) return;
      setFailure(toApiError(error).message);
    },
  });

  const onSubmit = form.handleSubmit((values) => {
    setFailure(null);
    create.mutate(values);
  });

  const planId = useWatch({ control: form.control, name: 'planId' });
  const selectedPlan = offered.find((plan) => String(plan.id) === planId);
  const planLine = (plan: PlanDto) =>
    t('platform.newClinic.planHint', {
      price: format.money(plan.monthlyPrice),
      limits: limitsLine(t, {
        branches: plan.maxBranches,
        doctors: plan.maxDoctors,
        users: plan.maxUsers,
      }),
    });
  const baseDomain = host.baseDomain ?? window.location.hostname;
  const codeHint =
    check.data && settledCode === code.trim().toLowerCase() ? (
      check.data.available ? (
        <span className="text-mark-700">{t('platform.newClinic.available')}</span>
      ) : (
        <span className="text-strike-700">{check.data.reason}</span>
      )
    ) : (
      t('platform.newClinic.codeHint')
    );

  return (
    <div className="max-w-4xl space-y-5">
      <LeaveGuard
        when={typed || create.isPending}
        question={
          create.isPending
            ? { title: t('platform.leave.creatingTitle'), body: t('platform.leave.creatingBody') }
            : undefined
        }
      />
      <PageHeader
        parent={{ to: '/clinics', label: t('platform.clinics.title') }}
        title={t('platform.newClinic.title')}
      />
      <form onSubmit={onSubmit} noValidate>
        <FormSection title={t('platform.clinic.clinicAndPlan')}>
          <FormInput
            control={form.control}
            name="name"
            label={t('platform.newClinic.name')}
            required
            wide
          />
          <Controller
            control={form.control}
            name="code"
            render={({ field, fieldState }) => (
              <Field
                label={t('platform.newClinic.code')}
                required
                wide
                hint={codeHint}
                errors={fieldState.error?.message ? [fieldState.error.message] : undefined}
              >
                <AddressInput
                  ref={field.ref}
                  name={field.name}
                  domain={baseDomain}
                  value={field.value}
                  onBlur={field.onBlur}
                  // Only a person's edit comes this way; the suggestion is set without it.
                  onChange={(value) => {
                    setCodeTouched(true);
                    field.onChange(value);
                  }}
                />
              </Field>
            )}
          />
        </FormSection>
        <FormSection title={t('platform.clinic.subscription')}>
          <FormSelect
            control={form.control}
            name="planId"
            label={t('platform.newClinic.plan')}
            required
            wide
            loading={plans.isLoading}
            {...(selectedPlan ? { hint: planLine(selectedPlan) } : {})}
            options={offered.map((plan) => ({
              value: String(plan.id),
              label: plan.name,
              hint: planLine(plan),
            }))}
          />
          {plans.isError && !plans.data ? (
            <Notice
              tone="strike"
              live="alert"
              title={t('platform.newClinic.plansFailed')}
              className="col-span-full"
              actions={
                <Button size="sm" busy={plans.isFetching} onClick={() => void plans.refetch()}>
                  {t('common.retry')}
                </Button>
              }
            >
              {errorMessage(plans.error)}
            </Notice>
          ) : null}
          <div className="w-28">
            <FormInput
              control={form.control}
              name="trialDays"
              label={t('platform.newClinic.trialDays')}
              required
              inputMode="numeric"
            />
          </div>
        </FormSection>
        <FormSection title={t('platform.clinic.contact')}>
          <FormInput
            control={form.control}
            name="contactName"
            label={t('platform.newClinic.contactName')}
            wide
          />
          <FormInput
            control={form.control}
            name="contactEmail"
            label={t('platform.newClinic.contactEmail')}
            type="email"
            autoCapitalize="none"
          />
          <FormInput
            control={form.control}
            name="contactPhone"
            label={t('platform.newClinic.contactPhone')}
          />
          <FormTextarea
            control={form.control}
            name="notes"
            label={t('platform.newClinic.notes')}
            wide
          />
        </FormSection>

        {failure ? (
          <Notice tone="strike" live="alert" title={failure} className="mb-5" />
        ) : create.isPending ? (
          <Notice live="status" title={t('platform.newClinic.creating')} className="mb-5" />
        ) : null}
        <FormActions state={create.isPending ? 'saving' : typed ? 'unsaved' : null}>
          <Link to="/clinics" className={buttonClass('secondary')}>
            {t('common.cancel')}
          </Link>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('platform.newClinic.create')}
          </Button>
        </FormActions>
      </form>
    </div>
  );
}

function Created({ result }: { result: NewClinicResult }) {
  const { t } = useTranslation();
  // The form was scrolled to its button: the answer is read from the top.
  useEffect(() => {
    document.getElementById('main')?.scrollTo?.({ top: 0 });
  }, []);
  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        parent={{ to: '/clinics', label: t('platform.clinics.title') }}
        title={t('platform.newClinic.doneTitle', { name: result.clinic.name })}
      />
      <Notice tone="flag" live="status" title={t('platform.newClinic.doneBody')} />
      <SignInDetails
        items={[
          {
            label: t('platform.newClinic.doneAddress'),
            value: result.address,
            href: result.address,
          },
          { label: t('platform.newClinic.doneUsername'), value: result.adminUsername },
          {
            label: t('platform.newClinic.donePassword'),
            value: result.oneTimePassword,
            secret: true,
          },
        ]}
      />
      <div className="flex flex-wrap gap-2 border-t border-rule pt-5">
        <a
          href={result.address}
          target="_blank"
          rel="noreferrer"
          className={buttonClass('secondary')}
        >
          {t('platform.newClinic.open')}
        </a>
        <Link to={`/clinics/${result.clinic.id}`} className={buttonClass('secondary')}>
          {t('platform.newClinic.viewClinic')}
        </Link>
      </div>
    </div>
  );
}
