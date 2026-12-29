import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { toApiError } from '@/api/client';
import {
  ConflictNotice,
  FOLLOW,
  FormActions,
  FormInput,
  FormSelect,
  blankToNull,
  createValidators,
  settleForm,
  useServerErrors,
} from '@/components/form';
import { Badge, StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useFormat } from '@/utils/format';
import { ErrorCode } from '@/types/envelope';
import { platformApi, platformKeys } from '../api';
import { LeaveGuard } from '../components/LeaveGuard';
import type { EmailCheckDto, EmailSettingsDto, MailSecurity } from '../types';

interface MailboxValues {
  host: string;
  port: string;
  security: MailSecurity;
  username: string;
  password: string;
  fromName: string;
  fromAddress: string;
  adminAddress: string;
  testTo: string;
}

const SECURITY: MailSecurity[] = ['startTls', 'tls', 'none'];

const toValues = (source: EmailSettingsDto): MailboxValues => ({
  host: source.host ?? '',
  port: String(source.port || 587),
  security: source.security,
  username: source.username ?? '',
  password: '',
  fromName: source.fromName ?? '',
  fromAddress: source.fromAddress ?? '',
  adminAddress: source.adminAddress ?? '',
  testTo: source.adminAddress ?? source.fromAddress ?? '',
});

/**
 * `/email`: the one mailbox Medzivo sends from (docs/29 §1). Set up like a payment connector: the
 * password is kept encrypted and never shown again, a real message has to arrive somewhere before
 * it can be switched on, and a test that fails switches it off.
 *
 * With it off, nothing is silently swallowed: self sign-up closes, because the link could not be
 * sent, and the pages that would have emailed say so instead.
 */
export default function EmailPage() {
  const { t } = useTranslation();
  const settings = useQuery({
    queryKey: platformKeys.email(),
    queryFn: ({ signal }) => platformApi.email(signal),
  });

  const mailbox = settings.data;
  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            {/* The space is for whoever hears the title: it would run into the badge. */}
            {t('platform.email.title')}{' '}
            {mailbox ? (
              <Badge tone={mailbox.isEnabled ? 'mark' : 'neutral'}>
                {t(mailbox.isEnabled ? 'platform.email.on' : 'platform.email.off')}
              </Badge>
            ) : null}
          </span>
        }
        subtitle={
          !mailbox
            ? undefined
            : mailbox.isEnabled
              ? t('platform.email.onBody', { address: mailbox.fromAddress ?? '' })
              : t('platform.email.offBody')
        }
      />
      {/* Reading it again may fail: what is typed below stays all the same. */}
      {mailbox ? (
        <Mailbox settings={mailbox} />
      ) : settings.isError ? (
        <ErrorState
          error={settings.error}
          onRetry={() => void settings.refetch()}
          retrying={settings.isFetching}
        />
      ) : (
        <FormSkeleton rows={4} />
      )}
    </div>
  );
}

function Mailbox({ settings }: { settings: EmailSettingsDto }) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  // The mailbox as it was when typing began: a colleague's save meanwhile is then a conflict, not lost.
  const [version, setVersion] = useState(settings.rowVersion);
  const [result, setResult] = useState<EmailCheckDto | null>(null);
  const [testing, setTesting] = useState(false);
  const [switching, setSwitching] = useState(false);

  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      host: v.requiredText(200),
      port: z
        .string()
        .trim()
        .refine(
          (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535,
          t('platform.email.portInvalid'),
        ),
      security: z.enum(['startTls', 'tls', 'none']),
      username: v.optionalText(256),
      password: z.string().max(300, t('validation.maxLength', { count: 300 })),
      fromName: v.optionalText(100),
      fromAddress: z
        .string()
        .trim()
        .min(1, t('validation.required'))
        .max(256, t('validation.maxLength', { count: 256 }))
        .refine((value) => z.email().safeParse(value).success, t('validation.email')),
      adminAddress: v.optionalEmail(256),
      testTo: v.optionalEmail(256),
    });
  }, [t]);

  const form = useForm<MailboxValues>({
    resolver: zodResolver(schema),
    defaultValues: toValues(settings),
  });
  const applyServerErrors = useServerErrors(form);

  // The box the test goes to is not part of the mailbox: only what would be saved counts as changed.
  const { dirtyFields } = form.formState;
  const changed = Object.keys(dirtyFields).some((name) => name !== 'testTo');

  /** The mailbox as it was just saved or read. The address for the test belongs to whoever typed it. */
  const values = (from: EmailSettingsDto): MailboxValues => ({
    ...toValues(from),
    testTo: form.getValues('testTo') || toValues(from).testTo,
  });

  useEffect(() => {
    // A test, or switching it on, brings a fresh copy back: what is typed and not saved yet stays.
    form.reset(values(settings), FOLLOW);
    if (!changed) setVersion(settings.rowVersion);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a fresh copy from the server
  }, [settings]);

  /** Somebody else's version into the form, in place of what was typed. */
  const loadLatest = async () => {
    try {
      const latest = await queryClient.fetchQuery({
        queryKey: platformKeys.email(),
        queryFn: ({ signal }) => platformApi.email(signal),
        staleTime: 0,
      });
      form.reset(values(latest));
      setVersion(latest.rowVersion);
      setConflict(false);
      setFailure(null);
    } catch (caught) {
      report(caught);
    }
  };

  /** After something done here, which brings a new version of its own. */
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: platformKeys.email() });
    const latest = queryClient.getQueryData<EmailSettingsDto>(platformKeys.email());
    if (latest) setVersion(latest.rowVersion);
  };

  const onSubmit = form.handleSubmit(async (typed) => {
    setFailure(null);
    setConflict(false);
    const sent = form.getValues();
    try {
      const saved = await platformApi.saveEmail({
        host: blankToNull(typed.host),
        port: Number(typed.port),
        security: typed.security,
        username: blankToNull(typed.username),
        password: blankToNull(typed.password),
        fromName: blankToNull(typed.fromName),
        fromAddress: blankToNull(typed.fromAddress),
        adminAddress: blankToNull(typed.adminAddress),
        rowVersion: version,
      });
      settleForm(form, { sent, saved: values(saved) });
      setVersion(saved.rowVersion);
      await refresh();
      setResult(null);
      toast.success(t('platform.email.saved'));
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      const error = toApiError(caught);
      if (error.code === ErrorCode.ConcurrencyConflict) setConflict(true);
      else setFailure(error.message);
    }
  });

  const test = async () => {
    const to = form.getValues('testTo').trim() || settings.adminAddress || settings.fromAddress;
    if (!to) {
      setFailure(t('platform.email.testWhere'));
      return;
    }

    setTesting(true);
    try {
      setResult(await platformApi.testEmail(to));
      await refresh();
    } catch (caught) {
      report(caught);
    } finally {
      setTesting(false);
    }
  };

  const setEnabled = async (enabled: boolean) => {
    setSwitching(true);
    try {
      await platformApi.setEmailEnabled(enabled);
      await refresh();
      toast.success(enabled ? t('platform.email.switchedOn') : t('platform.email.switchedOff'));
    } catch (caught) {
      report(caught);
    } finally {
      setSwitching(false);
    }
  };

  const checked =
    result ??
    (settings.checkPassed === null || settings.checkMessage === null
      ? null
      : { ok: settings.checkPassed, message: settings.checkMessage });

  // Once a test has gone and nothing waits to be saved, switching it on is the one thing left to do.
  const ready = !settings.isEnabled && settings.checkPassed === true && !changed;

  return (
    <div className="max-w-4xl">
      <LeaveGuard when={changed} />
      <form onSubmit={(event) => void onSubmit(event)} noValidate>
        <FormSection title={t('platform.email.serverTitle')} hint={t('platform.email.serverHint')}>
          <FormInput
            control={form.control}
            name="host"
            label={t('platform.email.host')}
            hint={t('platform.email.hostHint')}
            required
            wide
            spellCheck={false}
          />
          <FormSelect
            control={form.control}
            name="security"
            label={t('platform.email.security')}
            required
            options={SECURITY.map((value) => ({
              value,
              label: t(`platform.email.securities.${value}`),
            }))}
          />
          <FormInput
            control={form.control}
            name="port"
            label={t('platform.email.port')}
            required
            inputMode="numeric"
            className="max-w-28"
          />
          <FormInput
            control={form.control}
            name="username"
            label={t('platform.email.username')}
            hint={t('platform.email.usernameHint')}
            autoComplete="off"
            spellCheck={false}
          />
          <FormInput
            control={form.control}
            name="password"
            label={t('platform.email.password')}
            type="password"
            autoComplete="new-password"
            hint={
              settings.hasPassword
                ? t('platform.email.passwordKept')
                : t('platform.email.passwordHint')
            }
          />
        </FormSection>

        <FormSection title={t('platform.email.fromTitle')} hint={t('platform.email.fromHint')}>
          <FormInput control={form.control} name="fromName" label={t('platform.email.fromName')} />
          <FormInput
            control={form.control}
            name="fromAddress"
            label={t('platform.email.fromAddress')}
            hint={t('platform.email.fromAddressHint')}
            required
            spellCheck={false}
          />
          <FormInput
            control={form.control}
            name="adminAddress"
            label={t('platform.email.adminAddress')}
            hint={t('platform.email.adminAddressHint')}
            spellCheck={false}
          />
        </FormSection>

        {conflict ? (
          <div className="mb-4">
            <ConflictNotice onLoad={() => void loadLatest()} />
          </div>
        ) : failure ? (
          <Notice tone="strike" live="alert" title={failure} className="mb-4" />
        ) : null}
        <FormActions state={form.formState.isSubmitting ? 'saving' : changed ? 'unsaved' : null}>
          <Button
            type="submit"
            variant={ready ? 'secondary' : 'primary'}
            disabled={!changed}
            busy={form.formState.isSubmitting}
          >
            {t('common.saveChanges')}
          </Button>
        </FormActions>
      </form>

      <div className="border-t border-rule pt-6">
        <FormSection
          title={t('platform.email.testTitle')}
          hint={t('platform.email.testBody')}
          cols={1}
        >
          <div className="grid items-end gap-x-3 gap-y-3 sm:grid-cols-[minmax(0,20rem)_auto] sm:justify-start">
            <FormInput
              control={form.control}
              name="testTo"
              label={t('platform.email.testTo')}
              type="email"
              autoComplete="off"
            />
            <Button className="justify-self-start" busy={testing} onClick={() => void test()}>
              {t('platform.email.sendTest')}
            </Button>
          </div>
          {changed ? (
            <p className="text-sm text-graphite-600">{t('platform.email.testUnsaved')}</p>
          ) : null}
          {checked ? (
            <output className="block text-sm">
              <StatusDot tone={checked.ok ? 'mark' : 'strike'}>
                {t(checked.ok ? 'platform.email.testPassed' : 'platform.email.testFailed')}
                {settings.checkedAt && !testing ? `, ${format.dateTime(settings.checkedAt)}` : ''}
              </StatusDot>
              <span className="mt-0.5 block break-words text-graphite-600">{checked.message}</span>
            </output>
          ) : (
            <p className="text-sm text-graphite-600">{t('platform.email.notTested')}</p>
          )}
          {settings.isEnabled ? (
            <Button busy={switching} onClick={() => void setEnabled(false)}>
              {t('platform.email.switchOff')}
            </Button>
          ) : (
            <Button
              variant={ready ? 'primary' : 'secondary'}
              disabled={settings.checkPassed !== true}
              busy={switching}
              onClick={() => void setEnabled(true)}
            >
              {t('platform.email.switchOn')}
            </Button>
          )}
        </FormSection>
      </div>
    </div>
  );
}
