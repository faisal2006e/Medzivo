import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { errorMessage } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { P } from '@/types/permissions';
import { emailApi } from '../api';
import { TEMPLATE_KINDS, type EmailTemplateDto } from '../types';

/**
 * `/settings/email-templates`: the emails this clinic designed (docs/33).
 *
 * Grouped by what they are for, because that is what decides what a template may say: a report's
 * email knows the report's own fields. One of each kind is in use, and a clinic that has designed
 * none still sends, on the standard layout. That one is listed too, so it is never a question which
 * email goes out.
 */
export default function EmailTemplatesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const mayChange = can(P.Settings.Update);
  const [deleting, setDeleting] = useState<EmailTemplateDto | null>(null);

  const templates = useQuery({
    queryKey: queryKeys.emailTemplates.list(),
    queryFn: ({ signal }) => emailApi.list(signal),
  });

  // The menu a template was deleted or put in use from goes with it: the focus moves to Add a template.
  const add = useRef<HTMLButtonElement>(null);
  const menuGone = useRef(false);
  const listed = templates.data;
  useEffect(() => {
    if (listed === undefined || !menuGone.current) return;
    menuGone.current = false;
    if (document.activeElement === document.body) add.current?.focus();
  }, [listed]);

  const done = async (message: string) => {
    menuGone.current = true;
    await queryClient.invalidateQueries({ queryKey: queryKeys.emailTemplates.all });
    toast.success(message);
  };

  const makeDefault = useMutation({
    mutationFn: (template: EmailTemplateDto) => emailApi.makeDefault(template.id),
    onSuccess: (_, template) => done(t('email.list.defaultSet', { name: template.name })),
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: number) => emailApi.remove(id),
    onSuccess: async () => {
      setDeleting(null);
      await done(t('email.list.deleted'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader
        title={t('email.list.title')}
        actions={
          mayChange ? (
            <Button
              ref={add}
              size="sm"
              variant="primary"
              icon="plus"
              onClick={() => navigate('/settings/email-templates/new?kind=report')}
            >
              {t('email.list.add')}
            </Button>
          ) : null
        }
      />

      {templates.isLoadingError ? (
        <ErrorState
          error={templates.error}
          onRetry={() => void templates.refetch()}
          retrying={templates.isFetching}
        />
      ) : !templates.data ? (
        <Skeleton className="h-60 max-w-4xl" />
      ) : (
        TEMPLATE_KINDS.map((kind) => {
          const mine = templates.data.filter((template) => template.kind === kind);
          return (
            <Card key={kind} className="overflow-hidden">
              <CardHeader
                title={t(`email.kinds.${kind}`)}
                hint={t(`email.kindHints.${kind}`)}
                divided
              />
              <Table label={t(`email.kinds.${kind}`)}>
                <thead>
                  <tr>
                    <Th>{t('email.list.template')}</Th>
                    <Th>{t('common.status')}</Th>
                    <Th>
                      <span className="sr-only">{t('email.list.actions')}</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {mine.some((template) => template.isDefault) ? null : (
                    <tr className="last:[&_td]:border-b-0">
                      <Td>
                        <span className="font-medium">{t('email.list.standard')}</span>
                        <span className="block text-graphite-600">
                          {t('email.list.standardHint')}
                        </span>
                      </Td>
                      <Td className="whitespace-nowrap">
                        <StatusDot tone="pen">{t('email.list.inUse')}</StatusDot>
                      </Td>
                      <Td />
                    </tr>
                  )}
                  {mine.map((template) => (
                    <tr key={template.id} className="last:[&_td]:border-b-0">
                      <Td>
                        <Link
                          to={`/settings/email-templates/${template.id}`}
                          className="font-medium text-ink hover:text-pen-700 hover:underline"
                        >
                          {template.name}
                        </Link>
                        <span className="block break-words text-graphite-600">
                          {template.subject}
                        </span>
                      </Td>
                      <Td className="whitespace-nowrap">
                        {template.isDefault ? (
                          <StatusDot tone="pen">{t('email.list.inUse')}</StatusDot>
                        ) : template.isActive ? (
                          <StatusDot tone="neutral">{t('email.list.ready')}</StatusDot>
                        ) : (
                          <StatusDot tone="neutral">{t('email.list.notReady')}</StatusDot>
                        )}
                      </Td>
                      <Td end>
                        {mayChange && !template.isDefault ? (
                          <div className="-my-1.5 flex justify-end pointer-coarse:-my-2.5">
                            <ActionMenu
                              label={t('email.list.actionsFor', { name: template.name })}
                              items={[
                                {
                                  key: 'use',
                                  label: t('email.list.makeDefault'),
                                  // Only a finished one can be used: the server refuses the others.
                                  disabled: makeDefault.isPending || !template.isActive,
                                  onSelect: () => makeDefault.mutate(template),
                                },
                                {
                                  key: 'delete',
                                  label: t('common.delete'),
                                  danger: true,
                                  separated: true,
                                  onSelect: () => setDeleting(template),
                                },
                              ]}
                            />
                          </div>
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          );
        })
      )}

      {deleting !== null ? (
        <ConfirmDialog
          title={t('email.list.deleteTitle', { name: deleting.name })}
          description={t('email.list.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}
