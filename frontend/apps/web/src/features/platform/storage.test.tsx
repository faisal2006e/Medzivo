import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { HostContext } from '@/app/host';
import { ToastProvider } from '@/components/ui/toast';
import { createTestQueryClient } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { setPlatformToken } from './api';
import { platformRoutes, SessionGate } from './PlatformApp';
import { PlatformAuthProvider } from './PlatformAuth';
import type { PlatformUserDto, StorageConnectorDto } from './types';

/**
 * The admin portal's File storage against MSW (docs/26 §2): adding a bucket — checked by the server
 * before it is saved — the default new files go to, switching one off, and what stays fixed once
 * files are kept in it.
 */

const SLOW = { timeout: 10_000 };
const at = (path: string) => apiPath(`/platform${path}`);

const OWNER: PlatformUserDto = {
  id: 1,
  email: 'owner@medicore.test',
  fullName: 'Olivia Owner',
  isActive: true,
  mustChangePassword: false,
  hasAuthenticator: true,
  lastLoginAt: '2026-09-15T09:00:00.000Z',
  createdAt: '2026-09-01T10:00:00.000Z',
};

const AWS: StorageConnectorDto = {
  id: 1,
  name: 'Medzivo AWS',
  kind: 'awsS3',
  serviceUrl: null,
  region: 'eu-west-2',
  bucket: 'medicore-prod',
  rootFolder: 'customers',
  forcePathStyle: false,
  keyId: 'AKIAEXAMPLEKEY',
  hasSecret: true,
  isDefault: true,
  isEnabled: true,
  clinics: 3,
  inUse: true,
  lastTestedAt: '2026-09-16T10:00:00Z',
  lastTestOk: true,
  lastTestMessage: 'Wrote, read back and removed a file in medicore-prod on AWS S3 (eu-west-2).',
  rowVersion: 'AAAAAAAAD00=',
};

const MINIO: StorageConnectorDto = {
  ...AWS,
  id: 2,
  name: 'Office MinIO',
  kind: 's3Compatible',
  serviceUrl: 'http://10.0.0.5:9000',
  region: null,
  bucket: 'clinic-files',
  forcePathStyle: true,
  keyId: 'minio-key',
  isDefault: false,
  clinics: 0,
  inUse: false,
  lastTestedAt: null,
  lastTestOk: null,
  lastTestMessage: null,
  rowVersion: 'AAAAAAAAD01=',
};

function signedIn() {
  server.use(
    mswHttp.post(at('/auth/refresh'), () =>
      ok({ accessToken: 'portal-token', expiresAt: '2026-09-16T18:00:00.000Z', user: OWNER }),
    ),
  );
}

function renderPortal(path: string) {
  const router = createMemoryRouter(platformRoutes, { initialEntries: [path] });
  render(
    <HostContext.Provider
      value={{
        mode: 'multi',
        kind: 'platform',
        baseDomain: 'medicore.test',
        clinic: null,
        authenticator: true,
      }}
    >
      <QueryClientProvider client={createTestQueryClient()}>
        <ToastProvider>
          <PlatformAuthProvider>
            <SessionGate>
              <RouterProvider router={router} />
            </SessionGate>
          </PlatformAuthProvider>
        </ToastProvider>
      </QueryClientProvider>
    </HostContext.Provider>,
  );
  return router;
}

afterEach(() => setPlatformToken(null));

const row = (name: string) =>
  screen.getAllByRole('row').find((item) => within(item).queryByText(name))!;

describe('file storage in the admin portal', () => {
  it('adds a MinIO bucket, which is refused with why until it keeps a file, then becomes the default', async () => {
    signedIn();
    const sent: unknown[] = [];
    let connectors: StorageConnectorDto[] = [];
    server.use(
      mswHttp.get(at('/storage/connectors'), () => ok(connectors)),
      mswHttp.post(at('/storage/connectors'), async ({ request }) => {
        sent.push(await request.json());
        if (sent.length === 1) {
          return fail(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', {
            fields: {
              bucket: [
                'Medzivo could not keep a file in this bucket: There is no bucket named clinic-files.',
              ],
            },
          });
        }
        const created = { ...MINIO, isDefault: true, inUse: false };
        connectors = [created];
        return ok(created, 201);
      }),
    );
    renderPortal('/storage');
    const actor = userEvent.setup();

    expect(await screen.findByText('No storage set up yet', {}, SLOW)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'File storage' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await actor.click(screen.getByRole('button', { name: 'Add storage' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add storage' });

    await actor.click(within(dialog).getByRole('combobox', { name: /^Service/ }));
    await actor.click(await screen.findByRole('option', { name: /S3-compatible/ }));
    await actor.type(within(dialog).getByLabelText(/^Name/), 'Office MinIO');
    await actor.type(
      within(dialog).getByLabelText(/^Service address/),
      'http://10.0.0.5:9000/files',
    );
    await actor.type(within(dialog).getByLabelText(/^Bucket(?! name)/), 'Clinic_Files');
    await actor.click(within(dialog).getByRole('button', { name: 'Add storage' }));

    // What the server would refuse is refused here first.
    expect(
      await within(dialog).findByText(
        'An http:// or https:// address with nothing after the host and port.',
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('Use 3 to 63 lowercase letters, digits, dots or hyphens.'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('Enter the access key ID for this bucket.'),
    ).toBeInTheDocument();
    expect(sent).toHaveLength(0);

    const address = within(dialog).getByLabelText(/^Service address/);
    await actor.clear(address);
    await actor.type(address, 'http://10.0.0.5:9000/');
    const bucket = within(dialog).getByLabelText(/^Bucket(?! name)/);
    await actor.clear(bucket);
    await actor.type(bucket, 'clinic-files');
    const folder = within(dialog).getByLabelText(/^Folder for the clinics/);
    await actor.clear(folder);
    await actor.type(folder, '/tenants/');
    await actor.type(within(dialog).getByLabelText(/^Access key ID/), 'minio-key');
    await actor.type(within(dialog).getByLabelText(/^Secret access key/), 'test-only-minio-secret');
    expect(
      within(dialog).getByText(
        's3:PutObject, s3:GetObject, s3:DeleteObject on clinic-files/tenants/*',
      ),
    ).toBeInTheDocument();

    // The bucket is checked on the server: its answer shows against the bucket.
    await actor.click(within(dialog).getByRole('button', { name: 'Add storage' }));
    expect(
      await within(dialog).findByText(
        'Medzivo could not keep a file in this bucket: There is no bucket named clinic-files.',
      ),
    ).toBeInTheDocument();

    await actor.click(within(dialog).getByRole('button', { name: 'Add storage' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({
      name: 'Office MinIO',
      kind: 's3Compatible',
      serviceUrl: 'http://10.0.0.5:9000',
      region: null,
      bucket: 'clinic-files',
      rootFolder: 'tenants',
      forcePathStyle: true,
      keyId: 'minio-key',
      secret: 'test-only-minio-secret',
      rowVersion: null,
    });
    expect(
      (await screen.findAllByText('Storage added. New files go to “Office MinIO”.', {}, SLOW))
        .length,
    ).toBeGreaterThan(0);
    expect(
      await screen.findByText('New files go to “Office MinIO”.', {}, SLOW),
    ).toBeInTheDocument();
  });

  it('makes another storage the default, switches one off, and deletes only what holds nothing', async () => {
    signedIn();
    const calls: string[] = [];
    let connectors: StorageConnectorDto[] = [AWS, MINIO];
    server.use(
      mswHttp.get(at('/storage/connectors'), () => ok(connectors)),
      mswHttp.post(at('/storage/connectors/2/test'), () => {
        calls.push('test');
        return ok({
          ok: false,
          message:
            'The keys may not do this. They need s3:PutObject on arn:aws:s3:::clinic-files/customers/*.',
        });
      }),
      mswHttp.post(at('/storage/connectors/2/default'), () => {
        calls.push('default');
        connectors = [
          { ...MINIO, isDefault: true },
          { ...AWS, isDefault: false },
        ];
        return ok(connectors[0]);
      }),
      mswHttp.post(at('/storage/connectors/1/disable'), () => {
        calls.push('disable');
        connectors = [connectors[0]!, { ...AWS, isDefault: false, isEnabled: false }];
        return ok(connectors[1]);
      }),
    );
    renderPortal('/storage');
    const actor = userEvent.setup();

    expect(await screen.findByText('New files go to “Medzivo AWS”.', {}, SLOW)).toBeInTheDocument();
    // The schedule, Back up now and the runs' downloads are one click away.
    expect(screen.getByRole('link', { name: 'Backup schedule and history' })).toHaveAttribute(
      'href',
      '/backups',
    );
    const open = async (name: string) => {
      await actor.click(screen.getByRole('button', { name: `Actions for ${name}` }));
      return screen.findByRole('menu');
    };

    // The default is neither switched off nor deleted; one holding files is not deleted either.
    expect(within(row('Medzivo AWS')).getAllByText('3 clinics').length).toBeGreaterThan(0);
    const awsMenu = await open('Medzivo AWS');
    expect(within(awsMenu).queryByRole('menuitem', { name: 'Switch off' })).not.toBeInTheDocument();
    expect(within(awsMenu).queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
    await actor.keyboard('{Escape}');
    const minioMenu = await open('Office MinIO');
    expect(within(minioMenu).getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    await actor.keyboard('{Escape}');
    expect(
      within(row('Office MinIO')).getByText('At http://10.0.0.5:9000, bucket in the path'),
    ).toBeInTheDocument();
    expect(within(row('Office MinIO')).getByText('Key minio-key')).toBeInTheDocument();

    await actor.click(within(row('Office MinIO')).getByRole('button', { name: 'Check' }));
    expect(
      await screen.findByText(/^The keys may not do this\. They need s3:PutObject/),
    ).toBeInTheDocument();

    await actor.click(
      within(await open('Office MinIO')).getByRole('menuitem', { name: 'Make default' }),
    );
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Send new files to “Office MinIO”?',
    });
    await actor.click(within(confirm).getByRole('button', { name: 'Make default' }));
    expect(
      await screen.findByText('New files go to “Office MinIO”.', {}, SLOW),
    ).toBeInTheDocument();

    await actor.click(
      within(await open('Medzivo AWS')).getByRole('menuitem', { name: 'Switch off' }),
    );
    const off = await screen.findByRole('alertdialog', { name: 'Switch off “Medzivo AWS”?' });
    await actor.click(within(off).getByRole('button', { name: 'Switch off' }));
    expect(
      await within(row('Medzivo AWS')).findByText('Switched off', {}, SLOW),
    ).toBeInTheDocument();
    expect(
      within(await open('Medzivo AWS')).getByRole('menuitem', { name: 'Switch on' }),
    ).toBeInTheDocument();
    expect(calls).toEqual(['test', 'default', 'disable']);
  });

  it('keeps where a storage holding files points, and its secret when the form leaves it empty', async () => {
    signedIn();
    let updated: unknown = null;
    server.use(
      mswHttp.get(at('/storage/connectors'), () => ok([AWS])),
      mswHttp.put(at('/storage/connectors/1'), async ({ request }) => {
        updated = await request.json();
        return ok(AWS);
      }),
    );
    renderPortal('/storage');
    const actor = userEvent.setup();

    await actor.click(await screen.findByRole('button', { name: 'Actions for Medzivo AWS' }, SLOW));
    await actor.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit “Medzivo AWS”' });

    expect(within(dialog).getByText('Files or backups are kept here')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Bucket(?! name)/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/^Folder for the clinics/)).toBeDisabled();
    const secret = within(dialog).getByLabelText(/^Secret access key/);
    expect(secret).toHaveValue('');
    expect(secret).toHaveAttribute('placeholder', 'Saved. Leave empty to keep it.');

    const name = within(dialog).getByLabelText(/^Name/);
    await actor.clear(name);
    await actor.type(name, 'Medzivo AWS London');
    await actor.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(updated).toEqual({
        name: 'Medzivo AWS London',
        kind: 'awsS3',
        serviceUrl: null,
        region: 'eu-west-2',
        bucket: 'medicore-prod',
        rootFolder: 'customers',
        forcePathStyle: false,
        keyId: 'AKIAEXAMPLEKEY',
        secret: null,
        rowVersion: 'AAAAAAAAD00=',
      }),
    );
  });
});
