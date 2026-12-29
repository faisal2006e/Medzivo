import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserNavigation, HostContext } from '@/app/host';
import { ToastProvider } from '@/components/ui/toast';
import { createTestQueryClient } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { setPlatformToken } from './api';
import { platformRoutes, SessionGate } from './PlatformApp';
import { PlatformAuthProvider } from './PlatformAuth';
import type {
  BackupDestinationDto,
  BackupOverviewDto,
  BackupRunDto,
  PlatformUserDto,
  StorageConnectorDto,
} from './types';

/**
 * The admin portal's Backups page against MSW (docs/25 §6): how backups stand, the schedule and
 * Medzivo's own storage, destinations of each kind, connecting an account, and the files a run holds.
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

const CONNECTOR: StorageConnectorDto = {
  id: 3,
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
  clinics: 4,
  inUse: true,
  lastTestedAt: null,
  lastTestOk: null,
  lastTestMessage: null,
  rowVersion: 'AAAAAAAAC00=',
};

const SWITCHED_OFF: StorageConnectorDto = {
  ...CONNECTOR,
  id: 4,
  name: 'Old MinIO',
  kind: 's3Compatible',
  serviceUrl: 'https://minio.clinic.test',
  bucket: 'old-files',
  isDefault: false,
  isEnabled: false,
};

const S3: BackupDestinationDto = {
  id: 1,
  name: 'AWS London',
  provider: 'storageConnector',
  folder: 'medicore-backups',
  deleteAfterDays: 0,
  connectorId: 3,
  connectorName: 'Medzivo AWS',
  bucket: 'medicore-prod',
  keyId: null,
  hasSecret: false,
  account: null,
  connectedAt: null,
  ready: true,
  inUse: true,
  rowVersion: 'AAAAAAAAB9E=',
};

const DRIVE: BackupDestinationDto = {
  id: 2,
  name: 'Owner’s Drive',
  provider: 'googleDrive',
  folder: 'medicore-backups',
  deleteAfterDays: 30,
  connectorId: null,
  connectorName: null,
  bucket: null,
  keyId: 'client-1.apps.googleusercontent.com',
  hasSecret: true,
  account: null,
  connectedAt: null,
  ready: false,
  inUse: false,
  rowVersion: 'AAAAAAAAB9F=',
};

const SUCCEEDED: BackupRunDto = {
  id: 7,
  trigger: 'schedule',
  slotAt: '2026-09-16T01:00:00Z',
  status: 'succeeded',
  attempts: 1,
  createdAt: '2026-09-16T01:00:03Z',
  startedAt: '2026-09-16T01:00:04Z',
  finishedAt: '2026-09-16T01:12:00Z',
  destinationId: 1,
  destinationName: 'AWS London',
  provider: 'storageConnector',
  prefix: 'medicore-backups/2026/09/2026-09-16-0100Z',
  totalBytes: 1_610_612_736,
  error: null,
  requestedBy: null,
  removedAt: null,
  items: [
    {
      id: 11,
      kind: 'platformDatabase',
      clinicCode: null,
      status: 'succeeded',
      path: 'medicore-backups/2026/09/2026-09-16-0100Z/platform.bak',
      sizeBytes: 1_258_291,
      sha256: 'ab12',
      error: null,
      finishedAt: '2026-09-16T01:01:00Z',
      lastDownloadedAt: null,
    },
    {
      id: 12,
      kind: 'clinicDatabase',
      clinicCode: 'greenfield',
      status: 'succeeded',
      path: 'medicore-backups/2026/09/2026-09-16-0100Z/clinics/greenfield.bak',
      sizeBytes: 1_609_354_445,
      sha256: 'cd34',
      error: null,
      finishedAt: '2026-09-16T01:12:00Z',
      lastDownloadedAt: null,
    },
  ],
};

const FAILED: BackupRunDto = {
  ...SUCCEEDED,
  id: 6,
  trigger: 'manual',
  slotAt: null,
  status: 'failed',
  createdAt: '2026-09-15T15:30:00Z',
  finishedAt: '2026-09-15T15:31:00Z',
  totalBytes: 0,
  prefix: 'medicore-backups/2026/09/2026-09-15-1530Z-manual',
  error: '1 of 1 files was not backed up.',
  requestedBy: 'Olivia Owner',
  items: [
    {
      id: 9,
      kind: 'clinicFiles',
      clinicCode: 'greenfield',
      status: 'failed',
      path: null,
      sizeBytes: null,
      sha256: null,
      error: 'The destination answered 403 Forbidden: Access Denied',
      finishedAt: null,
      lastDownloadedAt: null,
    },
  ],
};

const OVERVIEW: BackupOverviewDto = {
  settings: {
    enabled: true,
    everyHours: 8,
    firstAtUtc: '01:00',
    keepLocalRuns: 2,
    destinationId: 1,
    updatedAt: '2026-09-10T10:00:00Z',
    rowVersion: 'AAAAAAAACAA=',
  },
  everyHoursOptions: [1, 2, 3, 4, 6, 8, 12, 24],
  timesUtc: ['01:00', '09:00', '17:00'],
  nextAt: '2026-09-16T17:00:00Z',
  problem: null,
  overdue: false,
  localFolder: 'C:\\ProgramData\\Medzivo\\backups',
  platformStorage: {
    connectorId: 3,
    name: 'Medzivo AWS',
    bucket: 'medicore-prod',
    folder: 'backups',
  },
  lastSucceeded: SUCCEEDED,
  destinations: [S3, DRIVE],
  runs: [SUCCEEDED, FAILED],
};

/** Nothing set up yet. */
const EMPTY: BackupOverviewDto = {
  ...OVERVIEW,
  settings: {
    ...OVERVIEW.settings,
    enabled: false,
    destinationId: null,
    updatedAt: null,
    rowVersion: null,
  },
  timesUtc: ['01:00', '09:00', '17:00'],
  nextAt: null,
  localFolder: null,
  lastSucceeded: null,
  destinations: [],
  runs: [],
};

function signedIn() {
  server.use(
    mswHttp.post(at('/auth/refresh'), () =>
      ok({ accessToken: 'portal-token', expiresAt: '2026-09-16T18:00:00.000Z', user: OWNER }),
    ),
    mswHttp.get(at('/settings'), () =>
      ok({ currency: 'GBP', defaultTrialDays: 14, graceDays: 7, closedClinicContact: null }),
    ),
    mswHttp.get(at('/storage/connectors'), () => ok([CONNECTOR, SWITCHED_OFF])),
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

afterEach(() => {
  setPlatformToken(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('backups in the admin portal', () => {
  it('shows how backups stand, saves the schedule, and backs up now', async () => {
    signedIn();
    let overview = OVERVIEW;
    let saved: unknown = null;
    let requested: unknown = null;
    server.use(
      mswHttp.get(at('/backups'), () => ok(overview)),
      mswHttp.put(at('/backups/settings'), async ({ request }) => {
        saved = await request.json();
        return ok(OVERVIEW);
      }),
      mswHttp.post(at('/backups'), async ({ request }) => {
        requested = await request.json();
        const queued: BackupRunDto = {
          ...SUCCEEDED,
          id: 8,
          trigger: 'manual',
          slotAt: null,
          status: 'queued',
          createdAt: '2026-09-16T10:00:00Z',
          startedAt: null,
          finishedAt: null,
          totalBytes: 0,
          requestedBy: 'Olivia Owner',
          items: [],
        };
        overview = { ...OVERVIEW, runs: [queued, ...OVERVIEW.runs] };
        return ok({ id: 8 }, 202);
      }),
    );
    renderPortal('/backups');

    // Whether the clinics are safe comes first, in one sentence.
    expect(await screen.findByText('Backups are up to date.', {}, SLOW)).toBeInTheDocument();
    expect(screen.getByText('16/09/2026, 02:12')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Backups', level: 1 })).toBeVisible();
    expect(screen.getByText('Every 8 hours, at 02:00, 10:00, 18:00')).toBeInTheDocument();

    // A time that is not one is refused before anything is sent.
    const actor = userEvent.setup();
    await actor.click(screen.getByRole('button', { name: 'Change schedule' }));
    const schedule = await screen.findByRole('dialog', { name: 'Backup schedule' });
    expect(
      within(schedule).getByText(
        'The newest runs stay in C:\\ProgramData\\Medzivo\\backups for a quick restore. 0 keeps none.',
      ),
    ).toBeInTheDocument();
    const firstAt = within(schedule).getByLabelText(/^First run of the day/);
    await actor.clear(firstAt);
    await actor.type(firstAt, '25:00');
    await actor.click(within(schedule).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter a time as HH:mm, such as 01:00.')).toBeInTheDocument();
    expect(saved).toBeNull();

    await actor.clear(firstAt);
    await actor.type(firstAt, '02:30');
    await actor.click(within(schedule).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(saved).toEqual({
        enabled: true,
        everyHours: 8,
        firstAtUtc: '02:30',
        keepLocalRuns: 2,
        destinationId: 1,
        rowVersion: 'AAAAAAAACAA=',
      }),
    );
    expect((await screen.findAllByText('Schedule saved.')).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), SLOW);

    // Back up now goes to the destination the schedule uses, and waits to start.
    await actor.click(screen.getByRole('button', { name: 'Back up now' }));
    await waitFor(() => expect(requested).toEqual({ destinationId: null }));
    expect(
      (await screen.findAllByText('Backup queued. It starts within a minute.')).length,
    ).toBeGreaterThan(0);
    expect(await screen.findByText('A backup is waiting to start…', {}, SLOW)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled();
  });

  it('gives the first run on the clock of whoever is reading, not on the portal’s', async () => {
    vi.stubEnv('TZ', 'Asia/Karachi');
    signedIn();
    server.use(mswHttp.get(at('/backups'), () => ok(OVERVIEW)));
    renderPortal('/backups');
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: 'Change schedule' }, SLOW));
    const schedule = await screen.findByRole('dialog', { name: 'Backup schedule' });
    const firstAt = within(schedule).getByLabelText(/^First run of the day/);
    await actor.clear(firstAt);
    await actor.type(firstAt, '01:00');
    expect(within(schedule).getByText(/^06:00( am)? on your clock today\.$/i)).toBeInTheDocument();
  });

  it('lists what a run holds, says why a file failed, and downloads one through a short link', async () => {
    signedIn();
    const assign = vi.spyOn(browserNavigation, 'assign').mockImplementation(() => undefined);
    server.use(
      mswHttp.get(at('/backups'), () => ok(OVERVIEW)),
      mswHttp.post(at('/backups/items/12/download'), () =>
        ok({
          url: '/api/platform/backups/download/sealed-link',
          fileName: '2026-09-16-0100Z-greenfield.bak',
          expiresInSeconds: 300,
        }),
      ),
    );
    renderPortal('/backups');
    const actor = userEvent.setup();

    const failedRun = await screen.findByRole(
      'button',
      { name: /Requested by Olivia Owner/ },
      SLOW,
    );
    expect(failedRun).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('1 of 1 files was not backed up.')).toBeInTheDocument();
    await actor.click(failedRun);
    expect(
      screen.getByText('The destination answered 403 Forbidden: Access Denied'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();

    await actor.click(screen.getByRole('button', { name: /Scheduled/ }));
    expect(screen.getByText('greenfield database')).toBeInTheDocument();
    expect(screen.getByText('1.2 MB')).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Download greenfield database' }));

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('/api/platform/backups/download/sealed-link'),
    );
    expect(
      (await screen.findAllByText('Downloading 2026-09-16-0100Z-greenfield.bak…')).length,
    ).toBeGreaterThan(0);
  });

  it('adds a destination in one of File storage’s buckets, with no keys of its own', async () => {
    signedIn();
    let created: unknown = null;
    server.use(
      mswHttp.get(at('/backups'), () => ok(created ? { ...EMPTY, destinations: [S3] } : EMPTY)),
      mswHttp.post(at('/backups/destinations'), async ({ request }) => {
        created = await request.json();
        return ok(S3, 201);
      }),
    );
    renderPortal('/backups');
    const actor = userEvent.setup();

    expect(
      await screen.findByText(
        'None added. Backups go to Medzivo’s own storage unless you add a bucket, a Google Drive or a OneDrive.',
        {},
        SLOW,
      ),
    ).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Add a destination' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a destination' });

    await actor.type(within(dialog).getByLabelText(/^Name/), 'AWS London');
    await actor.click(within(dialog).getByRole('button', { name: 'Add a destination' }));
    expect(
      await within(dialog).findByText('Choose the storage backups go to.'),
    ).toBeInTheDocument();
    expect(created).toBeNull();
    // Keys are the storage's: none are asked for here.
    expect(within(dialog).queryByLabelText(/^Access key ID/)).not.toBeInTheDocument();

    // A switched-off storage takes no new backups, so it is not offered.
    await actor.click(within(dialog).getByRole('combobox', { name: /^Storage/ }));
    expect(screen.queryByRole('option', { name: /Old MinIO/ })).not.toBeInTheDocument();
    await actor.click(await screen.findByRole('option', { name: /Medzivo AWS/ }));
    expect(
      within(dialog).getByText(
        'The storage’s keys need s3:PutObject and s3:GetObject on medicore-prod/medicore-backups/*.',
      ),
    ).toBeInTheDocument();
    await actor.click(within(dialog).getByRole('button', { name: 'Add a destination' }));

    await waitFor(() =>
      expect(created).toEqual({
        name: 'AWS London',
        provider: 'storageConnector',
        folder: 'medicore-backups',
        deleteAfterDays: 0,
        connectorId: 3,
        keyId: null,
        secret: null,
        rowVersion: null,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), SLOW);
    expect((await screen.findAllByText('Destination added.')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('medicore-prod/medicore-backups')).length).toBeGreaterThan(
      0,
    );
  });

  it('says when Medzivo’s own storage is not set up, and nothing can be backed up', async () => {
    signedIn();
    server.use(
      mswHttp.get(at('/backups'), () =>
        ok({
          ...EMPTY,
          settings: { ...EMPTY.settings, enabled: true },
          platformStorage: null,
          problem:
            'Backups go to the platform’s own storage, and none is set up yet. Add a storage connector under File storage and make it the default, or choose another destination.',
        }),
      ),
    );
    renderPortal('/backups');

    const alert = await screen.findByRole('alert', {}, SLOW);
    expect(alert).toHaveTextContent('none is set up yet');
    // The way to put it right is beside what is wrong.
    expect(within(alert).getByRole('link', { name: 'File storage' })).toHaveAttribute(
      'href',
      '/storage',
    );
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled();
  });

  it('backs up to Medzivo’s own storage when no destination is chosen', async () => {
    signedIn();
    let saved: unknown = null;
    const overview: BackupOverviewDto = {
      ...EMPTY,
      settings: { ...EMPTY.settings, enabled: true },
    };
    server.use(
      mswHttp.get(at('/backups'), () => ok(overview)),
      mswHttp.put(at('/backups/settings'), async ({ request }) => {
        saved = await request.json();
        return ok(overview);
      }),
    );
    renderPortal('/backups');
    const actor = userEvent.setup();

    await actor.click(await screen.findByRole('button', { name: 'Change schedule' }, SLOW));
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeEnabled();
    const dialog = await screen.findByRole('dialog', { name: 'Backup schedule' });
    expect(
      within(dialog).getByText(
        'Medzivo’s own storage is “Medzivo AWS”: backups go under medicore-prod/backups.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: /^Backups go to/ })).toHaveTextContent(
      'Medzivo’s own storage',
    );
    await actor.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saved).toMatchObject({ enabled: true, destinationId: null }));
  });

  it('adds a Google Drive with the redirect address to register, then leaves to connect it', async () => {
    signedIn();
    const assign = vi.spyOn(browserNavigation, 'assign').mockImplementation(() => undefined);
    let created: unknown = null;
    server.use(
      mswHttp.get(at('/backups'), () => ok(created ? { ...EMPTY, destinations: [DRIVE] } : EMPTY)),
      mswHttp.post(at('/backups/destinations'), async ({ request }) => {
        created = await request.json();
        return ok(DRIVE, 201);
      }),
      mswHttp.post(at('/backups/destinations/2/connect'), () =>
        ok({ authorizeUrl: 'https://accounts.google.test/o/oauth2/v2/auth?state=2.abc' }),
      ),
    );
    renderPortal('/backups');
    const actor = userEvent.setup();

    await actor.click(await screen.findByRole('button', { name: 'Add a destination' }, SLOW));
    const dialog = await screen.findByRole('dialog', { name: 'Add a destination' });
    await actor.click(within(dialog).getByRole('combobox', { name: /^Type/ }));
    await actor.click(await screen.findByRole('option', { name: 'Google Drive' }));

    // The address to register with the app, exactly; and no bucket to ask for.
    expect(within(dialog).getByLabelText('Redirect address')).toHaveTextContent(
      `${window.location.origin}/api/platform/backups/oauth/callback`,
    );
    expect(within(dialog).queryByRole('combobox', { name: /^Storage/ })).not.toBeInTheDocument();

    await actor.type(within(dialog).getByLabelText(/^Name/), 'Owner’s Drive');
    await actor.type(
      within(dialog).getByLabelText(/^OAuth client ID/),
      'client-1.apps.googleusercontent.com',
    );
    await actor.click(within(dialog).getByRole('button', { name: 'Add a destination' }));
    expect(
      await within(dialog).findByText('Enter the OAuth client secret of the app you registered.'),
    ).toBeInTheDocument();

    await actor.type(
      within(dialog).getByLabelText(/^OAuth client secret/),
      'test-only-client-secret',
    );
    const days = within(dialog).getByLabelText(/^Delete runs older than/);
    await actor.clear(days);
    await actor.type(days, '30');
    await actor.click(within(dialog).getByRole('button', { name: 'Add a destination' }));
    await waitFor(() =>
      expect(created).toEqual({
        name: 'Owner’s Drive',
        provider: 'googleDrive',
        folder: 'medicore-backups',
        deleteAfterDays: 30,
        connectorId: null,
        keyId: 'client-1.apps.googleusercontent.com',
        secret: 'test-only-client-secret',
        rowVersion: null,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), SLOW);

    // Not connected yet: nothing to test until it is, and Connect leaves for Google.
    expect(await screen.findByText('Not connected', {}, SLOW)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check' })).not.toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        'https://accounts.google.test/o/oauth2/v2/auth?state=2.abc',
      ),
    );
  });

  it('keeps a saved secret when the form leaves it empty, and warns that a new client ID disconnects', async () => {
    signedIn();
    let updated: unknown = null;
    const connected: BackupDestinationDto = {
      ...DRIVE,
      ready: true,
      account: 'backups@clinic.test',
      connectedAt: '2026-09-15T12:00:00Z',
    };
    server.use(
      mswHttp.get(at('/backups'), () => ok({ ...OVERVIEW, destinations: [S3, connected] })),
      mswHttp.put(at('/backups/destinations/2'), async ({ request }) => {
        updated = await request.json();
        return ok(connected);
      }),
    );
    renderPortal('/backups');
    const actor = userEvent.setup();

    expect(
      await screen.findByText('Connected as backups@clinic.test', {}, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByText('30 days')).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Actions for Owner’s Drive' }));
    await actor.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit “Owner’s Drive”' });

    expect(within(dialog).getByRole('combobox', { name: /^Type/ })).toBeDisabled();
    const secret = within(dialog).getByLabelText(/^OAuth client secret/);
    expect(secret).toHaveValue('');
    expect(secret).toHaveAttribute('placeholder', 'Saved. Leave empty to keep it.');

    const clientId = within(dialog).getByLabelText(/^OAuth client ID/);
    await actor.type(clientId, '-new');
    expect(
      within(dialog).getByText(
        'A different client ID disconnects the account connected now. Choose Connect again after saving.',
      ),
    ).toBeInTheDocument();
    // A different client needs its own secret.
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      await within(dialog).findByText('Enter the OAuth client secret of the app you registered.'),
    ).toBeInTheDocument();

    await actor.clear(clientId);
    await actor.type(clientId, 'client-1.apps.googleusercontent.com');
    await actor.clear(within(dialog).getByLabelText(/^Name/));
    await actor.type(within(dialog).getByLabelText(/^Name/), 'Clinic Drive');
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(updated).toMatchObject({
        name: 'Clinic Drive',
        keyId: 'client-1.apps.googleusercontent.com',
        secret: null,
        rowVersion: 'AAAAAAAAB9F=',
      }),
    );
  });

  it('tests a destination and shows what the destination said', async () => {
    signedIn();
    server.use(
      mswHttp.get(at('/backups'), () => ok(OVERVIEW)),
      mswHttp.post(at('/backups/destinations/1/test'), () =>
        ok({ ok: false, message: 'The destination answered 403 Forbidden: Access Denied' }),
      ),
    );
    renderPortal('/backups');
    const actor = userEvent.setup();

    await screen.findByRole('heading', { name: 'Destinations' }, SLOW);
    const destinations = screen.getByRole('table', { name: 'Destinations' });
    const s3Row = within(destinations)
      .getAllByRole('row')
      .find((row) => within(row).queryByText('AWS London'))!;
    // In use: it cannot be deleted until the schedule points elsewhere.
    await actor.click(within(s3Row).getByRole('button', { name: 'Actions for AWS London' }));
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
    await actor.keyboard('{Escape}');
    await actor.click(within(s3Row).getByRole('button', { name: 'Check' }));
    expect(
      await within(destinations).findByText(
        'Check failed. The destination answered 403 Forbidden: Access Denied',
      ),
    ).toBeInTheDocument();
  });

  it('words a failed sign-in itself, whatever the address says, and tidies the address', async () => {
    signedIn();
    server.use(mswHttp.get(at('/backups'), () => ok(OVERVIEW)));
    const router = renderPortal('/backups?connectError=Call%200800%20123%20now');

    expect(
      (
        await screen.findAllByText(
          'The account was not connected. Start again with Connect.',
          {},
          SLOW,
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/0800/)).not.toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('says which account was connected, and why one was not', async () => {
    signedIn();
    server.use(mswHttp.get(at('/backups'), () => ok(OVERVIEW)));
    const router = renderPortal('/backups?connected=2');
    expect(
      (await screen.findAllByText('“Owner’s Drive” is connected.', {}, SLOW)).length,
    ).toBeGreaterThan(0);
    await waitFor(() => expect(router.state.location.search).toBe(''));

    await act(() => router.navigate('/backups?connectError=denied&destination=2'));
    expect(
      (await screen.findAllByText('Access was not granted, so nothing was connected.', {}, SLOW))
        .length,
    ).toBeGreaterThan(0);
  });

  it('says plainly when backups cannot run as set up', async () => {
    signedIn();
    server.use(
      mswHttp.get(at('/backups'), () =>
        ok({
          ...OVERVIEW,
          settings: { ...OVERVIEW.settings, destinationId: 2 },
          problem: 'Connect “Owner’s Drive” to its account before backups can go there.',
          destinations: [
            { ...S3, inUse: false },
            { ...DRIVE, inUse: true },
          ],
        }),
      ),
    );
    renderPortal('/backups');
    const alert = await screen.findByRole('alert', {}, SLOW);
    expect(alert).toHaveTextContent('Backups cannot run as set up');
    expect(alert).toHaveTextContent(
      'Connect “Owner’s Drive” to its account before backups can go there.',
    );
    // Nothing to send a backup to until it is connected.
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled();
  });
});
