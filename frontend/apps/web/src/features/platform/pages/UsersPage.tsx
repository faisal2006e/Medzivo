import { useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { errorMessage, toApiError } from '@/api/client';
import { useHost } from '@/app/host';
import { FormInput, createValidators, useServerErrors } from '@/components/form';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { StatusDot, UsualState } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { SignInDetails } from '../components/PlatformBits';
import { usePlatformAuth } from '../PlatformAuth';
import type { PlatformUserDto, PlatformUserWithPassword } from '../types';

/** What signs somebody out, asked first. */
const QUESTIONS = {
  resetPassword: {
    label: 'platform.users.resetPassword',
    title: 'platform.users.resetPasswordTitle',
    body: 'platform.users.resetPasswordBody',
  },
  resetAuthenticator: {
    label: 'platform.users.resetAuthenticator',
    title: 'platform.users.resetAuthenticatorTitle',
    body: 'platform.users.resetAuthenticatorBody',
  },
  deactivate: {
    label: 'platform.users.deactivate',
    title: 'platform.users.deactivateTitle',
    body: 'platform.users.deactivateBody',
  },
} as const;
type Question = keyof typeof QUESTIONS;

/**
 * The people who run Medzivo (docs/20 §8). Each gets a one-time password and, where this
 * server uses one, sets up an authenticator at the first sign-in; nobody deactivates themselves, nor the last one active.
 */
export default function UsersPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user: me } = usePlatformAuth();
  const { authenticator } = useHost();
  const users = useQuery({
    queryKey: platformKeys.users(),
    queryFn: ({ signal }) => platformApi.users(signal),
  });
  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState<PlatformUserWithPassword | null>(null);
  const [asking, setAsking] = useState<{ user: PlatformUserDto; what: Question } | null>(null);

  const done = (message: string) => {
    void queryClient.invalidateQueries({ queryKey: platformKeys.users() });
    void queryClient.invalidateQueries({ queryKey: platformKeys.activity() });
    toast.success(message);
  };
  const deactivate = useMutation({
    mutationFn: (userId: number) => platformApi.deactivateUser(userId),
    onSuccess: () => {
      done(t('platform.users.deactivated'));
      setAsking(null);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const activate = useMutation({
    mutationFn: (userId: number) => platformApi.activateUser(userId),
    onSuccess: () => done(t('platform.users.activated')),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const resetPassword = useMutation({
    mutationFn: (userId: number) => platformApi.resetPassword(userId),
    onSuccess: (result) => {
      done(t('platform.users.passwordReset'));
      setAsking(null);
      setPassword(result);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const resetAuthenticator = useMutation({
    mutationFn: (userId: number) => platformApi.resetAuthenticator(userId),
    onSuccess: () => {
      done(t('platform.users.authenticatorReset'));
      setAsking(null);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const actions = (user: PlatformUserDto): ActionMenuItem[] => {
    // Nobody resets or deactivates themselves.
    if (user.id === me?.id) return [];
    const ask = (what: Question): Pick<ActionMenuItem, 'key' | 'label' | 'onSelect'> => ({
      key: what,
      label: t(QUESTIONS[what].label),
      onSelect: () => setAsking({ user, what }),
    });
    return [
      ask('resetPassword'),
      ...(authenticator && user.hasAuthenticator ? [ask('resetAuthenticator')] : []),
      user.isActive
        ? { ...ask('deactivate'), separated: true }
        : {
            key: 'activate',
            label: t('platform.users.activate'),
            separated: true,
            onSelect: () => activate.mutate(user.id),
          },
    ];
  };
  const answers = { resetPassword, resetAuthenticator, deactivate };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('platform.users.title')}
        actions={
          <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding(true)}>
            {t('platform.users.new')}
          </Button>
        }
      />
      <Card className="overflow-hidden">
        {users.isError ? (
          <ErrorState
            error={users.error}
            onRetry={() => void users.refetch()}
            retrying={users.isFetching}
          />
        ) : !users.data ? (
          <div className="animate-late space-y-2 p-4" aria-hidden>
            {[0, 1].map((key) => (
              <Skeleton key={key} className="h-9" />
            ))}
          </div>
        ) : (
          <Table label={t('platform.users.title')}>
            <thead>
              <tr>
                <Th>{t('platform.users.fullName')}</Th>
                <Th>{t('common.status')}</Th>
                <Th className="max-md:hidden">{t('platform.users.email')}</Th>
                {authenticator ? (
                  <Th className="max-lg:hidden">{t('platform.users.authenticator')}</Th>
                ) : null}
                <Th className="max-sm:hidden">{t('platform.users.lastLogin')}</Th>
                <Th>
                  <span className="sr-only">{t('platform.actionsColumn')}</span>
                </Th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {users.data.map((user) => {
                const menu = actions(user);
                return (
                  <tr key={user.id}>
                    <Td className="py-3">
                      <span className="font-medium">{user.fullName}</span>
                      {user.id === me?.id ? (
                        <span className="ms-1.5 text-graphite-500">{t('platform.users.you')}</span>
                      ) : null}
                      <span className="mt-0.5 block wrap-anywhere text-graphite-600 md:hidden">
                        {user.email}
                      </span>
                      {authenticator && !user.hasAuthenticator ? (
                        <span className="mt-0.5 block text-xs text-graphite-500 lg:hidden">
                          {t('platform.users.authenticatorMissing')}
                        </span>
                      ) : null}
                      <span className="mt-0.5 block text-xs text-graphite-500 sm:hidden">
                        {user.lastLoginAt
                          ? t('platform.users.lastLoginAt', {
                              when: format.dateTime(user.lastLoginAt),
                            })
                          : t('platform.users.neverSignedIn')}
                      </span>
                    </Td>
                    <Td className="py-3">
                      {user.isActive ? (
                        <UsualState>{t('common.active')}</UsualState>
                      ) : (
                        <StatusDot>{t('common.inactive')}</StatusDot>
                      )}
                    </Td>
                    <Td className="py-3 wrap-anywhere max-md:hidden">{user.email}</Td>
                    {authenticator ? (
                      <Td className="py-3 whitespace-nowrap max-lg:hidden">
                        {user.hasAuthenticator ? (
                          t('platform.users.authSet')
                        ) : (
                          <StatusDot tone="flag">{t('platform.users.authNotSet')}</StatusDot>
                        )}
                      </Td>
                    ) : null}
                    <Td className="py-3 whitespace-nowrap max-sm:hidden">
                      {user.lastLoginAt ? (
                        format.dateTime(user.lastLoginAt)
                      ) : (
                        <span className="text-graphite-500">{t('platform.users.never')}</span>
                      )}
                    </Td>
                    <Td className="w-px">
                      {menu.length > 0 ? (
                        <ActionMenu
                          label={t('platform.users.actionsFor', { name: user.fullName })}
                          items={menu}
                        />
                      ) : null}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {adding ? (
        <AddUserDialog
          onClose={() => setAdding(false)}
          onAdded={(result) => {
            setAdding(false);
            done(t('platform.users.added'));
            setPassword(result);
          }}
        />
      ) : null}
      {password ? (
        <Dialog
          title={t('platform.users.passwordTitle', { email: password.user.email })}
          description={t(
            !authenticator
              ? 'platform.users.passwordBodyOnly'
              : password.user.hasAuthenticator
                ? 'platform.users.passwordBodyReset'
                : 'platform.users.passwordBody',
          )}
          onClose={() => setPassword(null)}
          dismissOnBackdrop={false}
          footer={<Button onClick={() => setPassword(null)}>{t('common.close')}</Button>}
        >
          <SignInDetails
            items={[
              {
                label: t('platform.newClinic.doneAddress'),
                value: window.location.origin,
                href: window.location.origin,
              },
              { label: t('platform.users.email'), value: password.user.email },
              {
                label: t('platform.newClinic.donePassword'),
                value: password.oneTimePassword,
                secret: true,
              },
            ]}
          />
        </Dialog>
      ) : null}
      {asking ? (
        <ConfirmDialog
          title={t(QUESTIONS[asking.what].title, { name: asking.user.fullName })}
          description={t(QUESTIONS[asking.what].body)}
          confirmLabel={t(QUESTIONS[asking.what].label)}
          destructive={false}
          pending={answers[asking.what].isPending}
          onConfirm={() => answers[asking.what].mutate(asking.user.id)}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </div>
  );
}

function AddUserDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (result: PlatformUserWithPassword) => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const [failure, setFailure] = useState<string | null>(null);
  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      email: v
        .requiredText(256)
        .refine((value) => z.email().safeParse(value).success, t('validation.email')),
      fullName: v.requiredText(100),
    });
  }, [t]);
  const form = useForm<{ email: string; fullName: string }>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', fullName: '' },
  });
  const applyServerErrors = useServerErrors(form);
  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      onAdded(await platformApi.createUser(values.email.trim(), values.fullName.trim()));
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(toApiError(caught).message);
    }
  });

  return (
    <Dialog
      title={t('platform.users.addTitle')}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={form.formState.isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={form.formState.isSubmitting}>
            {t('platform.users.new')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.stopPropagation();
          void onSubmit(event);
        }}
        className="space-y-4"
      >
        <FormInput
          control={form.control}
          name="fullName"
          label={t('platform.users.fullName')}
          required
        />
        <FormInput
          control={form.control}
          name="email"
          label={t('platform.users.email')}
          required
          type="email"
          autoCapitalize="none"
        />
        {failure ? <Notice tone="strike" live="alert" title={failure} /> : null}
      </form>
    </Dialog>
  );
}
