import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { createTestQueryClient, fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import type { MeDto } from '@/types/auth';
import { P } from '@/types/permissions';
import BusinessSettingsPage from './business/BusinessSettingsPage';
import NumberingPage from './numbering/NumberingPage';
import SecuritySettingsPage from './security/SecuritySettingsPage';
import type {
  BusinessSettings,
  DocumentSequenceDto,
  SecuritySettings,
  UpdateDocumentSequenceRequest,
} from './types';

const EDITOR = [P.Settings.View, P.Settings.Update];

function sequence(overrides: Partial<DocumentSequenceDto> = {}): DocumentSequenceDto {
  return {
    documentType: 'labOrder',
    prefix: 'LAB-',
    padding: 6,
    nextNumber: 12,
    example: 'LAB-000012',
    ...overrides,
  };
}

describe('numbering', () => {
  function renderNumbering(
    permissions = EDITOR,
    puts: UpdateDocumentSequenceRequest[] = [],
    queryClient = createTestQueryClient(),
  ) {
    server.use(
      mswHttp.get(apiPath('/document-sequences'), () =>
        ok([
          sequence({
            documentType: 'patient',
            prefix: 'MRN-',
            nextNumber: 105,
            example: 'MRN-000105',
          }),
          sequence(),
        ]),
      ),
      mswHttp.put(apiPath('/document-sequences/labOrder'), async ({ request }) => {
        const body = (await request.json()) as UpdateDocumentSequenceRequest;
        puts.push(body);
        return ok(sequence({ prefix: body.prefix, padding: body.padding, example: 'LR2026/0012' }));
      }),
    );
    return renderRoutes([{ path: '/settings/numbering', element: <NumberingPage /> }], {
      initialEntries: ['/settings/numbering'],
      auth: fakeAuth(makeUser({ permissions })),
      queryClient,
    });
  }

  it('changes a format for the next document, and never lets the next number go back', async () => {
    const user = userEvent.setup();
    const puts: UpdateDocumentSequenceRequest[] = [];
    renderNumbering(EDITOR, puts);

    const table = await screen.findByRole('table', {
      name: 'The numbering of each kind of record',
    });
    expect(within(table).getByRole('row', { name: /Patients/ })).toHaveTextContent('MRN-000105');
    await user.click(
      within(table).getByRole('button', { name: 'Change the numbering of Laboratory requests' }),
    );

    const dialog = await screen.findByRole('dialog', { name: 'Numbering: Laboratory requests' });
    const next = within(dialog).getByRole('textbox', { name: /Next number/ });
    await user.clear(next);
    await user.type(next, '11');
    expect(
      within(dialog).getByText('The next number cannot go back below 12.'),
    ).toBeInTheDocument();

    await user.clear(next);
    await user.type(next, '12');
    const prefix = within(dialog).getByRole('textbox', { name: /Prefix/ });
    await user.clear(prefix);
    await user.type(prefix, 'LR{{YYYY}/');
    const digits = within(dialog).getByRole('textbox', { name: /Digits/ });
    await user.clear(digits);
    await user.type(digits, '4');
    expect(within(dialog).getByText(`LR${new Date().getFullYear()}/0012`)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(puts).toEqual([{ prefix: 'LR{YYYY}/', padding: 4, nextNumber: null }]),
    );
    expect(
      await screen.findAllByText('Laboratory requests will be numbered from LR2026/0012.'),
    ).not.toHaveLength(0);
  });

  it('keeps the page, and what is typed in the dialog, when a later read fails', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();
    renderNumbering(EDITOR, [], queryClient);
    await user.click(
      await screen.findByRole('button', { name: 'Change the numbering of Laboratory requests' }),
    );
    const prefix = await screen.findByRole('textbox', { name: /Prefix/ });
    await user.type(prefix, 'X-');

    server.use(
      mswHttp.get(apiPath('/document-sequences'), () => fail(500, 'INTERNAL_ERROR', 'Not now.')),
    );
    await queryClient.invalidateQueries();
    expect(prefix).toBeInTheDocument();
    expect(prefix).toHaveValue('LAB-X-');
  });

  it('is read only without Settings.Update', async () => {
    renderNumbering([P.Settings.View]);
    expect(
      await screen.findByText('Your role can see these settings but not change them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change the numbering/ })).not.toBeInTheDocument();
  });
});

describe('the business settings', () => {
  const business: BusinessSettings = {
    name: 'Corner Practice',
    legalName: null,
    address: '1 High Street',
    phone: null,
    email: null,
    taxNumber: 'GB123456789',
    logoPath: null,
  };

  it('saves the details — never the logo — and uploads the logo on its own', async () => {
    const user = userEvent.setup();
    const puts: Array<Record<string, unknown>> = [];
    let uploads = 0;
    let current = business;
    const refreshMe = vi.fn<() => Promise<MeDto>>(async () => makeUser());
    server.use(
      mswHttp.get(apiPath('/settings/business'), () => ok(current)),
      mswHttp.put(apiPath('/settings/business'), async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        puts.push(body);
        current = {
          ...current,
          ...(body as Partial<BusinessSettings>),
          logoPath: current.logoPath,
        };
        return ok(current);
      }),
      mswHttp.post(apiPath('/settings/logo'), () => {
        uploads += 1;
        current = { ...current, logoPath: 'business/logo-1.png' };
        return ok(current);
      }),
    );
    renderRoutes([{ path: '/settings/business', element: <BusinessSettingsPage /> }], {
      initialEntries: ['/settings/business'],
      auth: fakeAuth(makeUser({ permissions: EDITOR }), { refreshMe }),
    });

    const name = await screen.findByRole('textbox', { name: /Trading name/ });
    await user.clear(name);
    await user.type(name, 'Corner Clinic');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({
      name: 'Corner Clinic',
      taxNumber: 'GB123456789',
      logoPath: null,
    });
    await waitFor(() => expect(refreshMe).toHaveBeenCalled());

    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'logo.png', {
      type: 'image/png',
    });
    await user.upload(screen.getByLabelText('Upload a logo'), file);
    expect(await screen.findByRole('img', { name: 'The clinic logo' })).toHaveAttribute(
      'src',
      '/media/business/logo-1.png',
    );
    expect(uploads).toBe(1);
  });

  it('says that the logo is removed, and gives the focus on, though the session is not read again', async () => {
    const user = userEvent.setup();
    let current: BusinessSettings = { ...business, logoPath: 'business/logo-1.png' };
    server.use(
      mswHttp.get(apiPath('/settings/business'), () => ok(current)),
      mswHttp.put(apiPath('/settings/business'), () => ok(current)),
      mswHttp.delete(apiPath('/settings/logo'), () => {
        current = { ...current, logoPath: null };
        return ok(current);
      }),
    );
    renderRoutes([{ path: '/settings/business', element: <BusinessSettingsPage /> }], {
      initialEntries: ['/settings/business'],
      auth: fakeAuth(makeUser({ permissions: EDITOR }), {
        refreshMe: () => Promise.reject(new Error('offline')),
      }),
    });

    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    const question = await screen.findByRole('alertdialog', { name: 'Remove the logo?' });
    await user.click(within(question).getByRole('button', { name: 'Remove' }));
    expect((await screen.findAllByText('The logo is removed.')).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Upload a logo' })).toHaveFocus(),
    );

    await user.type(screen.getByRole('textbox', { name: /Trading name/ }), ' Ltd');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect((await screen.findAllByText('The clinic details are saved.')).length).toBeGreaterThan(0);
  });
});

describe('settings that change under somebody', () => {
  const security: SecuritySettings = {
    maxFailedLoginAttempts: 5,
    lockoutMinutes: 15,
    passwordMinLength: 8,
    passwordRequiresDigit: true,
    passwordRequiresLetter: true,
    requireMfaForPrivileged: true,
  };
  const open = () =>
    renderRoutes([{ path: '/settings/security', element: <SecuritySettingsPage /> }], {
      initialEntries: ['/settings/security'],
      auth: fakeAuth(makeUser({ permissions: EDITOR })),
    });

  it('keeps what is typed while a save is on its way', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    let current = security;
    const puts: SecuritySettings[] = [];
    server.use(
      mswHttp.get(apiPath('/settings/security'), () => ok(current)),
      mswHttp.put(apiPath('/settings/security'), async ({ request }) => {
        puts.push((await request.json()) as SecuritySettings);
        await held;
        current = puts.at(-1)!;
        return ok(current);
      }),
    );
    open();

    const length = await screen.findByLabelText('Minimum length');
    await user.clear(length);
    await user.type(length, '10');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts).toHaveLength(1));

    const minutes = screen.getByLabelText('Locked for');
    await user.clear(minutes);
    await user.type(minutes, '30');
    release();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled());
    expect(minutes).toHaveDisplayValue('30');
    expect(length).toHaveDisplayValue('10');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]).toMatchObject({ passwordMinLength: 10, lockoutMinutes: 30 });
  });

  it('says that somebody else changed them, and loads theirs when asked', async () => {
    const user = userEvent.setup();
    let current = security;
    server.use(
      mswHttp.get(apiPath('/settings/security'), () => ok(current)),
      mswHttp.put(apiPath('/settings/security'), () =>
        fail(409, 'CONCURRENCY_CONFLICT', 'Somebody else changed this.'),
      ),
    );
    open();

    const length = await screen.findByLabelText('Minimum length');
    await user.clear(length);
    await user.type(length, '10');
    current = { ...security, passwordMinLength: 12 };
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Somebody else changed this meanwhile')).toBeInTheDocument();
    expect(length).toHaveDisplayValue('10');
    await user.click(screen.getByRole('button', { name: 'Load the latest' }));
    await waitFor(() => expect(length).toHaveDisplayValue('12'));
    expect(screen.queryByText('Somebody else changed this meanwhile')).not.toBeInTheDocument();
  });
});

describe('the security settings', () => {
  it('leaves the authenticator out where the server uses none, and keeps the clinic’s choice', async () => {
    const user = userEvent.setup();
    const security: SecuritySettings = {
      maxFailedLoginAttempts: 5,
      lockoutMinutes: 15,
      passwordMinLength: 8,
      passwordRequiresDigit: true,
      passwordRequiresLetter: true,
      requireMfaForPrivileged: true,
    };
    const puts: SecuritySettings[] = [];
    server.use(
      mswHttp.get(apiPath('/settings/security'), () => ok(security)),
      mswHttp.put(apiPath('/settings/security'), async ({ request }) => {
        puts.push((await request.json()) as SecuritySettings);
        return ok(puts.at(-1));
      }),
    );
    renderRoutes([{ path: '/settings/security', element: <SecuritySettingsPage /> }], {
      initialEntries: ['/settings/security'],
      auth: fakeAuth(makeUser({ permissions: EDITOR })),
      host: { authenticator: false },
    });

    const length = await screen.findByRole('textbox', { name: /Minimum length/ });
    expect(document.body).not.toHaveTextContent(/authenticator/i);
    await user.clear(length);
    await user.type(length, '10');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ passwordMinLength: 10, requireMfaForPrivileged: true });
  });

  it('keeps each number to the server’s limits and places the server’s own refusals', async () => {
    const user = userEvent.setup();
    const security: SecuritySettings = {
      maxFailedLoginAttempts: 5,
      lockoutMinutes: 15,
      passwordMinLength: 8,
      passwordRequiresDigit: true,
      passwordRequiresLetter: true,
      requireMfaForPrivileged: true,
    };
    server.use(
      mswHttp.get(apiPath('/settings/security'), () => ok(security)),
      mswHttp.put(apiPath('/settings/security'), () =>
        fail(400, 'VALIDATION_ERROR', 'The settings have mistakes.', {
          fields: { lockoutMinutes: ['Lockout must be at least a minute.'] },
        }),
      ),
    );
    renderRoutes([{ path: '/settings/security', element: <SecuritySettingsPage /> }], {
      initialEntries: ['/settings/security'],
      auth: fakeAuth(makeUser({ permissions: EDITOR })),
    });

    const length = await screen.findByRole('textbox', { name: /Minimum length/ });
    await user.clear(length);
    await user.type(length, '3');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter a whole number from 6 to 128.')).toBeInTheDocument();

    await user.clear(length);
    await user.type(length, '10');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Lockout must be at least a minute.')).toBeInTheDocument();
  });
});
