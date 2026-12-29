import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderWithProviders } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import type { MeDto, RegionalSettingsDto } from '@/types/auth';
import { P } from '@/types/permissions';
import { DEFAULT_REGIONAL, fmt } from '@/utils/format';
import RegionalSettingsPage from './RegionalSettingsPage';
import type { RegionalChoicesDto } from './types';

/**
 * Settings → Language & region against MSW: the UK defaults, a country's usual
 * settings, saving (and the app following at once), the server's field errors,
 * and the read-only view.
 */

const NBSP = '\u00A0';

const CHOICES: RegionalChoicesDto = {
  locales: ['en'],
  countries: ['DE', 'GB', 'PK', 'US'],
  currencies: ['EUR', 'GBP', 'PKR', 'USD'],
  dateFormats: [
    'DD/MM/YYYY',
    'MM/DD/YYYY',
    'YYYY-MM-DD',
    'DD-MM-YYYY',
    'DD.MM.YYYY',
    'D MMM YYYY',
    'MMM D, YYYY',
  ],
  timeFormats: ['24h', '12h'],
  numberFormats: ['intl', 'southAsian', 'european', 'spaced', 'swiss'],
  currencyDisplays: ['symbol', 'code'],
  maxCurrencyDecimals: 3,
  maxWeekendDays: 3,
};

/** What `GET /settings/regional/defaults?country=DE` answers. */
const GERMANY: RegionalSettingsDto = {
  ...DEFAULT_REGIONAL,
  country: 'DE',
  timeZone: 'Europe/Berlin',
  dateFormat: 'DD.MM.YYYY',
  numberFormat: 'european',
  currency: 'EUR',
  phoneCode: '+49',
};

const MANAGER = makeUser({ permissions: [P.Settings.View, P.Settings.Update] });

function serve(settings: RegionalSettingsDto = DEFAULT_REGIONAL) {
  server.use(mswHttp.get(apiPath('/settings/regional'), () => ok({ settings, choices: CHOICES })));
}

function renderPage(user: MeDto = MANAGER) {
  const refreshMe = vi.fn<() => Promise<MeDto>>(async () => user);
  renderWithProviders(<RegionalSettingsPage />, { auth: fakeAuth(user, { refreshMe }) });
  return { refreshMe };
}

const preview = () => screen.getByRole('complementary', { name: 'Preview' });

describe('Language & region', () => {
  it('opens on the United Kingdom: pounds, day-first dates, a Saturday–Sunday weekend', async () => {
    serve();
    renderPage();

    expect(await screen.findByRole('combobox', { name: 'Country' })).toHaveTextContent(
      'United Kingdom',
    );
    expect(screen.getByRole('heading', { name: 'Language & region', level: 1 })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Currency' })).toHaveTextContent('British Pound');
    expect(screen.getByRole('combobox', { name: 'Date format' })).toHaveTextContent('05/09/2026');
    expect(screen.getByRole('combobox', { name: 'Time zone' })).toHaveTextContent('Europe/London');
    expect(screen.getByRole('radio', { name: '09:05' })).toBeChecked();

    expect(within(preview()).getByText('£1,234,567.50')).toBeInTheDocument();
    expect(within(preview()).getByText('1,234,567.89')).toBeInTheDocument();
    expect(within(preview()).getByText('+44 1234 567890')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saturday' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Sunday' })).toHaveAttribute('aria-pressed', 'true');
    // Nothing changed yet: nothing to save.
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it("fills in a country's usual settings, saves them and switches the whole app over", async () => {
    serve();
    let asked: string | null = null;
    let saved: unknown = null;
    server.use(
      mswHttp.get(apiPath('/settings/regional/defaults'), ({ request }) => {
        asked = new URL(request.url).searchParams.get('country');
        return ok(GERMANY);
      }),
      mswHttp.put(apiPath('/settings/regional'), async ({ request }) => {
        saved = await request.json();
        return ok(saved);
      }),
    );
    const { refreshMe } = renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('combobox', { name: 'Country' }));
    await user.click(await screen.findByRole('option', { name: /Germany/ }));
    await user.click(screen.getByRole('button', { name: 'Use the usual settings for Germany' }));

    expect(asked).toBe('DE');
    // The preview follows the draft before anything is saved (Testing Library
    // reads the no-break space before the sign as a space)…
    expect(await within(preview()).findByText('1.234.567,50 €')).toBeInTheDocument();
    expect(fmt().money('5')).toBe('£5.00');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    // …and every screen follows once it is.
    await waitFor(() => expect(fmt().money('5')).toBe(`5,00${NBSP}€`));
    expect(saved).toMatchObject({ country: 'DE', currency: 'EUR', locale: 'en', phoneCode: '+49' });
    expect(fmt().settings.timeZone).toBe('Europe/Berlin');
    // The toast, and its copy in the live region that announces it.
    expect(await screen.findAllByText(/Language and region saved/)).not.toHaveLength(0);
    await waitFor(() => expect(refreshMe).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it("puts the server's field errors on their settings and changes nothing", async () => {
    serve();
    server.use(
      mswHttp.put(apiPath('/settings/regional'), () =>
        fail(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', {
          fields: {
            weekendDays: ['Choose at most 3 weekend days.'],
            currency: ['Unknown currency.'],
          },
        }),
      ),
    );
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Friday' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Choose at most 3 weekend days.')).toBeInTheDocument();
    expect(screen.getByText('Unknown currency.')).toBeInTheDocument();
    expect(screen.getByText('Some settings need attention')).toBeInTheDocument();
    expect(fmt().money('5')).toBe('£5.00');
  });

  it('keeps a choice made while the last ones are being saved', async () => {
    let current = DEFAULT_REGIONAL;
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    const saves: RegionalSettingsDto[] = [];
    server.use(
      mswHttp.get(apiPath('/settings/regional'), () => ok({ settings: current, choices: CHOICES })),
      mswHttp.put(apiPath('/settings/regional'), async ({ request }) => {
        saves.push((await request.json()) as RegionalSettingsDto);
        await held;
        current = saves.at(-1)!;
        return ok(current);
      }),
    );
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Friday' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves).toHaveLength(1));
    await user.click(screen.getByRole('radio', { name: '9:05 am' }));
    release();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled());
    expect(screen.getByRole('radio', { name: '9:05 am' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[0]).toMatchObject({ timeFormat: '24h' });
    expect(saves[1]).toMatchObject({ timeFormat: '12h' });
    expect(saves[1]!.weekendDays).toContain(5);
  });

  it('allows at most three weekend days', async () => {
    serve();
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Friday' }));

    expect(screen.getByRole('button', { name: 'Friday' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Monday' })).toBeDisabled();
    // A chosen day can still be taken off.
    expect(screen.getByRole('button', { name: 'Sunday' })).toBeEnabled();
  });

  it('shows the settings read-only without Settings.Update', async () => {
    serve();
    renderPage(makeUser({ permissions: [P.Settings.View] }));

    expect(
      await screen.findByText('Your role can see these settings but not change them.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Country' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Friday' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: '09:05' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    // The preview still shows how the business writes things.
    expect(within(preview()).getByText('£1,234,567.50')).toBeInTheDocument();
  });
});
