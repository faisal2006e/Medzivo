import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { toApiError } from '@/api/client';
import { useHost } from '@/app/host';
import {
  ConflictNotice,
  FormActions,
  FormCheckbox,
  FormInput,
  FormSelect,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DetailItem } from '@/components/ui/DetailItem';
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
import {
  ANY_REGION,
  AWS_REGION,
  BUCKET_NAME,
  normaliseFolder,
  normaliseServiceUrl,
} from '@/utils/objectStorage';
import {
  useSaveClinicStorage,
  useClinicStorage,
  useStopClinicStorage,
  useTestClinicStorage,
} from '../api';
import type {
  FileStoreDto,
  ObjectStorageKind,
  SaveFileStoreRequest,
  ClinicStorageDto,
  StorageTestResultDto,
} from '../types';

const KINDS: ObjectStorageKind[] = ['awsS3', 's3Compatible'];

/**
 * `/settings/storage` (Settings.View; changes with Settings.Update): where the clinic's pictures, logo
 * and documents are kept (docs/26 §5): this server, Medzivo's storage, or a bucket of the clinic's own,
 * checked before it is used, so a mistyped key never stops a picture being saved. Stopping hands new
 * files back to Medzivo's storage; the ones already in the clinic's bucket stay there and are still found.
 */
export default function StorageSettingsPage() {
  const { t } = useTranslation();
  const storage = useClinicStorage();

  const header = <PageHeader title={t('settings.storage.title')} />;

  if (storage.isLoadingError) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState
          error={storage.error}
          title={t('settings.form.loadFailed')}
          onRetry={() => void storage.refetch()}
          retrying={storage.isFetching}
        />
      </div>
    );
  }
  if (!storage.data) {
    return (
      <div className="space-y-6" aria-busy="true">
        {header}
        <FormSkeleton rows={4} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}
      <Loaded
        storage={storage.data}
        reload={async () => (await storage.refetch({ throwOnError: true })).data?.own ?? null}
      />
    </div>
  );
}

function Loaded({
  storage,
  reload,
}: {
  storage: ClinicStorageDto;
  /** Reads the clinic's bucket again, as it is saved now. */
  reload: () => Promise<FileStoreDto | null>;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const editable = can(P.Settings.Update);
  const host = useHost();
  const report = useErrorReporter();
  const format = useFormat();
  // The bucket as it was when Change was pressed: what is saved is checked against that version, so
  // a change somebody else made meanwhile is said, not written over.
  const [editing, setEditing] = useState<{ store: FileStoreDto | null; opened: number } | null>(
    null,
  );
  const own = storage.own;
  const edit = (store: FileStoreDto | null) =>
    setEditing((before) => ({ store, opened: (before?.opened ?? 0) + 1 }));

  // The bucket and its form take each other's place, and whatever had the focus goes with them: it
  // is given to the button that stands there now.
  const opener = useRef<HTMLButtonElement>(null);
  const showing = editing ? 'form' : own ? 'bucket' : 'none';
  const showed = useRef(showing);
  useEffect(() => {
    if (showed.current === showing) return;
    showed.current = showing;
    if (document.activeElement === document.body) opener.current?.focus();
  }, [showing]);

  return (
    <div className="max-w-4xl">
      {!editable ? (
        <Notice tone="neutral" className="mb-6">
          {t('settings.form.readOnly')}
        </Notice>
      ) : null}

      <div>
        <FormSection
          title={t('settings.storage.whereTitle')}
          hint={t('settings.storage.subtitle')}
          cols={1}
        >
          <div className="space-y-1.5 text-sm text-pretty text-graphite-600">
            <p className="text-base font-medium text-ink">
              {storage.place === 'own'
                ? t('settings.storage.placeOwn')
                : storage.place !== 'platform'
                  ? t('settings.storage.placeServer')
                  : storage.platformName
                    ? t('settings.storage.placePlatform', { name: storage.platformName })
                    : t('settings.storage.placePlatformUnnamed')}
            </p>
            {storage.place === 'platform' && storage.platformLocation ? (
              <p className="font-mono break-all">{storage.platformLocation}</p>
            ) : null}
            {storage.place === 'server' ? (
              <p>
                {/* Only who runs the server can see to its backups. */}
                {host.mode === 'multi' ? null : `${t('settings.storage.serverBackup')} `}
                {t('settings.storage.serverHint')}
              </p>
            ) : null}
            {storage.filesOnServer > 0 && storage.place !== 'server' ? (
              <output className="block">
                {t('settings.storage.moving', {
                  count: storage.filesOnServer,
                  number: format.number(storage.filesOnServer),
                })}
              </output>
            ) : null}
          </div>
        </FormSection>

        {editing ? null : own ? (
          <OwnBucket
            store={own}
            platformName={storage.platformName}
            editable={editable}
            opener={opener}
            onEdit={() => edit(own)}
          />
        ) : (
          <FormSection
            title={t('settings.storage.ownTitle')}
            hint={t('settings.storage.ownIntro')}
            cols={1}
          >
            <div className="space-y-3">
              <p className="text-base text-ink">{t('settings.storage.ownNone')}</p>
              {editable ? (
                <Button ref={opener} onClick={() => edit(null)}>
                  {t('settings.storage.useOwn')}
                </Button>
              ) : null}
            </div>
          </FormSection>
        )}
      </div>

      {editing ? (
        <OwnBucketForm
          key={editing.opened}
          store={editing.store}
          onServer={storage.place === 'server'}
          onDone={() => setEditing(null)}
          onLoadLatest={async () => {
            try {
              edit(await reload());
            } catch (caught) {
              report(caught);
            }
          }}
        />
      ) : null}
    </div>
  );
}

function OwnBucket({
  store,
  platformName,
  editable,
  opener,
  onEdit,
}: {
  store: FileStoreDto;
  /** Medzivo's own storage, where new files go once this bucket is no longer used; null when there is none. */
  platformName: string | null;
  editable: boolean;
  /** On the button that opens the form. */
  opener: Ref<HTMLButtonElement>;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const test = useTestClinicStorage();
  const stop = useStopClinicStorage();
  const [result, setResult] = useState<StorageTestResultDto | null>(null);
  const [stopping, setStopping] = useState(false);
  const tested =
    result ??
    (store.lastTestOk === null || store.lastTestMessage === null
      ? null
      : { ok: store.lastTestOk, message: store.lastTestMessage });

  return (
    <FormSection
      title={t('settings.storage.ownTitle')}
      hint={t('settings.storage.ownHint')}
      cols={1}
    >
      <dl className="grid gap-x-5 gap-y-4 @lg:grid-cols-2">
        <DetailItem label={t('settings.storage.fields.kind')}>
          {t(`settings.storage.kinds.${store.kind}`)}
          {store.kind === 'awsS3' ? (
            store.region ? (
              `, ${store.region}`
            ) : null
          ) : (
            <span className="block font-mono text-sm break-all">{store.serviceUrl}</span>
          )}
        </DetailItem>
        <DetailItem label={t('settings.storage.fields.bucket')}>
          <span className="font-mono text-sm break-all">
            {store.folder ? `${store.bucket}/${store.folder}` : store.bucket}
          </span>
        </DetailItem>
        <DetailItem label={t('settings.storage.fields.keyId')}>
          <span className="font-mono text-sm break-all">{store.keyId}</span>
        </DetailItem>
        <DetailItem label={t('settings.storage.fields.files')}>
          <span className="tabular-nums">
            {t('settings.storage.filesKept', {
              count: store.files,
              number: format.number(store.files),
            })}
          </span>
        </DetailItem>
        {tested ? (
          <DetailItem label={t('settings.storage.fields.lastCheck')} wide>
            <output className="block">
              <StatusDot tone={tested.ok ? 'mark' : 'strike'}>
                {t(tested.ok ? 'settings.storage.checkPassed' : 'settings.storage.checkFailed')}
                {result === null && store.lastTestedAt
                  ? `, ${format.dateTime(store.lastTestedAt)}`
                  : ''}
              </StatusDot>
              <span className="mt-0.5 block text-sm text-graphite-600">{tested.message}</span>
            </output>
          </DetailItem>
        ) : null}
      </dl>
      {editable ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            size="sm"
            busy={test.isPending}
            onClick={() =>
              test.mutate(undefined, {
                onSuccess: setResult,
                onError: (caught) => report(caught),
              })
            }
          >
            {t('settings.storage.check')}
          </Button>
          {/* A check is written down with the bucket, so its version changes: the form waits for it. */}
          <Button ref={opener} size="sm" disabled={test.isPending} onClick={onEdit}>
            {t('settings.storage.edit')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={test.isPending}
            onClick={() => setStopping(true)}
          >
            {t('settings.storage.stop')}
          </Button>
        </div>
      ) : null}
      {stopping ? (
        <ConfirmDialog
          title={t('settings.storage.stopTitle')}
          description={
            platformName ? t('settings.storage.stopBody') : t('settings.storage.stopBodyServer')
          }
          confirmLabel={t('settings.storage.stop')}
          // The same bucket can be set up again.
          destructive={false}
          pending={stop.isPending}
          onClose={() => setStopping(false)}
          onConfirm={async () => {
            try {
              await stop.mutateAsync();
              toast.success(
                platformName ? t('settings.storage.stopped') : t('settings.storage.stoppedServer'),
              );
              setStopping(false);
            } catch (caught) {
              report(caught);
            }
          }}
        />
      ) : null}
    </FormSection>
  );
}

interface OwnValues {
  kind: ObjectStorageKind;
  serviceUrl: string;
  region: string;
  bucket: string;
  folder: string;
  forcePathStyle: boolean;
  keyId: string;
  secret: string;
}

function OwnBucketForm({
  store,
  onServer,
  onDone,
  onLoadLatest,
}: {
  store: FileStoreDto | null;
  /** The clinic's files are on this server now: they move to its storage on their own. */
  onServer: boolean;
  onDone: () => void;
  /** Starts the form again from what is saved now. */
  onLoadLatest: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveClinicStorage();
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const locked = (store?.files ?? 0) > 0;
  // The form starts at its first field, or, where that cannot change, at the words that say why.
  const root = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const start = locked
      ? root.current
      : root.current?.querySelector<HTMLElement>('[role="combobox"]');
    start?.focus();
  }, [locked]);
  const title = store ? t('settings.storage.form.editTitle') : t('settings.storage.form.newTitle');

  const schema = useMemo(() => {
    const v = createValidators(t);
    return z
      .object({
        kind: z.enum(['awsS3', 's3Compatible']),
        serviceUrl: v.optionalText(300),
        region: v.optionalText(40),
        bucket: v.requiredText(63),
        folder: z.string().max(100, t('validation.maxLength', { count: 100 })),
        forcePathStyle: z.boolean(),
        keyId: v.optionalText(256),
        secret: z.string().max(1024, t('validation.maxLength', { count: 1024 })),
      })
      .superRefine((values, ctx) => {
        const issue = (path: keyof OwnValues, message: string) =>
          ctx.addIssue({ code: 'custom', path: [path], message });
        if (!BUCKET_NAME.test(values.bucket.trim().toLowerCase()))
          issue('bucket', t('settings.storage.form.bucketInvalid'));
        if (normaliseFolder(values.folder) === null)
          issue('folder', t('settings.storage.form.folderInvalid'));

        const region = values.region.trim();
        const keyId = values.keyId.trim();
        if (values.kind === 'awsS3') {
          if (region !== '' && !AWS_REGION.test(region))
            issue('region', t('settings.storage.form.regionInvalid'));
        } else {
          if (values.serviceUrl.trim() === '')
            issue('serviceUrl', t('settings.storage.form.serviceUrlRequired'));
          else if (!normaliseServiceUrl(values.serviceUrl))
            issue('serviceUrl', t('settings.storage.form.serviceUrlInvalid'));
          if (region !== '' && !ANY_REGION.test(region))
            issue('region', t('settings.storage.form.anyRegionInvalid'));
        }

        // The clinic's own bucket always has its own keys: this server's credentials are Medzivo's.
        if (keyId === '') issue('keyId', t('settings.storage.form.keyIdRequired'));
        const secretKept = store?.hasSecret === true && store.keyId === keyId;
        if (keyId !== '' && values.secret.trim() === '' && !secretKept)
          issue('secret', t('settings.storage.form.secretRequired'));
      });
  }, [t, store]);

  const form = useForm<OwnValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      kind: store?.kind ?? 'awsS3',
      serviceUrl: store?.serviceUrl ?? '',
      region: store?.region ?? '',
      bucket: store?.bucket ?? '',
      folder: store?.folder ?? '',
      forcePathStyle: store?.forcePathStyle ?? true,
      keyId: store?.keyId ?? '',
      secret: '',
    },
  });
  const applyServerErrors = useServerErrors(form);
  const { isDirty, isSubmitting } = form.formState;
  useUnsavedChanges(isDirty);
  const [kind, bucket, folder, keyId] = useWatch({
    control: form.control,
    name: ['kind', 'bucket', 'folder', 'keyId'],
  });
  const aws = kind === 'awsS3';
  const secretKept = store?.hasSecret === true && store.keyId === keyId.trim();
  const shownPrefix = [
    bucket.trim().toLowerCase() || t('settings.storage.form.bucket').toLowerCase(),
    normaliseFolder(folder) || null,
  ]
    .filter(Boolean)
    .join('/');

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    setConflict(false);
    const body: SaveFileStoreRequest = {
      kind: values.kind,
      serviceUrl: aws ? null : normaliseServiceUrl(values.serviceUrl),
      region: blankToNull(values.region),
      bucket: values.bucket.trim().toLowerCase(),
      folder: normaliseFolder(values.folder) || null,
      forcePathStyle: aws ? false : values.forcePathStyle,
      keyId: blankToNull(values.keyId),
      secret: blankToNull(values.secret),
      rowVersion: store?.rowVersion ?? null,
    };
    try {
      await save.mutateAsync(body);
      toast.success(store ? t('settings.storage.form.saved') : t('settings.storage.form.using'));
      onDone();
    } catch (caught) {
      const problem = toApiError(caught);
      if (problem.code === ErrorCode.ConcurrencyConflict) setConflict(true);
      else if (!applyServerErrors(caught)) setFailure(problem.message);
    }
  });

  return (
    <form
      ref={root}
      tabIndex={-1}
      aria-label={title}
      noValidate
      autoComplete="off"
      onSubmit={(event) => void onSubmit(event)}
      className="border-t border-rule pt-6 outline-none"
    >
      {conflict ? (
        <div className="mb-6">
          <ConflictNotice onLoad={() => void onLoadLatest()} />
        </div>
      ) : null}
      <div>
        <FormSection
          title={title}
          hint={
            store
              ? undefined
              : t(onServer ? 'settings.storage.form.noteServer' : 'settings.storage.form.note')
          }
        >
          {locked ? (
            <Notice
              tone="neutral"
              title={t('settings.storage.form.lockedTitle')}
              className="col-span-full"
            >
              {t('settings.storage.form.lockedBody')}
            </Notice>
          ) : null}
          <FormSelect
            control={form.control}
            name="kind"
            label={t('settings.storage.fields.kind')}
            required
            disabled={locked}
            options={KINDS.map((value) => ({ value, label: t(`settings.storage.kinds.${value}`) }))}
          />
          {!aws ? (
            <FormInput
              control={form.control}
              name="serviceUrl"
              label={t('settings.storage.form.serviceUrl')}
              hint={locked ? undefined : t('settings.storage.form.serviceUrlHint')}
              type="url"
              required
              disabled={locked}
              spellCheck={false}
            />
          ) : (
            <FormInput
              control={form.control}
              name="region"
              label={t('settings.storage.form.region')}
              hint={t('settings.storage.form.regionHint')}
              spellCheck={false}
            />
          )}
          <FormInput
            control={form.control}
            name="bucket"
            label={t('settings.storage.fields.bucket')}
            required
            disabled={locked}
            spellCheck={false}
          />
          <FormInput
            control={form.control}
            name="folder"
            label={t('settings.storage.form.folder')}
            hint={
              locked ? undefined : t('settings.storage.form.folderHint', { prefix: shownPrefix })
            }
            disabled={locked}
            spellCheck={false}
          />
          {!aws ? (
            <>
              <FormInput
                control={form.control}
                name="region"
                label={t('settings.storage.form.region')}
                hint={t('settings.storage.form.anyRegionHint')}
                spellCheck={false}
              />
              <div className="@lg:pt-8">
                <FormCheckbox
                  control={form.control}
                  name="forcePathStyle"
                  label={t('settings.storage.form.forcePathStyle')}
                  hint={t('settings.storage.form.forcePathStyleHint')}
                  disabled={locked}
                />
              </div>
            </>
          ) : null}
        </FormSection>

        <FormSection title={t('settings.storage.form.keys')} hint={t('settings.storage.form.hint')}>
          <FormInput
            control={form.control}
            name="keyId"
            label={t('settings.storage.fields.keyId')}
            required
            spellCheck={false}
          />
          <FormInput
            control={form.control}
            name="secret"
            label={t('settings.storage.form.secret')}
            type="password"
            autoComplete="new-password"
            placeholder={secretKept ? t('settings.storage.form.secretSaved') : undefined}
            required={!secretKept}
          />
          <p className="col-span-full text-sm text-pretty text-graphite-600">
            {t('settings.storage.form.permissions', { prefix: shownPrefix })}
          </p>
          <p className="col-span-full text-sm text-pretty text-graphite-600">
            {t('settings.storage.form.checkedOnSave')}
          </p>
          {failure ? (
            <Notice tone="strike" live="alert" title={failure} className="col-span-full" />
          ) : null}
        </FormSection>
      </div>

      <FormActions
        state={isDirty ? 'unsaved' : null}
        note={isSubmitting ? t('settings.storage.form.checking') : undefined}
      >
        <Button onClick={onDone} disabled={isSubmitting}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" busy={isSubmitting}>
          {store ? t('settings.storage.form.save') : t('settings.storage.form.use')}
        </Button>
      </FormActions>
    </form>
  );
}
