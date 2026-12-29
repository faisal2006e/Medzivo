import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { apiGet, apiPost, apiPut, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import {
  ConflictNotice,
  FormActions,
  FormInput,
  FormSelect,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { Badge, StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useUnsavedChanges } from '@/tabs/hooks';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { FOLLOW, settleForm, START_OVER } from '@/components/form/settleForm';

interface ClinicMailboxDto {
  host: string | null;
  port: number;
  security: 'startTls' | 'tls' | 'none';
  username: string | null;
  hasPassword: boolean;
  fromName: string | null;
  fromAddress: string | null;
  isEnabled: boolean;
  isComplete: boolean;
  checkedAt: string | null;
  checkPassed: boolean | null;
  checkMessage: string | null;
}

interface EmailResult {
  sent: boolean;
  message: string;
}

interface MailboxValues {
  host: string;
  port: string;
  security: ClinicMailboxDto['security'];
  username: string;
  password: string;
  fromName: string;
  fromAddress: string;
}

const toValues = (mailbox: ClinicMailboxDto | undefined): MailboxValues => ({
  host: mailbox?.host ?? '',
  port: String(mailbox?.port ?? 587),
  security: mailbox?.security ?? 'startTls',
  username: mailbox?.username ?? '',
  password: '',
  fromName: mailbox?.fromName ?? '',
  fromAddress: mailbox?.fromAddress ?? '',
});

/** A change to any of these is a mailbox nothing was tested on: the server switches sending off. */
const TESTED = ['host', 'port', 'security', 'username', 'password', 'fromAddress'] as const;

/**
 * `/settings/mailbox`: the address this clinic's own post goes out from (docs/32 §6).
 *
 * The same shape as Medzivo's own mailbox in the portal, and for the same reasons: the password is
 * kept encrypted and never shown again, a test has to actually arrive before the switch will go on,
 * and a test that fails switches it off rather than leaving a mailbox that swallows post. So does
 * saving another server, account or sender address: the page says so before it is saved.
 */
export default function MailboxSettingsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const format = useFormat();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const mayChange = can(P.Settings.Update);
  const report = useErrorReporter();
  const [conflict, setConflict] = useState(false);
  const [switchingOff, setSwitchingOff] = useState(false);

  const mailbox = useQuery({
    queryKey: queryKeys.mailbox.one(),
    queryFn: ({ signal }) => apiGet<ClinicMailboxDto>(API.MAILBOX.ONE, undefined, signal),
  });

  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      host: v.requiredText(200),
      port: z
        .string()
        .trim()
        .refine(
          (value) =>
            Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 65535,
          t('settings.mailbox.portInvalid'),
        ),
      security: z.enum(['startTls', 'tls', 'none']),
      username: v.optionalText(256),
      password: v.optionalText(200),
      fromName: v.optionalText(100),
      fromAddress: v.requiredText(256),
    });
  }, [t]);

  // Sending a test reads the mailbox again; whatever is being typed meanwhile stays.
  const form = useForm<MailboxValues>({
    resolver: zodResolver(schema),
    values: toValues(mailbox.data),
    resetOptions: FOLLOW,
  });
  const applyServerErrors = useServerErrors(form);
  const { isDirty, dirtyFields } = form.formState;
  useUnsavedChanges(isDirty);

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.mailbox.all });

  const save = useMutation({
    mutationFn: ({ values }: { values: MailboxValues; sent: MailboxValues; wasOn: boolean }) =>
      apiPut<ClinicMailboxDto>(API.MAILBOX.ONE, {
        host: values.host,
        port: Number(values.port),
        security: values.security,
        username: blankToNull(values.username),
        // An empty box leaves the password that is there; it is never sent back to be re-typed.
        password: values.password === '' ? null : values.password,
        fromName: blankToNull(values.fromName),
        fromAddress: values.fromAddress,
      }),
    onSuccess: async (saved, { sent, wasOn }) => {
      settleForm(form, { sent, saved: toValues(saved) });
      await refresh();
      toast.success(
        wasOn && !saved.isEnabled ? t('settings.mailbox.savedOff') : t('settings.mailbox.saved'),
      );
    },
    onError: (error) => {
      if (toApiError(error).code === ErrorCode.ConcurrencyConflict) setConflict(true);
      else report(error, applyServerErrors);
    },
  });

  const loadLatest = async () => {
    try {
      const latest = await mailbox.refetch({ throwOnError: true });
      form.reset(toValues(latest.data), START_OVER);
      setConflict(false);
    } catch (error) {
      report(error);
    }
  };

  const testSchema = useMemo(
    () =>
      z.object({
        to: createValidators(t)
          .requiredText(256)
          .refine((value) => z.email().safeParse(value).success, t('validation.email')),
      }),
    [t],
  );
  const testForm = useForm<{ to: string }>({
    resolver: zodResolver(testSchema),
    defaultValues: { to: '' },
  });
  const applyTestErrors = useServerErrors(testForm);
  const test = useMutation({
    mutationFn: ({ to }: { to: string; wasOn: boolean }) =>
      apiPost<EmailResult>(API.MAILBOX.TEST, { to }),
    onSuccess: async (result, { wasOn }) => {
      await refresh();
      if (result.sent) toast.success(t('settings.mailbox.testSent'));
      // The server switches a mailbox off when its test fails: reports stop, so it is said.
      else if (wasOn) toast.error(t('settings.mailbox.testStopped', { reason: result.message }));
      else toast.error(result.message);
    },
    onError: (error) => report(error, applyTestErrors),
  });

  const switchIt = useMutation({
    mutationFn: (on: boolean) =>
      apiPost<ClinicMailboxDto>(on ? API.MAILBOX.ENABLE : API.MAILBOX.DISABLE),
    onSuccess: async (_, on) => {
      await refresh();
      setSwitchingOff(false);
      toast.success(on ? t('settings.mailbox.switchedOn') : t('settings.mailbox.switchedOff'));
    },
    onError: (error) => report(error),
  });

  if (mailbox.data === undefined) {
    return (
      <div className="space-y-6" aria-busy={mailbox.isLoading}>
        <PageHeader title={t('settings.mailbox.title')} />
        {mailbox.isError ? (
          <ErrorState
            error={mailbox.error}
            title={t('settings.form.loadFailed')}
            onRetry={() => void mailbox.refetch()}
            retrying={mailbox.isFetching}
          />
        ) : (
          <FormSkeleton />
        )}
      </div>
    );
  }

  const settings = mailbox.data;
  const mayEnable = settings.checkPassed === true;
  const stopsSending = settings.isEnabled && TESTED.some((name) => dirtyFields[name]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            {t('settings.mailbox.title')}{' '}
            <Badge tone={settings.isEnabled ? 'mark' : 'neutral'}>
              {settings.isEnabled ? t('settings.mailbox.on') : t('settings.mailbox.off')}
            </Badge>
          </span>
        }
        subtitle={
          settings.isEnabled
            ? t('settings.mailbox.onBody', { address: settings.fromAddress })
            : t('settings.mailbox.offBody')
        }
      />

      <div className="max-w-4xl">
        {!mayChange ? (
          <Notice tone="neutral" className="mb-6">
            {t('settings.form.readOnly')}
          </Notice>
        ) : null}

        {conflict ? (
          <div className="mb-6">
            <ConflictNotice onLoad={() => void loadLatest()} />
          </div>
        ) : null}

        <form
          noValidate
          onSubmit={form.handleSubmit((values) => {
            setConflict(false);
            save.mutate({ values, sent: { ...form.getValues() }, wasOn: settings.isEnabled });
          })}
        >
          <fieldset disabled={!mayChange} className="min-w-0">
            <FormSection
              title={t('settings.mailbox.server')}
              hint={t('settings.mailbox.serverHint')}
            >
              <FormInput
                control={form.control}
                name="host"
                label={t('settings.mailbox.host')}
                required
                wide
                spellCheck={false}
              />
              <FormSelect
                control={form.control}
                name="security"
                label={t('settings.mailbox.security')}
                disabled={!mayChange}
                options={[
                  { value: 'startTls', label: t('settings.mailbox.startTls') },
                  { value: 'tls', label: t('settings.mailbox.tls') },
                  { value: 'none', label: t('settings.mailbox.none') },
                ]}
              />
              <FormInput
                control={form.control}
                name="port"
                label={t('settings.mailbox.port')}
                inputMode="numeric"
                autoComplete="off"
                required
                className="max-w-28"
              />
              <FormInput
                control={form.control}
                name="username"
                label={t('settings.mailbox.username')}
                autoComplete="off"
                spellCheck={false}
              />
              <FormInput
                control={form.control}
                name="password"
                label={t('settings.mailbox.password')}
                hint={
                  !mayChange
                    ? undefined
                    : settings.hasPassword
                      ? t('settings.mailbox.passwordKept')
                      : t('settings.mailbox.passwordHint')
                }
                type="password"
                autoComplete="new-password"
              />
            </FormSection>

            <FormSection
              title={t('settings.mailbox.sender')}
              hint={t('settings.mailbox.senderHint')}
            >
              <FormInput
                control={form.control}
                name="fromName"
                label={t('settings.mailbox.fromName')}
              />
              <FormInput
                control={form.control}
                name="fromAddress"
                label={t('settings.mailbox.fromAddress')}
                hint={t('settings.mailbox.fromAddressHint')}
                required
                spellCheck={false}
              />
            </FormSection>
          </fieldset>

          {mayChange ? (
            <FormActions
              state={save.isPending ? 'saving' : isDirty ? 'unsaved' : null}
              note={
                stopsSending && !save.isPending ? (
                  <StatusDot tone="flag">{t('settings.mailbox.savingStops')}</StatusDot>
                ) : undefined
              }
            >
              {isDirty ? (
                <Button
                  disabled={save.isPending}
                  onClick={() => form.reset(toValues(settings), START_OVER)}
                >
                  {t('settings.form.reset')}
                </Button>
              ) : null}
              <Button type="submit" variant="primary" disabled={!isDirty} busy={save.isPending}>
                {t('settings.form.save')}
              </Button>
            </FormActions>
          ) : null}
        </form>

        <div className="border-t border-rule pt-6">
          <FormSection
            title={t('settings.mailbox.test')}
            hint={t(
              settings.isEnabled ? 'settings.mailbox.testHintOn' : 'settings.mailbox.testHint',
            )}
            cols={1}
          >
            {mayChange ? (
              <form
                noValidate
                onSubmit={testForm.handleSubmit(({ to }) =>
                  test.mutate({ to: to.trim(), wasOn: settings.isEnabled }),
                )}
                className="grid items-start gap-x-3 gap-y-3 sm:grid-cols-[minmax(0,20rem)_auto] sm:justify-start"
              >
                <FormInput
                  control={testForm.control}
                  name="to"
                  label={t('settings.mailbox.testTo')}
                  type="email"
                  autoComplete="off"
                />
                <Button
                  type="submit"
                  className="justify-self-start sm:mt-6.5"
                  busy={test.isPending}
                  disabled={!settings.isComplete}
                >
                  {t('settings.mailbox.sendTest')}
                </Button>
              </form>
            ) : null}
            {!mayChange ? null : !settings.isComplete ? (
              <p className="text-sm text-graphite-600">{t('settings.mailbox.testNeeds')}</p>
            ) : isDirty ? (
              <p className="text-sm text-graphite-600">{t('settings.mailbox.testSaved')}</p>
            ) : null}

            <div className="text-sm">
              {settings.checkedAt === null ? (
                <p className="text-graphite-600">{t('settings.mailbox.notTested')}</p>
              ) : (
                <>
                  <StatusDot tone={mayEnable ? 'mark' : 'strike'}>
                    {t(mayEnable ? 'settings.mailbox.testPassed' : 'settings.mailbox.testFailed', {
                      when: format.dateTime(settings.checkedAt),
                    })}
                  </StatusDot>
                  {settings.checkMessage ? (
                    <p className="mt-0.5 break-words text-graphite-600">{settings.checkMessage}</p>
                  ) : null}
                </>
              )}
            </div>

            {mayChange ? (
              <Button
                // The one thing left to do once a test has arrived and nothing waits to be saved.
                variant={!settings.isEnabled && mayEnable && !isDirty ? 'primary' : 'secondary'}
                busy={switchIt.isPending}
                disabled={!settings.isEnabled && !mayEnable}
                onClick={() => (settings.isEnabled ? setSwitchingOff(true) : switchIt.mutate(true))}
              >
                {settings.isEnabled
                  ? t('settings.mailbox.switchOff')
                  : t('settings.mailbox.switchOn')}
              </Button>
            ) : null}
          </FormSection>
        </div>
      </div>
      {switchingOff ? (
        <ConfirmDialog
          title={t('settings.mailbox.offTitle')}
          description={t('settings.mailbox.offAsk')}
          confirmLabel={t('settings.mailbox.switchOff')}
          destructive={false}
          pending={switchIt.isPending}
          onConfirm={() => switchIt.mutate(false)}
          onClose={() => setSwitchingOff(false)}
        />
      ) : null}
    </div>
  );
}
