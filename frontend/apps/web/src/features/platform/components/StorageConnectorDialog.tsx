import { useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import {
  FormCheckbox,
  FormInput,
  FormSelect,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Disclosure } from '@/components/ui/Disclosure';
import { FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { useToast } from '@/components/ui/toast';
import {
  ANY_REGION,
  AWS_REGION,
  BUCKET_NAME,
  normaliseFolder,
  normaliseServiceUrl,
} from '@/utils/objectStorage';
import { platformApi, platformKeys } from '../api';
import type { ObjectStorageKind, SaveStorageConnectorRequest, StorageConnectorDto } from '../types';
import { useSaveFailure } from './useSaveFailure';

const KINDS: ObjectStorageKind[] = ['awsS3', 's3Compatible'];
const DEFAULT_ROOT_FOLDER = 'customers';

interface ConnectorValues {
  kind: ObjectStorageKind;
  name: string;
  bucket: string;
  region: string;
  serviceUrl: string;
  forcePathStyle: boolean;
  rootFolder: string;
  keyId: string;
  secret: string;
}

/**
 * Adding or changing a storage connector (docs/26 §2): AWS S3, or MinIO and the other services that
 * speak its API at an address of their own. Saving writes a small file where a clinic's picture would
 * go and reads it back — a bucket that refuses is refused here, with why. A saved secret is never
 * sent back: left empty, it is kept. Once files or backups are kept on it, where it points is fixed.
 */
export function StorageConnectorDialog({
  connector,
  onClose,
}: {
  connector: StorageConnectorDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const formId = useId();
  const saveFailure = useSaveFailure();
  const [failure, setFailure] = useState<string | null>(null);
  const locked = connector?.inUse === true;

  const schema = useMemo(() => {
    const v = createValidators(t);
    return z
      .object({
        kind: z.enum(['awsS3', 's3Compatible']),
        name: v.requiredText(80),
        bucket: v.requiredText(63),
        region: v.optionalText(40),
        serviceUrl: v.optionalText(300),
        forcePathStyle: z.boolean(),
        rootFolder: z.string().max(100, t('validation.maxLength', { count: 100 })),
        keyId: v.optionalText(256),
        secret: z.string().max(1024, t('validation.maxLength', { count: 1024 })),
      })
      .superRefine((values, ctx) => {
        const issue = (path: keyof ConnectorValues, message: string) =>
          ctx.addIssue({ code: 'custom', path: [path], message });
        if (!BUCKET_NAME.test(values.bucket.trim().toLowerCase()))
          issue('bucket', t('platform.storage.form.bucketInvalid'));
        if (!normaliseFolder(values.rootFolder))
          issue('rootFolder', t('platform.storage.form.rootFolderInvalid'));

        const region = values.region.trim();
        const keyId = values.keyId.trim();
        if (values.kind === 'awsS3') {
          if (region !== '' && !AWS_REGION.test(region))
            issue('region', t('platform.storage.form.regionInvalid'));
        } else {
          if (values.serviceUrl.trim() === '')
            issue('serviceUrl', t('platform.storage.form.serviceUrlRequired'));
          else if (!normaliseServiceUrl(values.serviceUrl))
            issue('serviceUrl', t('platform.storage.form.serviceUrlInvalid'));
          if (region !== '' && !ANY_REGION.test(region))
            issue('region', t('platform.storage.form.anyRegionInvalid'));
          if (keyId === '') issue('keyId', t('platform.storage.form.keyIdRequired'));
        }

        // A saved secret stays only while the key it belongs to stays.
        const secretKept = connector?.hasSecret === true && connector.keyId === keyId;
        if (keyId !== '' && values.secret.trim() === '' && !secretKept)
          issue('secret', t('platform.storage.form.secretRequired'));
      });
  }, [t, connector]);

  const form = useForm<ConnectorValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      kind: connector?.kind ?? 'awsS3',
      name: connector?.name ?? '',
      bucket: connector?.bucket ?? '',
      region: connector?.region ?? '',
      serviceUrl: connector?.serviceUrl ?? '',
      forcePathStyle: connector?.forcePathStyle ?? true,
      rootFolder: connector?.rootFolder ?? DEFAULT_ROOT_FOLDER,
      keyId: connector?.keyId ?? '',
      secret: '',
    },
  });
  const applyServerErrors = useServerErrors(form);
  const [kind, bucket, rootFolder, keyId] = useWatch({
    control: form.control,
    name: ['kind', 'bucket', 'rootFolder', 'keyId'],
  });
  const aws = kind === 'awsS3';
  const secretKept = connector?.hasSecret === true && connector.keyId === keyId.trim();
  const shownBucket =
    bucket.trim().toLowerCase() || t('platform.storage.form.bucket').toLowerCase();
  const shownRoot = normaliseFolder(rootFolder) || DEFAULT_ROOT_FOLDER;

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    const body: SaveStorageConnectorRequest = {
      name: values.name.trim(),
      kind: values.kind,
      serviceUrl: aws ? null : normaliseServiceUrl(values.serviceUrl),
      region: blankToNull(values.region),
      bucket: values.bucket.trim().toLowerCase(),
      rootFolder: normaliseFolder(values.rootFolder) ?? DEFAULT_ROOT_FOLDER,
      forcePathStyle: aws ? false : values.forcePathStyle,
      keyId: blankToNull(values.keyId),
      secret: blankToNull(values.secret),
      rowVersion: connector?.rowVersion ?? null,
    };
    try {
      const saved = connector
        ? await platformApi.updateStorageConnector(connector.id, body)
        : await platformApi.createStorageConnector(body);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: platformKeys.storage() }),
        queryClient.invalidateQueries({ queryKey: platformKeys.backups() }),
      ]);
      toast.success(
        connector
          ? t('platform.storage.form.saved')
          : saved.isDefault
            ? t('platform.storage.form.createdDefault', { name: saved.name })
            : t('platform.storage.form.created'),
      );
      onClose();
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(saveFailure(caught));
    }
  });

  return (
    <Dialog
      title={
        connector
          ? t('platform.storage.form.editTitle', { name: connector.name })
          : t('platform.storage.form.newTitle')
      }
      description={t('platform.storage.form.checkedOnSave')}
      onClose={onClose}
      wide
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={form.formState.isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={form.formState.isSubmitting}>
            {form.formState.isSubmitting
              ? t('platform.storage.form.checking')
              : connector
                ? t('common.saveChanges')
                : t('platform.storage.form.newTitle')}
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
      >
        {locked ? (
          <Notice title={t('platform.storage.form.lockedTitle')} className="mb-6">
            {t('platform.storage.form.lockedBody')}
          </Notice>
        ) : null}

        <FormSection title={t('platform.storage.form.serviceTitle')}>
          <FormSelect
            control={form.control}
            name="kind"
            label={t('platform.storage.form.kind')}
            required
            disabled={locked}
            options={KINDS.map((value) => ({
              value,
              label: t(`platform.storage.kinds.${value}`),
            }))}
          />
          <FormInput
            control={form.control}
            name="name"
            label={t('platform.storage.form.name')}
            hint={t('platform.storage.form.nameHint')}
            required
          />
          {!aws ? (
            <>
              <FormInput
                control={form.control}
                name="serviceUrl"
                label={t('platform.storage.form.serviceUrl')}
                hint={t('platform.storage.form.serviceUrlHint')}
                type="url"
                required
                disabled={locked}
                wide
                spellCheck={false}
              />
              <FormCheckbox
                control={form.control}
                name="forcePathStyle"
                label={t('platform.storage.form.forcePathStyle')}
                hint={t('platform.storage.form.forcePathStyleHint')}
                disabled={locked}
                wide
              />
            </>
          ) : null}
        </FormSection>

        <FormSection title={t('platform.storage.form.bucketTitle')}>
          <FormInput
            control={form.control}
            name="bucket"
            label={t('platform.storage.form.bucket')}
            hint={t('platform.storage.form.bucketHint')}
            required
            disabled={locked}
            spellCheck={false}
          />
          <FormInput
            control={form.control}
            name="region"
            label={t('platform.storage.form.region')}
            hint={
              aws ? t('platform.storage.form.regionHint') : t('platform.storage.form.anyRegionHint')
            }
            className="max-w-44"
            spellCheck={false}
          />
          <FormInput
            control={form.control}
            name="rootFolder"
            label={t('platform.storage.form.rootFolder')}
            hint={t('platform.storage.form.rootFolderHint', {
              bucket: shownBucket,
              folder: shownRoot,
            })}
            required
            disabled={locked}
            wide
            className="max-w-xs"
            spellCheck={false}
          />
        </FormSection>

        <FormSection title={t('platform.storage.form.accessTitle')}>
          <FormInput
            control={form.control}
            name="keyId"
            label={t('platform.storage.form.keyId')}
            hint={aws ? t('platform.storage.form.keyIdHint') : undefined}
            required={!aws}
            spellCheck={false}
          />
          <FormInput
            control={form.control}
            name="secret"
            label={t('platform.storage.form.secret')}
            type="password"
            autoComplete="new-password"
            placeholder={secretKept ? t('platform.storage.form.secretSaved') : undefined}
            hint={t('platform.storage.form.secretHint')}
            required={keyId.trim() !== '' && !secretKept}
          />
          <Disclosure
            className="col-span-full text-sm text-graphite-600"
            summary={t('platform.storage.form.permissionsTitle')}
          >
            <ul className="mt-2 space-y-1 break-words">
              {(
                [
                  ['s3:PutObject, s3:GetObject, s3:DeleteObject', `${shownBucket}/${shownRoot}/*`],
                  ['s3:PutObject, s3:GetObject', `${shownBucket}/backups/*`],
                  ['s3:ListBucket', shownBucket],
                ] as const
              ).map(([actions, place]) => (
                <li key={place}>{t('platform.storage.form.permission', { actions, place })}</li>
              ))}
            </ul>
            <p className="mt-2">{t('platform.storage.form.listBucketWhy')}</p>
          </Disclosure>
        </FormSection>

        {failure ? <Notice tone="strike" live="alert" title={failure} /> : null}
      </form>
    </Dialog>
  );
}
