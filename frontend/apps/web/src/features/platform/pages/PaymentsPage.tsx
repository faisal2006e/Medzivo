import { useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { errorMessage } from '@/api/client';
import {
  FormInput,
  FormTextarea,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { StatusDot, UsualState } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { platformApi, platformKeys } from '../api';
import { useSaveFailure } from '../components/useSaveFailure';
import { TransferReview } from '../components/TransferReview';
import type { ReceivingAccountDto } from '../types';

/**
 * `/payments`: the transfers waiting to be checked against the bank statement, then the bank accounts
 * clinics may pay into, one of them shown at a time. Accepting a transfer is what records a payment.
 */
export default function PaymentsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ReceivingAccountDto | 'new' | null>(null);
  const [removing, setRemoving] = useState<ReceivingAccountDto | null>(null);
  // On a phone the show button does not fit beside the bank's name: it is the menu's first item.
  const phone = useMediaQuery('(max-width: 639px)');
  const accounts = useQuery({
    queryKey: platformKeys.receivingAccounts(),
    queryFn: ({ signal }) => platformApi.receivingAccounts(signal),
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: platformKeys.receivingAccounts() });

  const show = useMutation({
    mutationFn: ({ account, shown }: { account: ReceivingAccountDto; shown: boolean }) =>
      platformApi.setReceivingAccountShown(account.id, shown),
    onSuccess: async (saved) => {
      await refresh();
      toast.success(
        t(saved.isShown ? 'platform.payments.shownDone' : 'platform.payments.hiddenDone', {
          bank: saved.bankName,
        }),
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: (account: ReceivingAccountDto) => platformApi.deleteReceivingAccount(account.id),
    onSuccess: async () => {
      await refresh();
      toast.success(t('platform.payments.removed'));
      setRemoving(null);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const shown = accounts.data?.find((account) => account.isShown) ?? null;

  return (
    <div className="space-y-5">
      <PageHeader title={t('platform.payments.title')} />

      <TransferReview />

      <Card className="overflow-hidden">
        <CardHeader
          title={t('platform.payments.listTitle')}
          hint={
            shown
              ? t('platform.payments.seen', { bank: shown.bankName })
              : accounts.data?.length
                ? t('platform.payments.noneSeen')
                : undefined
          }
          actions={
            <Button size="sm" onClick={() => setEditing('new')}>
              {t('platform.payments.add')}
            </Button>
          }
          divided
        />
        {accounts.isError ? (
          <ErrorState
            error={accounts.error}
            onRetry={() => void accounts.refetch()}
            retrying={accounts.isFetching}
          />
        ) : !accounts.data ? (
          <div className="animate-late space-y-2 p-4" aria-hidden>
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        ) : accounts.data.length === 0 ? (
          <p className="px-5 py-4 text-sm text-graphite-600">{t('platform.payments.emptyBody')}</p>
        ) : (
          <Table label={t('platform.payments.listTitle')}>
            <thead>
              <tr>
                <Th>{t('platform.payments.form.bankName')}</Th>
                <Th>{t('common.status')}</Th>
                <Th className="max-sm:hidden">{t('platform.payments.form.accountNumber')}</Th>
                <Th className="max-lg:hidden">{t('platform.payments.form.instructions')}</Th>
                <Th>
                  <span className="sr-only">{t('platform.actionsColumn')}</span>
                </Th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {accounts.data.map((account) => {
                const toggle = () => show.mutate({ account, shown: !account.isShown });
                return (
                  <tr key={account.id}>
                    <Td className="py-3">
                      <span className="font-medium">{account.bankName}</span>
                      <span className="mt-0.5 block text-graphite-600">{account.accountName}</span>
                      <span className="mt-0.5 block wrap-anywhere text-graphite-600 sm:hidden">
                        {account.accountNumber}
                      </span>
                      {account.instructions ? (
                        <span className="mt-0.5 block whitespace-pre-line text-graphite-600 lg:hidden">
                          {account.instructions}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="py-3">
                      {account.isShown ? (
                        <UsualState>{t('platform.payments.shown')}</UsualState>
                      ) : (
                        <StatusDot>{t('platform.payments.hidden')}</StatusDot>
                      )}
                    </Td>
                    <Td className="py-3 whitespace-nowrap tabular-nums select-all max-sm:hidden">
                      {account.accountNumber}
                    </Td>
                    <Td className="max-w-sm py-3 whitespace-pre-line text-graphite-600 max-lg:hidden">
                      {account.instructions}
                    </Td>
                    <Td className="w-px">
                      <div className="flex items-center justify-end gap-1.5">
                        {phone ? null : (
                          <Button
                            size="sm"
                            busy={show.isPending && show.variables?.account.id === account.id}
                            onClick={toggle}
                          >
                            {t(
                              account.isShown ? 'platform.payments.hide' : 'platform.payments.show',
                            )}
                          </Button>
                        )}
                        <ActionMenu
                          label={t('platform.users.actionsFor', { name: account.bankName })}
                          items={[
                            ...(phone
                              ? [
                                  {
                                    key: 'show',
                                    label: t(
                                      account.isShown
                                        ? 'platform.payments.hide'
                                        : 'platform.payments.show',
                                    ),
                                    disabled: show.isPending,
                                    onSelect: toggle,
                                  },
                                ]
                              : []),
                            {
                              key: 'edit',
                              label: t('common.edit'),
                              onSelect: () => setEditing(account),
                            },
                            ...(account.hasTransfers
                              ? []
                              : [
                                  {
                                    key: 'remove',
                                    label: t('platform.payments.remove'),
                                    danger: true,
                                    separated: true,
                                    onSelect: () => setRemoving(account),
                                  },
                                ]),
                          ]}
                        />
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {editing ? (
        <AccountDialog
          account={editing === 'new' ? null : editing}
          onSaved={refresh}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          title={t('platform.payments.removeTitle', { bank: removing.bankName })}
          description={t('platform.payments.removeBody')}
          confirmLabel={t('platform.payments.remove')}
          destructive
          pending={remove.isPending}
          onClose={() => setRemoving(null)}
          onConfirm={() => remove.mutate(removing)}
        />
      ) : null}
    </div>
  );
}

interface AccountValues {
  accountName: string;
  bankName: string;
  accountNumber: string;
  instructions: string;
}

function AccountDialog({
  account,
  onSaved,
  onClose,
}: {
  account: ReceivingAccountDto | null;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const formId = useId();
  const saveFailure = useSaveFailure();
  const [failure, setFailure] = useState<string | null>(null);
  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      accountName: v.requiredText(120),
      bankName: v.requiredText(120),
      accountNumber: v.requiredText(60),
      instructions: v.optionalText(1000),
    });
  }, [t]);
  const form = useForm<AccountValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      accountName: account?.accountName ?? '',
      bankName: account?.bankName ?? '',
      accountNumber: account?.accountNumber ?? '',
      instructions: account?.instructions ?? '',
    },
  });
  const applyServerErrors = useServerErrors(form);

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    const body = {
      accountName: values.accountName.trim(),
      bankName: values.bankName.trim(),
      accountNumber: values.accountNumber.trim(),
      instructions: blankToNull(values.instructions),
      rowVersion: account?.rowVersion ?? null,
    };
    try {
      await (account
        ? platformApi.updateReceivingAccount(account.id, body)
        : platformApi.createReceivingAccount(body));
      await onSaved();
      toast.success(t('platform.payments.form.saved'));
      onClose();
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(saveFailure(caught));
    }
  });

  return (
    <Dialog
      title={
        account
          ? t('platform.payments.form.editTitle', { bank: account.bankName })
          : t('platform.payments.form.newTitle')
      }
      description={t('platform.payments.form.public')}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={form.formState.isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={form.formState.isSubmitting}>
            {account ? t('common.saveChanges') : t('platform.payments.form.newTitle')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        autoComplete="off"
        onSubmit={(event) => void onSubmit(event)}
        className="grid grid-cols-1 gap-4"
      >
        <FormInput
          control={form.control}
          name="bankName"
          label={t('platform.payments.form.bankName')}
          required
        />
        <FormInput
          control={form.control}
          name="accountName"
          label={t('platform.payments.form.accountName')}
          hint={t('platform.payments.form.accountNameHint')}
          required
        />
        <FormInput
          control={form.control}
          name="accountNumber"
          label={t('platform.payments.form.accountNumber')}
          required
          spellCheck={false}
        />
        <FormTextarea
          control={form.control}
          name="instructions"
          label={t('platform.payments.form.instructions')}
          hint={t('platform.payments.form.instructionsHint')}
        />
        {failure ? <Notice tone="strike" live="alert" title={failure} /> : null}
      </form>
    </Dialog>
  );
}
