import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { setAccessToken } from '@/api/client';
import { apiPath, fail, ok, server } from '@/test/server';
import { browserNavigation, type HostDto } from './host';
import { clinicCodeFrom } from './HostPages';

/**
 * The first question the app asks (docs/20 §1): what is this address? The answer decides which
 * app runs — a clinic's, the admin portal, the clinic finder — or which page says why neither.
 */

const SLOW = { timeout: 10_000 };

function host(answer: Partial<HostDto>) {
  server.use(
    mswHttp.get(apiPath('/public/host'), () =>
      ok({ mode: 'multi', kind: 'clinic', baseDomain: 'medicore.test', clinic: null, ...answer }),
    ),
  );
}

afterEach(() => {
  setAccessToken(null);
});

describe('the address decides the app', () => {
  it('runs the clinic app with one clinic per installation, as before Medzivo', async () => {
    server.use(
      mswHttp.get(apiPath('/public/host'), () =>
        ok({ mode: 'single', kind: 'clinic', baseDomain: null, clinic: null }),
      ),
      mswHttp.post(apiPath('/auth/refresh'), () => fail(401, 'SESSION_EXPIRED', 'No session.')),
    );
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Sign in' }, SLOW)).toBeInTheDocument();
  });

  it('takes an API that does not know the question for one clinic per installation', async () => {
    server.use(
      mswHttp.get(apiPath('/public/host'), () => fail(404, 'NOT_FOUND', 'No such endpoint.')),
      mswHttp.post(apiPath('/auth/refresh'), () => fail(401, 'SESSION_EXPIRED', 'No session.')),
    );
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Sign in' }, SLOW)).toBeInTheDocument();
  });

  it('sends a visitor of the finder to the address of the clinic they type', async () => {
    host({ kind: 'finder' });
    const assign = vi.spyOn(browserNavigation, 'assign').mockImplementation(() => undefined);
    render(<App />);

    const field = await screen.findByLabelText('Clinic address', {}, SLOW);
    expect(screen.getByText('.medicore.test')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the Medzivo website' })).toHaveAttribute(
      'href',
      `http://medicore.test:${window.location.port}/`,
    );
    const actor = userEvent.setup();

    await actor.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your clinic’s address.');
    expect(field).toHaveFocus();

    await actor.type(field, '-bad-');
    await actor.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('only letters, numbers and dashes');
    expect(assign).not.toHaveBeenCalled();

    await actor.clear(field);
    await actor.type(field, 'Greenfield');
    await actor.click(screen.getByRole('button', { name: 'Continue' }));
    expect(assign).toHaveBeenCalledWith(`http://greenfield.medicore.test:${window.location.port}/`);
  });

  it('says so when no clinic has the address, with the way to the finder', async () => {
    host({ kind: 'unknown' });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'No clinic at this address' }, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Find your clinic/ })).toHaveAttribute(
      'href',
      `http://app.medicore.test:${window.location.port}/`,
    );
  });

  it('closes a suspended clinic before anyone signs in, with who to contact', async () => {
    host({
      clinic: {
        code: 'greenfield',
        name: 'Greenfield Stores',
        status: 'suspended',
        trialEndsAt: null,
        paidUntil: '2026-09-10',
        readOnlyFrom: null,
        contact: 'help@medicore.test',
      },
    });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'This clinic is suspended' }, SLOW),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Nobody can sign in to Greenfield Stores at the moment.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'help@medicore.test' })).toHaveAttribute(
      'href',
      'mailto:help@medicore.test',
    );
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
  });

  it('offers to try again when Medzivo cannot be reached, and starts once it answers', async () => {
    let calls = 0;
    server.use(
      mswHttp.get(apiPath('/public/host'), () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.error()
          : ok({ mode: 'multi', kind: 'unknown', baseDomain: 'medicore.test', clinic: null });
      }),
    );
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Medzivo cannot be reached' }, SLOW),
    ).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'No clinic at this address' }, SLOW),
    ).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('loads the admin portal on the admin address, signed out to its own sign-in', async () => {
    host({ kind: 'platform' });
    server.use(
      mswHttp.post(apiPath('/platform/auth/refresh'), () =>
        fail(401, 'SESSION_EXPIRED', 'No session.'),
      ),
    );
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Sign in to the admin portal' }, SLOW),
    ).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Medzivo Admin'));
  });
});

describe('clinicCodeFrom', () => {
  it.each([
    ['greenfield', 'greenfield'],
    ['  Greenfield ', 'greenfield'],
    ['greenfield.medicore.local', 'greenfield'],
    ['https://greenfield.medicore.local/login?x=1', 'greenfield'],
    ['GREENFIELD.MEDICORE.LOCAL:443', 'greenfield'],
    ['other.example.com', 'other.example.com'],
  ])('reads %j as %j', (typed, code) => {
    expect(clinicCodeFrom(typed, 'medicore.local')).toBe(code);
  });
});
