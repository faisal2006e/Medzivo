import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { z } from 'zod';
import { toApiError } from '@/api/client';
import {
  FOLLOW,
  FormActions,
  FormCheckbox,
  FormInput,
  blankToNull,
  createValidators,
  settleForm,
  useServerErrors,
} from '@/components/form';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { platformApi, platformKeys } from '../api';
import { LeaveGuard } from '../components/LeaveGuard';
import type { PlatformSettingsDto } from '../types';

interface SettingsValues {
  currency: string;
  defaultTrialDays: string;
  graceDays: string;
  closedClinicContact: string;
  signUpOpen: boolean;
}

const toValues = (source: PlatformSettingsDto): SettingsValues => ({
  currency: source.currency,
  defaultTrialDays: String(source.defaultTrialDays),
  graceDays: String(source.graceDays),
  closedClinicContact: source.closedClinicContact ?? '',
  signUpOpen: source.signUpOpen,
});

const whole = (value: string, min: number, max: number) =>
  /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;

/** How Medzivo bills its clinics: the currency, the trial, the grace after a missed payment (docs/20 §7). */
export default function SettingsPage() {
  const { t } = useTranslation();
  const settings = useQuery({
    queryKey: platformKeys.settings(),
    queryFn: ({ signal }) => platformApi.settings(signal),
  });
  return (
    <div className="space-y-5">
      <PageHeader title={t('platform.settings.title')} />
      {/* Reading them again may fail: what is typed below stays all the same. */}
      {settings.data ? (
        <SettingsForm settings={settings.data} />
      ) : settings.isError ? (
        <ErrorState
          error={settings.error}
          onRetry={() => void settings.refetch()}
          retrying={settings.isFetching}
        />
      ) : (
        <FormSkeleton rows={3} />
      )}
    </div>
  );
}

function SettingsForm({ settings }: { settings: PlatformSettingsDto }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      currency: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{3}$/, t('platform.settings.currencyInvalid')),
      defaultTrialDays: z
        .string()
        .trim()
        .refine((value) => whole(value, 0, 90), t('validation.wholeBetween', { min: 0, max: 90 })),
      graceDays: z
        .string()
        .trim()
        .refine((value) => whole(value, 0, 60), t('validation.wholeBetween', { min: 0, max: 60 })),
      closedClinicContact: v.optionalText(300),
      signUpOpen: z.boolean(),
    });
  }, [t]);
  const form = useForm<SettingsValues>({
    resolver: zodResolver(schema),
    defaultValues: toValues(settings),
  });
  const applyServerErrors = useServerErrors(form);
  const { dirtyFields, isSubmitting } = form.formState;
  const changed = Object.keys(dirtyFields).length > 0;
  useEffect(() => {
    // What is typed and not saved yet stays.
    form.reset(toValues(settings), FOLLOW);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a fresh copy from the server
  }, [settings]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    const sent = form.getValues();
    try {
      const saved = await platformApi.updateSettings({
        currency: values.currency.trim().toUpperCase(),
        defaultTrialDays: Number(values.defaultTrialDays),
        graceDays: Number(values.graceDays),
        closedClinicContact: blankToNull(values.closedClinicContact),
        signUpOpen: values.signUpOpen,
      });
      settleForm(form, { sent, saved: toValues(saved) });
      queryClient.setQueryData(platformKeys.settings(), saved);
      void queryClient.invalidateQueries({ queryKey: platformKeys.all, refetchType: 'active' });
      toast.success(t('platform.settings.saved'));
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(toApiError(caught).message);
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="max-w-4xl">
      <LeaveGuard when={changed} />
      <FormSection title={t('platform.settings.billing')} hint={t('platform.settings.billingHint')}>
        <FormInput
          control={form.control}
          name="currency"
          label={t('platform.settings.currency')}
          required
          wide
          className="max-w-28"
          maxLength={3}
          autoCapitalize="characters"
          hint={t('platform.settings.currencyHint')}
        />
        <FormInput
          control={form.control}
          name="defaultTrialDays"
          label={t('platform.settings.trialDays')}
          required
          className="max-w-28"
          inputMode="numeric"
        />
        <FormInput
          control={form.control}
          name="graceDays"
          label={t('platform.settings.graceDays')}
          required
          className="max-w-28"
          inputMode="numeric"
          hint={t('platform.settings.graceHint')}
        />
      </FormSection>
      <FormSection title={t('platform.settings.closed')} hint={t('platform.settings.closedHint')}>
        <FormInput
          control={form.control}
          name="closedClinicContact"
          label={t('platform.settings.contact')}
          hint={t('platform.settings.contactHint')}
          wide
          className="max-w-md"
        />
      </FormSection>
      <FormSection
        title={t('platform.settings.signUpTitle')}
        hint={t('platform.settings.signUpHint')}
      >
        <FormCheckbox
          control={form.control}
          name="signUpOpen"
          label={t('platform.settings.signUpOpen')}
          hint={
            <>
              {t('platform.settings.signUpMailbox')}{' '}
              <Link to="/email" className="text-pen-700 hover:underline">
                {t('platform.settings.openEmail')}
              </Link>
            </>
          }
          wide
        />
      </FormSection>

      {failure ? <Notice tone="strike" live="alert" title={failure} className="mb-4" /> : null}
      <FormActions state={isSubmitting ? 'saving' : changed ? 'unsaved' : null}>
        <Button type="submit" variant="primary" disabled={!changed} busy={isSubmitting}>
          {t('common.saveChanges')}
        </Button>
      </FormActions>
    </form>
  );
}
