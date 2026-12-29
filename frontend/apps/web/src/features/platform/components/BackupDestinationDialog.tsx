import { useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import {
  FormInput,
  FormSelect,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Notice } from '@/components/ui/Notice';
import { useToast } from '@/components/ui/toast';
import { platformApi, platformKeys } from '../api';
import type { BackupDestinationDto, BackupProvider, SaveBackupDestinationRequest } from '../types';
import { SecretValue } from './PlatformBits';
import { useSaveFailure } from './useSaveFailure';

/** The server's rules (SaveBackupDestinationRequestValidator), checked here first for a quicker answer. */
const FOLDER = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const DEFAULT_FOLDER = 'medicore-backups';
const PROVIDERS: BackupProvider[] = ['storageConnector', 'googleDrive', 'oneDrive'];

interface DestinationValues {
  provider: BackupProvider;
  name: string;
  folder: string;
  deleteAfterDays: string;
  connectorId: string;
  keyId: string;
  secret: string;
}

/** Where Google and Microsoft send the operator back: the address to register with the app. */
export function oauthRedirectUri(origin = window.location.origin): string {
  return `${origin}/api/platform/backups/oauth/callback`;
}

/**
 * Adding or changing a destination (docs/25 §5). A bucket is one of File storage's connectors — its
 * keys are the connector's; a Google Drive or OneDrive takes the client ID and secret of the app
 * registered for it, and is connected to an account afterwards. A saved secret is never sent back:
 * left empty, it is kept.
 */
export function BackupDestinationDialog({
  destination,
  onClose,
}: {
  destination: BackupDestinationDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const formId = useId();
  const saveFailure = useSaveFailure();
  const [failure, setFailure] = useState<string | null>(null);
  const connectors = useQuery({
    queryKey: platformKeys.storage(),
    queryFn: ({ signal }) => platformApi.storageConnectors(signal),
  });

  const schema = useMemo(() => {
    const v = createValidators(t);
    const optional = (max: number) => v.optionalText(max);
    return z
      .object({
        provider: z.enum(['storageConnector', 'googleDrive', 'oneDrive']),
        name: v.requiredText(80),
        folder: optional(200).refine((value) => {
          const trimmed = value.replace(/^\/+|\/+$/g, '');
          return (
            trimmed === '' ||
            (FOLDER.test(trimmed) &&
              !trimmed.split('/').some((part) => part === '.' || part === '..'))
          );
        }, t('platform.backups.form.folderInvalid')),
        deleteAfterDays: z
          .string()
          .trim()
          .refine(
            (value) => /^\d+$/.test(value) && Number(value) <= 3650,
            t('validation.wholeBetween', { min: 0, max: 3650 }),
          ),
        connectorId: z.string(),
        keyId: optional(256),
        secret: z.string().max(1024, t('validation.maxLength', { count: 1024 })),
      })
      .superRefine((values, ctx) => {
        const issue = (path: keyof DestinationValues, message: string) =>
          ctx.addIssue({ code: 'custom', path: [path], message });
        const keyId = values.keyId.trim();
        const secret = values.secret.trim();
        // A saved secret stays only while the key or client it belongs to stays.
        const secretKept = destination?.hasSecret === true && destination.keyId === keyId;

        if (values.provider === 'storageConnector') {
          if (values.connectorId === '')
            issue('connectorId', t('platform.backups.form.connectorRequired'));
          return;
        }

        if (keyId === '') issue('keyId', t('platform.backups.form.clientIdRequired'));
        else if (secret === '' && !secretKept)
          issue('secret', t('platform.backups.form.clientSecretRequired'));
      });
  }, [t, destination]);

  const form = useForm<DestinationValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      provider: destination?.provider ?? 'storageConnector',
      name: destination?.name ?? '',
      folder: destination?.folder ?? DEFAULT_FOLDER,
      deleteAfterDays: String(destination?.deleteAfterDays ?? 0),
      connectorId: destination?.connectorId ? String(destination.connectorId) : '',
      keyId: destination?.keyId ?? '',
      secret: '',
    },
  });
  const applyServerErrors = useServerErrors(form);
  const [provider, connectorId, folder, keyId] = useWatch({
    control: form.control,
    name: ['provider', 'connectorId', 'folder', 'keyId'],
  });
  const oauth = provider !== 'storageConnector';
  // Switched-off connectors take no new backups; the one a destination already names still shows.
  const choices = (connectors.data ?? []).filter(
    (c) => c.isEnabled || c.id === destination?.connectorId,
  );
  const chosen = choices.find((c) => String(c.id) === connectorId) ?? null;
  const secretKept = destination?.hasSecret === true && destination.keyId === keyId.trim();
  const shownFolder = folder.trim().replace(/^\/+|\/+$/g, '') || DEFAULT_FOLDER;
  const connectedWillEnd =
    destination !== null && oauth && destination.ready && destination.keyId !== keyId.trim();

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    const bucket = values.provider === 'storageConnector';
    const body: SaveBackupDestinationRequest = {
      name: values.name.trim(),
      provider: values.provider,
      folder: blankToNull(values.folder),
      deleteAfterDays: Number(values.deleteAfterDays),
      connectorId: bucket && values.connectorId ? Number(values.connectorId) : null,
      keyId: bucket ? null : blankToNull(values.keyId),
      secret: bucket ? null : blankToNull(values.secret),
      rowVersion: destination?.rowVersion ?? null,
    };
    try {
      if (destination) await platformApi.updateBackupDestination(destination.id, body);
      else await platformApi.createBackupDestination(body);
      await queryClient.invalidateQueries({ queryKey: platformKeys.backups() });
      toast.success(
        destination ? t('platform.backups.form.saved') : t('platform.backups.form.created'),
      );
      onClose();
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(saveFailure(caught));
    }
  });

  const providerName = t(`platform.backups.destinations.providers.${provider}`);

  return (
    <Dialog
      title={
        destination
          ? t('platform.backups.form.editTitle', { name: destination.name })
          : t('platform.backups.form.newTitle')
      }
      onClose={onClose}
      wide
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={form.formState.isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={form.formState.isSubmitting}>
            {destination ? t('common.saveChanges') : t('platform.backups.form.newTitle')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        autoComplete="off"
        onSubmit={(event) => {
          event.stopPropagation();
          void onSubmit(event);
        }}
        className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2"
      >
        <FormSelect
          control={form.control}
          name="provider"
          label={t('platform.backups.form.provider')}
          required
          disabled={destination !== null}
          options={PROVIDERS.map((value) => ({
            value,
            label: t(`platform.backups.destinations.providers.${value}`),
          }))}
        />
        <FormInput
          control={form.control}
          name="name"
          label={t('platform.backups.form.name')}
          hint={t('platform.backups.form.nameHint')}
          required
        />

        {oauth ? (
          <div className="space-y-2.5 border-y border-rule py-4 text-sm text-graphite-700 sm:col-span-full">
            <ol className="list-decimal space-y-2.5 ps-5 marker:text-graphite-500">
              <li>
                <p className="mb-1.5">
                  {t('platform.backups.form.oauthRegister', { provider: providerName })}
                </p>
                <SecretValue
                  value={oauthRedirectUri()}
                  label={t('platform.backups.form.redirectUri')}
                />
              </li>
              <li>{t('platform.backups.form.oauthPaste')}</li>
              <li>{t('platform.backups.form.oauthConnect')}</li>
            </ol>
            <p className="text-graphite-500">
              {provider === 'googleDrive'
                ? t('platform.backups.form.googleScope')
                : t('platform.backups.form.oneDriveScope')}
            </p>
          </div>
        ) : null}

        {!oauth ? (
          <FormSelect
            control={form.control}
            name="connectorId"
            label={t('platform.backups.form.connector')}
            hint={t('platform.backups.form.connectorHint')}
            required
            wide
            loading={connectors.isLoading}
            placeholder={
              connectors.data && choices.length === 0
                ? t('platform.backups.form.connectorNone')
                : undefined
            }
            options={choices.map((c) => ({
              value: String(c.id),
              label: c.name,
              hint: c.bucket,
            }))}
          />
        ) : (
          <>
            <FormInput
              control={form.control}
              name="keyId"
              label={t('platform.backups.form.clientId')}
              required
              spellCheck={false}
            />
            <FormInput
              control={form.control}
              name="secret"
              label={t('platform.backups.form.clientSecret')}
              type="password"
              autoComplete="new-password"
              placeholder={secretKept ? t('platform.backups.form.secretSaved') : undefined}
              hint={t('platform.backups.form.secretHint')}
              required={!secretKept}
            />
          </>
        )}
        {connectedWillEnd ? (
          <div className="sm:col-span-full">
            <Notice tone="flag" title={t('platform.backups.form.clientChanged')} />
          </div>
        ) : null}

        <FormInput
          control={form.control}
          name="folder"
          label={t('platform.backups.form.folder')}
          hint={t('platform.backups.form.folderHint', { folder: shownFolder })}
          spellCheck={false}
        />
        <FormInput
          control={form.control}
          name="deleteAfterDays"
          label={t('platform.backups.form.deleteAfterDays')}
          hint={
            oauth
              ? t('platform.backups.form.deleteAfterDaysHint')
              : t('platform.backups.form.s3DeleteHint')
          }
          inputMode="numeric"
          className="max-w-28"
        />

        {!oauth ? (
          <p className="text-sm break-words text-graphite-600 sm:col-span-full">
            {t('platform.backups.form.s3Permissions', {
              bucket: chosen?.bucket ?? t('platform.backups.form.bucket').toLowerCase(),
              folder: shownFolder,
            })}
          </p>
        ) : null}

        {failure ? (
          <div className="sm:col-span-full">
            <Notice tone="strike" live="alert" title={failure} />
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
