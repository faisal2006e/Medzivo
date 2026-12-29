import { screen, waitFor } from '@testing-library/react';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import i18next from '@/i18n';
import { rememberedBusinessName } from '@/features/auth/businessName';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { DEFAULT_REGIONAL, fmt } from '@/utils/format';
import AuthLayout from './AuthLayout';

const NBSP = '\u00A0';

/**
 * The sign-in shell asks who the business is before anyone signs in
 * (`GET /public/regional`): its name over the form, and its formats — so a
 * lockout time reads the way the clinic writes times.
 */

function renderSignIn() {
  return renderRoutes(
    [{ element: <AuthLayout />, children: [{ path: '/login', element: <p>form</p> }] }],
    {
      initialEntries: ['/login'],
      auth: fakeAuth(null),
    },
  );
}

describe('sign-in shell', () => {
  it("shows the business's name and applies its regional settings", async () => {
    server.use(
      mswHttp.get(apiPath('/public/regional'), () =>
        ok({
          businessName: 'Hamburg Deli',
          regional: {
            ...DEFAULT_REGIONAL,
            country: 'DE',
            timeZone: 'Europe/Berlin',
            numberFormat: 'european',
            currency: 'EUR',
          },
        }),
      ),
    );
    renderSignIn();

    expect(await screen.findByText('Hamburg Deli')).toBeInTheDocument();
    await waitFor(() => expect(fmt().money('5')).toBe(`5,00${NBSP}€`));
    expect(fmt().settings.timeZone).toBe('Europe/Berlin');
    expect(rememberedBusinessName()).toBe('Hamburg Deli');
    expect(i18next.language).toBe('en');
  });

  it('still works when the server cannot say: the product name and the UK defaults', async () => {
    server.use(
      mswHttp.get(apiPath('/public/regional'), () => fail(500, 'INTERNAL_ERROR', 'Down.')),
    );
    renderSignIn();

    expect(await screen.findByText('form')).toBeInTheDocument();
    expect(screen.getByText('Medzivo')).toBeInTheDocument();
    expect(fmt().money('5')).toBe('£5.00');
  });
});
