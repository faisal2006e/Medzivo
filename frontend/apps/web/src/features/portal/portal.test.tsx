import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath, fail, ok, server } from '@/test/server';
import type { PortalMeDto, PortalOverviewDto, PrintDocumentDto } from '@/types/api';

const SLOW = { timeout: 10_000 };
const at = (path: string) => apiPath(`/portal${path}`);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

const ME: PortalMeDto = {
  fullName: 'Ayesha Malik',
  code: 'MR-000001',
  dateOfBirth: '1988-04-12',
  phone: '+92 321 5550010',
  email: null,
  address: '12 Garden Road',
  city: 'Lahore',
  allowEmail: false,
  allowSms: true,
  mustChangePassword: false,
  password: { minLength: 8, requiresLetter: true, requiresDigit: true },
  clinicName: 'Lakeside Medical Centre',
};

const OVERVIEW: PortalOverviewDto = {
  appointments: [
    {
      id: 1,
      startsAt: inDays(-0.5),
      doctorName: 'Dr. Past',
      branchName: 'Main branch',
      status: 'completed',
      reason: null,
    },
    {
      id: 2,
      startsAt: inDays(3),
      doctorName: 'Dr. Next',
      branchName: 'Main branch',
      status: 'scheduled',
      reason: null,
    },
  ],
  records: [
    {
      kind: 'prescription',
      id: 7,
      at: '2026-10-01T09:00:00.000Z',
      title: 'Prescription',
      detail: 'RX-000001',
      doctorName: 'Dr. Sara Khan',
    },
  ],
};

const PRESCRIPTION: PrintDocumentDto = {
  kind: 'prescription',
  title: 'Prescription',
  watermark: null,
  pad: {
    widthMm: 210,
    heightMm: 297,
    elements: [],
    body: { xMm: 15, yMm: 50, widthMm: 180, heightMm: 200, font: 'sans', fontPt: 11 },
  } as unknown as PrintDocumentDto['pad'],
  tokens: {
    date: '1 Oct 2026',
    doctorName: 'Dr. Sara Khan',
    branchName: 'Main branch',
    branchPhone: '+92 42 3555 0100',
  },
  logoPath: null,
  signatureUrl: null,
  sections: [
    { heading: 'Diagnosis', text: 'Typhoid fever' },
    {
      heading: 'Rx',
      table: {
        columns: ['#', 'Medicine', 'Dose', 'Frequency', 'Duration', 'Instructions'],
        rows: [
          [
            '1',
            'Panadol 500 mg Tablet\n(Paracetamol)',
            '1 tablet, Oral',
            'Three times a day',
            '5 days, Qty 15',
            'After food\nکھانے کے بعد',
          ],
        ],
      },
    },
  ],
};

/** The portal keeps one cache for the page, so each test loads the page afresh. */
async function open() {
  vi.resetModules();
  const { default: PortalApp } = await import('./PortalApp');
  render(<PortalApp />);
}

let me: PortalMeDto | null;
beforeEach(() => {
  me = ME;
  server.use(
    mswHttp.get(at('/me'), () => (me ? ok(me) : fail(401, 'UNAUTHORIZED', 'Please sign in.'))),
    mswHttp.get(at('/overview'), () => ok(OVERVIEW)),
  );
});

describe('the patients’ portal', () => {
  it('says what is missing at the sign-in, then signs in', async () => {
    me = null;
    const sent: unknown[] = [];
    server.use(
      mswHttp.post(at('/login'), async ({ request }) => {
        sent.push(await request.json());
        me = ME;
        return new Response(null, { status: 204 });
      }),
    );
    await open();
    const actor = userEvent.setup();

    expect(
      await screen.findByRole('heading', { name: 'Your health record' }, SLOW),
    ).toBeInTheDocument();
    const login = screen.getByLabelText('Sign-in name');
    expect(login).toHaveFocus();
    await actor.type(login, ' ayesha ');
    await actor.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your password.')).toBeInTheDocument();
    expect(sent).toHaveLength(0);

    await actor.type(screen.getByLabelText('Password'), 'test-only-portal-password');
    await actor.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Ayesha Malik' }, SLOW)).toBeInTheDocument();
    expect(sent).toEqual([{ login: 'ayesha', password: 'test-only-portal-password' }]);
  }, 20_000);

  it('says nothing about an empty password while the page behind a good one is on its way', async () => {
    let signedIn = false;
    const waiting: (() => void)[] = [];
    server.use(
      mswHttp.post(at('/login'), () => {
        signedIn = true;
        return new Response(null, { status: 204 });
      }),
      mswHttp.get(at('/me'), async () => {
        if (!signedIn) return fail(401, 'UNAUTHORIZED', 'Please sign in.');
        await new Promise<void>((done) => waiting.push(done));
        return ok(ME);
      }),
    );
    await open();
    const actor = userEvent.setup();
    await actor.type(await screen.findByLabelText('Sign-in name', {}, SLOW), 'ayesha');
    await actor.type(screen.getByLabelText('Password'), 'test-only-portal-password');
    await actor.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByLabelText('Password')).toHaveValue(''));
    expect(screen.queryByText('Enter your password.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await waitFor(() => expect(waiting).not.toHaveLength(0));
    for (const arrive of waiting) arrive();
    expect(await screen.findByRole('heading', { name: 'Ayesha Malik' }, SLOW)).toHaveFocus();
  }, 20_000);

  it('puts the next appointment first and reads a prescription as a list of medicines', async () => {
    server.use(mswHttp.get(at('/records/prescription/7'), () => ok(PRESCRIPTION)));
    await open();
    const actor = userEvent.setup();

    const next = (await screen.findByRole('heading', { name: 'Next appointment' }, SLOW)).closest(
      'section',
    )!;
    expect(within(next).getAllByText(/Main branch$/)[0]).toHaveTextContent('Dr. Next');
    expect(within(next).getByText('Seen')).toBeInTheDocument();

    await actor.click(screen.getByRole('button', { name: /^Prescription/ }));
    expect(await screen.findByRole('heading', { name: 'Prescription', level: 1 })).toHaveFocus();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent);
    expect(headings).toEqual(['Medicines', 'Diagnosis']);
    // Everything the doctor wrote about the medicine is there.
    for (const words of [
      'Panadol 500 mg Tablet',
      '(Paracetamol)',
      '1 tablet, Oral',
      'Three times a day',
      '5 days',
      'Quantity: 15',
      'After food',
      'کھانے کے بعد',
    ])
      expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print or save as PDF' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+92 42 3555 0100' })).toHaveAttribute(
      'href',
      'tel:+924235550100',
    );

    // The clinic's own page stays one press away.
    await actor.click(screen.getByRole('button', { name: 'See it as printed' }));
    expect(screen.getByTitle('Prescription')).toHaveAttribute('sandbox', '');

    await actor.click(screen.getByRole('button', { name: 'Back to my records' }));
    expect(await screen.findByRole('heading', { name: 'Records' })).toBeInTheDocument();
  }, 20_000);

  it('saves the contact details, and changes the password only when both are the same', async () => {
    const saved: unknown[] = [];
    const changed: unknown[] = [];
    server.use(
      mswHttp.put(at('/contact'), async ({ request }) => {
        saved.push(await request.json());
        return ok(ME);
      }),
      mswHttp.post(at('/change-password'), async ({ request }) => {
        changed.push(await request.json());
        me = null;
        return new Response(null, { status: 204 });
      }),
    );
    await open();
    const actor = userEvent.setup();

    await actor.click(await screen.findByRole('tab', { name: 'My details' }, SLOW));
    await actor.click(screen.getByLabelText('The clinic may email me'));
    await actor.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(saved).toEqual([
        {
          phone: '+92 321 5550010',
          email: null,
          address: '12 Garden Road',
          city: 'Lahore',
          allowEmail: true,
          allowSms: true,
        },
      ]),
    );
    expect(await screen.findByText('Saved')).toBeInTheDocument();

    await actor.type(screen.getByLabelText('Current password'), 'test-only-old');
    await actor.type(screen.getByLabelText('New password'), 'test-only-new-1');
    await actor.type(screen.getByLabelText('New password again'), 'test-only-new-2');
    await actor.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('The two passwords are not the same.')).toBeInTheDocument();
    expect(changed).toHaveLength(0);

    await actor.type(screen.getByLabelText('New password again'), '{Backspace}1');
    await actor.click(screen.getByRole('button', { name: 'Change password' }));
    expect(
      await screen.findByText('Your password is changed. Sign in with the new one.', {}, SLOW),
    ).toBeInTheDocument();
    expect(changed).toEqual([{ currentPassword: 'test-only-old', newPassword: 'test-only-new-1' }]);
  }, 20_000);

  it('writes every date the same way, whatever the clinic’s own screens use', async () => {
    await open();
    const row = await screen.findByRole('button', { name: /^Prescription/ }, SLOW);
    // The clinic's setting is DD/MM/YYYY, which another country reads as the tenth of January.
    expect(row).toHaveTextContent(/1\sOct\s2026/);
    expect(row).toHaveTextContent('Number RX-000001');
    const next = screen.getByRole('heading', { name: 'Next appointment' }).closest('section')!;
    expect(next).toHaveTextContent(/\w+day, \d{1,2}\s[A-Z][a-z]{2}\s\d{4}, /);
    expect(next).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}/);
  }, 20_000);

  it('goes back from a record to its row with the phone’s own Back', async () => {
    server.use(mswHttp.get(at('/records/prescription/7'), () => ok(PRESCRIPTION)));
    await open();
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: /^Prescription/ }, SLOW));
    expect(await screen.findByRole('heading', { name: 'Prescription', level: 1 })).toBeVisible();

    window.history.back();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Prescription/ })).toHaveFocus(),
    );
    expect(screen.queryByRole('heading', { name: 'Prescription' })).not.toBeInTheDocument();
  }, 20_000);

  it('says that they are still signed in when signing out fails', async () => {
    server.use(
      mswHttp.post(at('/logout'), () => fail(500, 'INTERNAL_ERROR', 'Something went wrong.')),
    );
    await open();
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: 'Sign out' }, SLOW));
    expect(await screen.findByRole('alert')).toHaveTextContent('You are still signed in');
    expect(screen.getByRole('heading', { name: 'Ayesha Malik' })).toBeInTheDocument();
  }, 20_000);

  it('says why, on the sign-in page, when the session ended while they were reading', async () => {
    server.use(
      mswHttp.get(at('/records/prescription/7'), () =>
        fail(401, 'UNAUTHORIZED', 'Please sign in.'),
      ),
    );
    await open();
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: /^Prescription/ }, SLOW));
    expect(await screen.findByText(/^You were signed out after a while/)).toBeInTheDocument();
    expect(screen.getByLabelText('Sign-in name')).toHaveFocus();
    expect(screen.queryByText('Ayesha Malik')).not.toBeInTheDocument();
  }, 20_000);

  it('does not call a change saved that was typed while the last save was on its way', async () => {
    const waiting: (() => void)[] = [];
    server.use(
      mswHttp.put(at('/contact'), async () => {
        await new Promise<void>((done) => waiting.push(done));
        return ok(ME);
      }),
    );
    await open();
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('tab', { name: 'My details' }, SLOW));
    await actor.type(screen.getByLabelText('City'), ' Cantt');
    await actor.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
    await actor.type(screen.getByLabelText('Address'), ', Block B');
    await waitFor(() => expect(waiting).toHaveLength(1));
    for (const answer of waiting) answer();
    expect(await screen.findByText('Not saved yet')).toBeInTheDocument();
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  }, 20_000);

  it('keeps what was typed in the details while the records are looked at', async () => {
    await open();
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('tab', { name: 'My details' }, SLOW));
    await actor.type(screen.getByLabelText('City'), ' Cantt');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
    await actor.click(screen.getByRole('tab', { name: 'My records' }));
    await actor.click(screen.getByRole('tab', { name: 'My details' }));
    expect(screen.getByLabelText('City')).toHaveValue('Lahore Cantt');
  }, 20_000);
});
