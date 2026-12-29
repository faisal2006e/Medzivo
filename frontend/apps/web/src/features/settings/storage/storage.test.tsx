import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import type { FileStoreDto, SaveFileStoreRequest, ClinicStorageDto } from '../types';
import StorageSettingsPage from './StorageSettingsPage';

/** Settings → Storage against MSW (docs/26 §5): where the clinic's files are, and a bucket of its own. */

const EDITOR = [P.Settings.View, P.Settings.Update];

const PLATFORM: ClinicStorageDto = {
  place: 'platform',
  platformName: 'Medzivo AWS',
  platformLocation: 'medicore-prod/customers/demo',
  own: null,
  filesOnServer: 12,
};

const OWN: FileStoreDto = {
  id: 1,
  kind: 's3Compatible',
  serviceUrl: 'https://minio.clinic.test',
  region: null,
  bucket: 'clinic-files',
  folder: 'pos',
  forcePathStyle: true,
  keyId: 'clinic-key',
  hasSecret: true,
  files: 3,
  lastTestedAt: '2026-09-16T10:00:00Z',
  lastTestOk: true,
  lastTestMessage:
    'Wrote, read back and removed a file in clinic-files on https://minio.clinic.test.',
  rowVersion: 'AAAAAAAAE00=',
};

function renderStorage(permissions = EDITOR) {
  return renderRoutes([{ path: '/settings/storage', element: <StorageSettingsPage /> }], {
    initialEntries: ['/settings/storage'],
    auth: fakeAuth(makeUser({ permissions })),
  });
}

describe('settings → storage', () => {
  it('says where the files are kept, and uses a bucket of the clinic’s own once the server has checked it', async () => {
    const user = userEvent.setup();
    const saves: SaveFileStoreRequest[] = [];
    server.use(
      mswHttp.get(apiPath('/settings/storage'), () => ok(PLATFORM)),
      mswHttp.put(apiPath('/settings/storage'), async ({ request }) => {
        saves.push((await request.json()) as SaveFileStoreRequest);
        return saves.length === 1
          ? fail(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', {
              fields: {
                bucket: [
                  'Medzivo could not keep a file in this bucket: The keys may not do this. They need s3:PutObject on arn:aws:s3:::clinic-files/pos/*.',
                ],
              },
            })
          : ok({ ...PLATFORM, place: 'own', own: { ...OWN, files: 0 } });
      }),
    );
    renderStorage();

    expect(await screen.findByText('Kept in Medzivo’s storage, Medzivo AWS')).toBeInTheDocument();
    expect(screen.getByText('medicore-prod/customers/demo')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('12 files are still on this server.');

    await user.click(screen.getByRole('button', { name: 'Use my own bucket' }));
    await user.click(screen.getByRole('combobox', { name: /^Service/ }));
    await user.click(await screen.findByRole('option', { name: /S3-compatible/ }));
    await user.type(screen.getByLabelText(/^Service address/), 'https://minio.clinic.test/');
    await user.type(screen.getByLabelText(/^Bucket(?! name)/), 'clinic-files');
    await user.type(screen.getByLabelText(/^Folder/), 'pos');
    await user.click(screen.getByRole('button', { name: 'Check and use it' }));

    // Its own keys, always: this server's credentials are Medzivo's.
    expect(await screen.findByText('Enter the access key ID for your bucket.')).toBeInTheDocument();
    expect(saves).toHaveLength(0);

    await user.type(screen.getByLabelText(/^Access key ID/), 'clinic-key');
    await user.type(screen.getByLabelText(/^Secret access key/), 'test-only-clinic-secret');
    await user.click(screen.getByRole('button', { name: 'Check and use it' }));
    expect(
      await screen.findByText(
        /Medzivo could not keep a file in this bucket: The keys may not do this/,
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Check and use it' }));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).toEqual({
      kind: 's3Compatible',
      serviceUrl: 'https://minio.clinic.test',
      region: null,
      bucket: 'clinic-files',
      folder: 'pos',
      forcePathStyle: true,
      keyId: 'clinic-key',
      secret: 'test-only-clinic-secret',
      rowVersion: null,
    });
    expect(await screen.findByText('Kept in your own bucket')).toBeInTheDocument();
    expect(
      (await screen.findAllByText('New files now go to your own bucket.')).length,
    ).toBeGreaterThan(0);
  });

  it('keeps where a bucket holding files points, and hands new files back when the clinic stops using it', async () => {
    const user = userEvent.setup();
    let current: ClinicStorageDto = { ...PLATFORM, place: 'own', own: OWN, filesOnServer: 0 };
    let stopped = false;
    server.use(
      mswHttp.get(apiPath('/settings/storage'), () => ok(current)),
      mswHttp.delete(apiPath('/settings/storage'), () => {
        stopped = true;
        current = { ...PLATFORM, filesOnServer: 0 };
        return ok(current);
      }),
    );
    renderStorage();

    expect(await screen.findByText('Kept in your own bucket')).toBeInTheDocument();
    expect(screen.getByText('3 files')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByText('Files are kept in this bucket')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Bucket(?! name)/)).toBeDisabled();
    expect(screen.getByLabelText(/^Secret access key/)).toHaveAttribute(
      'placeholder',
      'Saved. Leave empty to keep it.',
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Stop using it' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Stop using your own bucket?' });
    await user.click(within(confirm).getByRole('button', { name: 'Stop using it' }));
    await waitFor(() => expect(stopped).toBe(true));
    expect(await screen.findByText('Kept in Medzivo’s storage, Medzivo AWS')).toBeInTheDocument();
  });

  it('is read only without Settings.Update', async () => {
    server.use(
      mswHttp.get(apiPath('/settings/storage'), () =>
        ok({ ...PLATFORM, place: 'own', own: OWN, filesOnServer: 0 }),
      ),
    );
    renderStorage([P.Settings.View]);
    expect(
      await screen.findByText('Your role can see these settings but not change them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop using it' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('waits for a check before the bucket is changed, and gives the focus on', async () => {
    const user = userEvent.setup();
    let current: ClinicStorageDto = { ...PLATFORM, place: 'own', own: OWN, filesOnServer: 0 };
    let answer: (() => void) | undefined;
    const saves: SaveFileStoreRequest[] = [];
    server.use(
      mswHttp.get(apiPath('/settings/storage'), () => ok(current)),
      // A check is written down with the bucket, so its version changes.
      mswHttp.post(apiPath('/settings/storage/test'), async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        current = { ...current, own: { ...OWN, rowVersion: 'AAAAAAAAE99=' } };
        return ok({ ok: true, message: 'It works.' });
      }),
      mswHttp.put(apiPath('/settings/storage'), async ({ request }) => {
        saves.push((await request.json()) as SaveFileStoreRequest);
        return ok(current);
      }),
    );
    renderStorage();

    await user.click(await screen.findByRole('button', { name: 'Check' }));
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop using it' })).toBeDisabled();
    await waitFor(() => {
      answer?.();
      expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled();
    });

    await user.click(screen.getByRole('button', { name: 'Change' }));
    // Its first fields cannot change while it holds files: the form starts at the words that say so.
    expect(screen.getByRole('form', { name: 'Change your bucket' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Check and save' }));
    await waitFor(() => expect(saves[0]).toMatchObject({ rowVersion: 'AAAAAAAAE99=' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus());
  });

  it('says that somebody else changed the bucket, and opens the form again on theirs', async () => {
    const user = userEvent.setup();
    let current: ClinicStorageDto = { ...PLATFORM, place: 'own', own: OWN, filesOnServer: 0 };
    const saves: SaveFileStoreRequest[] = [];
    server.use(
      mswHttp.get(apiPath('/settings/storage'), () => ok(current)),
      mswHttp.put(apiPath('/settings/storage'), async ({ request }) => {
        saves.push((await request.json()) as SaveFileStoreRequest);
        return fail(409, 'CONCURRENCY_CONFLICT', 'Somebody else changed this.');
      }),
    );
    renderStorage();

    await user.click(await screen.findByRole('button', { name: 'Change' }));
    await user.type(screen.getByLabelText(/^Region/), 'auto');
    current = { ...current, own: { ...OWN, keyId: 'their-key', rowVersion: 'AAAAAAAAF20=' } };
    await user.click(screen.getByRole('button', { name: 'Check and save' }));

    expect(await screen.findByText('Somebody else changed this meanwhile')).toBeInTheDocument();
    expect(saves[0]).toMatchObject({ rowVersion: OWN.rowVersion });
    expect(screen.getByLabelText(/^Region/)).toHaveValue('auto');

    await user.click(screen.getByRole('button', { name: 'Load the latest' }));
    await waitFor(() => expect(screen.getByLabelText(/^Access key ID/)).toHaveValue('their-key'));
    await user.click(screen.getByRole('button', { name: 'Check and save' }));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).toMatchObject({ rowVersion: 'AAAAAAAAF20=' });
  });
});
