import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { StatusDot, UsualState } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { StorageConnectorDialog } from '../components/StorageConnectorDialog';
import type { StorageConnectorDto, StorageTestResultDto } from '../types';

/**
 * `/storage`, File storage (docs/26 §2): the buckets clinics' files are kept in, S3 or anything that
 * speaks its API. The default takes new files, each clinic in a folder of its own, and backups, unless
 * Backups chooses another destination. A clinic may use a bucket of its own instead, in its settings.
 */
export default function StoragePage() {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<StorageConnectorDto | 'new' | null>(null);
  const connectors = useQuery({
    queryKey: platformKeys.storage(),
    queryFn: ({ signal }) => platformApi.storageConnectors(signal),
  });

  const current = connectors.data?.find((connector) => connector.isDefault);
  const add = (
    <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing('new')}>
      {t('platform.storage.add')}
    </Button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('platform.storage.title')}
        subtitle={current ? t('platform.storage.newFiles', { name: current.name }) : undefined}
        actions={connectors.data?.length ? add : null}
      />
      {connectors.isError && !connectors.data ? (
        <ErrorState
          error={connectors.error}
          onRetry={() => void connectors.refetch()}
          retrying={connectors.isFetching}
        />
      ) : !connectors.data ? (
        <Card className="animate-late space-y-2 p-4" aria-hidden>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-10" />
          ))}
        </Card>
      ) : connectors.data.length === 0 ? (
        <Card>
          <EmptyState
            title={t('platform.storage.noneTitle')}
            body={t('platform.storage.noneBody')}
            action={add}
          />
        </Card>
      ) : (
        <Connectors connectors={connectors.data} onEdit={setEditing} />
      )}
      {editing ? (
        <StorageConnectorDialog
          connector={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function Connectors({
  connectors,
  onEdit,
}: {
  connectors: StorageConnectorDto[];
  onEdit: (connector: StorageConnectorDto) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);
  const [results, setResults] = useState<Record<number, StorageTestResultDto>>({});
  const [deleting, setDeleting] = useState<StorageConnectorDto | null>(null);
  const [makingDefault, setMakingDefault] = useState<StorageConnectorDto | null>(null);
  const [switchingOff, setSwitchingOff] = useState<StorageConnectorDto | null>(null);
  const current = connectors.find((c) => c.isDefault) ?? null;
  // On a phone the row's button does not fit beside its name and status: it leads the menu instead.
  const phone = useMediaQuery('(max-width: 639px)');

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: platformKeys.storage() }),
      queryClient.invalidateQueries({ queryKey: platformKeys.backups() }),
    ]);

  const run = async (key: string, action: () => Promise<unknown>, done?: string) => {
    setPending(key);
    try {
      await action();
      if (done) toast.success(done);
      await refresh();
      return true;
    } catch (caught) {
      report(caught);
      return false;
    } finally {
      setPending(null);
    }
  };

  const test = async (connector: StorageConnectorDto) => {
    setPending(`test-${connector.id}`);
    try {
      const result = await platformApi.testStorageConnector(connector.id);
      setResults((all) => ({ ...all, [connector.id]: result }));
      await queryClient.invalidateQueries({ queryKey: platformKeys.storage() });
    } catch (caught) {
      report(caught);
    } finally {
      setPending(null);
    }
  };

  return (
    <>
      <Card className="overflow-hidden">
        <Table label={t('platform.storage.title')}>
          <thead>
            <tr>
              <Th>{t('platform.storage.form.name')}</Th>
              <Th>{t('common.status')}</Th>
              <Th className="max-md:hidden">{t('platform.storage.location')}</Th>
              <Th className="max-lg:hidden">{t('platform.storage.usedBy')}</Th>
              <Th className="max-lg:hidden">{t('platform.storage.lastCheck')}</Th>
              <Th>
                <span className="sr-only">{t('platform.actionsColumn')}</span>
              </Th>
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>td]:border-b-0">
            {connectors.map((connector) => {
              const fresh = results[connector.id];
              const checked = fresh ? fresh.ok : connector.lastTestOk;
              // What it said is worth a line when it was just asked, or while it does not work.
              const said = fresh?.message ?? (checked === false ? connector.lastTestMessage : null);
              const checking = pending === `test-${connector.id}`;
              const place = `${connector.bucket}/${connector.rootFolder}`;
              const usedBy =
                connector.clinics > 0
                  ? t('platform.storage.clinics', { count: connector.clinics })
                  : connector.inUse
                    ? t('platform.storage.keepsFiles')
                    : null;
              const lastCheck =
                checked === null ? null : (
                  <StatusDot tone={checked ? 'mark' : 'strike'}>
                    {t(checked ? 'platform.storage.works' : 'platform.storage.doesNotWork')}
                  </StatusDot>
                );
              // A phone's menu closes when Check is chosen: the row says that it is running.
              const line = phone && checking ? t('platform.checking') : said;
              const items: ActionMenuItem[] = [
                ...(phone
                  ? [
                      {
                        key: 'test',
                        label: t('platform.storage.test'),
                        disabled: checking,
                        onSelect: () => void test(connector),
                      },
                    ]
                  : []),
                { key: 'edit', label: t('common.edit'), onSelect: () => onEdit(connector) },
                ...(connector.isDefault
                  ? []
                  : connector.isEnabled
                    ? [
                        {
                          key: 'default',
                          label: t('platform.storage.makeDefault'),
                          onSelect: () => setMakingDefault(connector),
                        },
                        {
                          key: 'off',
                          label: t('platform.storage.switchOff'),
                          onSelect: () => setSwitchingOff(connector),
                        },
                      ]
                    : [
                        {
                          key: 'on',
                          label: t('platform.storage.switchOn'),
                          disabled: pending === `enable-${connector.id}`,
                          onSelect: () =>
                            void run(
                              `enable-${connector.id}`,
                              () => platformApi.setStorageConnectorEnabled(connector.id, true),
                              t('platform.storage.switchedOn', { name: connector.name }),
                            ),
                        },
                      ]),
                ...(connector.inUse || connector.isDefault
                  ? []
                  : [
                      {
                        key: 'delete',
                        label: t('common.delete'),
                        danger: true,
                        separated: true,
                        onSelect: () => setDeleting(connector),
                      },
                    ]),
              ];
              return (
                <Fragment key={connector.id}>
                  <tr className={line ? '[&>td]:border-b-0' : undefined}>
                    <Td className="py-3">
                      <span className="font-medium">{connector.name}</span>
                      <span className="mt-0.5 block wrap-anywhere text-graphite-600">
                        {connector.kind === 'awsS3'
                          ? t('platform.storage.onAws', { region: connector.region ?? 'us-east-1' })
                          : connector.forcePathStyle
                            ? t('platform.storage.atPathStyle', { url: connector.serviceUrl ?? '' })
                            : t('platform.storage.at', { url: connector.serviceUrl ?? '' })}
                      </span>
                      <span className="mt-0.5 block font-mono text-xs wrap-anywhere text-graphite-600 md:hidden">
                        {place}
                      </span>
                      <span className="mt-0.5 flex flex-wrap gap-x-4 text-xs lg:hidden">
                        {lastCheck}
                        {usedBy ? <span className="text-graphite-500">{usedBy}</span> : null}
                      </span>
                    </Td>
                    <Td className="py-3">
                      {connector.isDefault ? (
                        <StatusDot tone="neutral">{t('platform.storage.default')}</StatusDot>
                      ) : connector.isEnabled ? (
                        <UsualState>{t('platform.storage.available')}</UsualState>
                      ) : (
                        <StatusDot>{t('platform.storage.switchedOff')}</StatusDot>
                      )}
                    </Td>
                    <Td className="py-3 max-md:hidden">
                      <span className="font-mono wrap-anywhere">{place}</span>
                      <span className="mt-0.5 block text-xs wrap-anywhere text-graphite-500">
                        {connector.keyId
                          ? t('platform.storage.keyId', { keyId: connector.keyId })
                          : t('platform.storage.serverCredentials')}
                      </span>
                    </Td>
                    <Td className="py-3 whitespace-nowrap max-lg:hidden">{usedBy}</Td>
                    <Td className="py-3 whitespace-nowrap max-lg:hidden">
                      {lastCheck}
                      {connector.lastTestedAt ? (
                        <span className="mt-0.5 block ps-3.75 text-xs text-graphite-500">
                          {format.dateTime(connector.lastTestedAt)}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="w-px">
                      <div className="flex items-center justify-end gap-1.5">
                        {phone ? null : (
                          <Button size="sm" busy={checking} onClick={() => void test(connector)}>
                            {t('platform.storage.test')}
                          </Button>
                        )}
                        <ActionMenu
                          label={t('platform.users.actionsFor', { name: connector.name })}
                          items={items}
                        />
                      </div>
                    </Td>
                  </tr>
                  {line ? (
                    <tr>
                      <Td colSpan={6} className="pt-0 pb-3">
                        <output
                          className={`block break-words ${line !== said ? 'text-graphite-600' : checked ? 'text-mark-800' : 'text-strike-700'}`}
                        >
                          {line}
                        </output>
                      </Td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </Table>
      </Card>

      <div className="grid gap-x-12 gap-y-5 pt-3 text-sm text-graphite-600 md:grid-cols-2">
        {current ? (
          <div>
            <h2 className="font-semibold text-ink">{t('platform.storage.foldersTitle')}</h2>
            <p className="mt-1">
              {t('platform.storage.foldersBody', {
                location: `${current.bucket}/${current.rootFolder}`,
                backups: `${current.bucket}/backups`,
              })}
            </p>
            {/* When backups run, Back up now and each run's files are on the Backups page. */}
            <p className="mt-2">
              <Link
                to="/backups"
                className="font-medium text-pen-700 hover:underline pointer-coarse:inline-block pointer-coarse:py-2.5"
              >
                {t('platform.storage.backupsLink')}
              </Link>
            </p>
          </div>
        ) : null}
        <div>
          <h2 className="font-semibold text-ink">{t('platform.storage.ownBucketsTitle')}</h2>
          <p className="mt-1">{t('platform.storage.ownBucketsBody')}</p>
        </div>
      </div>

      {makingDefault ? (
        <ConfirmDialog
          title={t('platform.storage.makeDefaultTitle', { name: makingDefault.name })}
          description={t('platform.storage.makeDefaultBody')}
          confirmLabel={t('platform.storage.makeDefault')}
          destructive={false}
          pending={pending === 'default'}
          onClose={() => setMakingDefault(null)}
          onConfirm={async () => {
            if (
              await run(
                'default',
                () => platformApi.makeStorageConnectorDefault(makingDefault.id),
                t('platform.storage.madeDefault', { name: makingDefault.name }),
              )
            )
              setMakingDefault(null);
          }}
        />
      ) : null}
      {switchingOff ? (
        <ConfirmDialog
          title={t('platform.storage.switchOffTitle', { name: switchingOff.name })}
          description={t('platform.storage.switchOffBody')}
          confirmLabel={t('platform.storage.switchOff')}
          destructive={false}
          pending={pending === 'disable'}
          onClose={() => setSwitchingOff(null)}
          onConfirm={async () => {
            if (
              await run(
                'disable',
                () => platformApi.setStorageConnectorEnabled(switchingOff.id, false),
                t('platform.storage.switchedOffDone', { name: switchingOff.name }),
              )
            )
              setSwitchingOff(null);
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('platform.storage.deleteTitle', { name: deleting.name })}
          description={t('platform.storage.deleteBody')}
          confirmLabel={t('common.delete')}
          destructive
          pending={pending === 'delete'}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            if (
              await run(
                'delete',
                () => platformApi.deleteStorageConnector(deleting.id),
                t('platform.storage.deleted'),
              )
            )
              setDeleting(null);
          }}
        />
      ) : null}
    </>
  );
}
