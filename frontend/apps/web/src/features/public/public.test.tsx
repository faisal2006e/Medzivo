import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { SITE } from './content';
import { priceText, type PriceList } from './prices';
import PublicSite from './PublicSite';

const PRICES: PriceList = {
  currency: 'PKR',
  trialDays: 14,
  plans: [
    {
      id: 1,
      name: 'Starter',
      monthlyPrice: '3000.00',
      maxBranches: 1,
      maxDoctors: 1,
      maxUsers: 3,
      description: 'One doctor.',
    },
    {
      id: 2,
      name: 'Standard',
      monthlyPrice: '7500.00',
      maxBranches: 2,
      maxDoctors: null,
      maxUsers: 15,
      description: null,
    },
  ],
};

/** `GET /public/plans`: the admin portal's plans, as the website is given them. */
const plans = (list: PriceList = PRICES) => mswHttp.get(apiPath('/public/plans'), () => ok(list));

const pricing = async () =>
  (await screen.findByRole('heading', { name: SITE.pricing.title })).closest('section')!;

describe('the public website', () => {
  it('says what Medzivo is, and sends a clinic that has one to its own address', async () => {
    server.use(plans(), open(false));
    renderWithProviders(<PublicSite />);

    expect(
      await screen.findByRole('heading', { name: SITE.hero.title, level: 1 }),
    ).toBeInTheDocument();
    for (const [, id] of SITE.menu) expect(document.getElementById(id)).not.toBeNull();
    expect(screen.getAllByRole('link', { name: SITE.signIn })[0]).toHaveAttribute(
      'href',
      expect.stringContaining('app.'),
    );
  });

  it.each([true, false])(
    'speaks of a second step at sign-in only where there is one (%s)',
    async (authenticator) => {
      server.use(plans(), open(false));
      renderWithProviders(<PublicSite />, { host: { authenticator } });
      expect(await screen.findByText(SITE.privacy.items[0].title)).toBeInTheDocument();
      expect(screen.queryAllByText(SITE.privacy.secondStep.title)).toHaveLength(
        authenticator ? 1 : 0,
      );
    },
  );

  it('shows the prices the admin portal keeps', async () => {
    server.use(plans(), open(false));
    renderWithProviders(<PublicSite />);
    const section = await pricing();

    expect(await within(section).findByText(/3,000/)).toBeInTheDocument();
    expect(within(section).getByText(/7,500/)).toBeInTheDocument();
    expect(within(section).getByText(SITE.pricing.noLimit)).toBeInTheDocument();
    // No trial is promised while nobody can sign up for one.
    expect(within(section).queryByText(/14 days/)).not.toBeInTheDocument();
  });

  it('is readable, and says so about the prices, when the server does not answer', async () => {
    server.use(
      mswHttp.get(apiPath('/public/plans'), () => Response.error()),
      mswHttp.get(apiPath('/public/sign-up'), () => Response.error()),
    );
    renderWithProviders(<PublicSite />);

    expect(await screen.findByText(SITE.pricing.failed)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: SITE.hero.title, level: 1 })).toBeInTheDocument();
  });

  it('writes a whole price without decimals', () => {
    expect(priceText('3000.00', 'PKR')).toMatch(/3,000$/);
    expect(priceText('19.50', 'GBP')).toBe('£19.50');
  });
});

/**
 * Signing up on the website. The form is only there when Medzivo is taking sign-ups,
 * and it creates nothing: the link it emails is what makes the clinic.
 */
/** `GET /public/sign-up`: whether the website offers the form at all. */
const open = (isOpen: boolean) =>
  mswHttp.get(apiPath('/public/sign-up'), () => ok({ open: isOpen }));

/** The address the link in the email lands on, with the code it carries. */
const welcomeAt = (hash: string) => window.history.replaceState(null, '', `/welcome${hash}`);

describe('signing up on the website', () => {
  it('offers no form, and no trial, until Medzivo is taking sign-ups', async () => {
    server.use(plans(), open(false));
    renderWithProviders(<PublicSite />);

    expect(
      await screen.findByRole('heading', { name: SITE.hero.title, level: 1 }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(SITE.signUp.code)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: SITE.signUp.cta })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: SITE.hero.primary })[0]).toHaveAttribute(
      'href',
      '#pricing',
    );
  });

  it('says whom to write to instead, and asks nothing about a trial nobody can start', async () => {
    server.use(plans(), open(false));
    renderWithProviders(<PublicSite />);

    const write = await screen.findByRole('link', { name: SITE.contactUs.cta });
    expect(write).toHaveAttribute('href', expect.stringContaining(`mailto:${SITE.contact}`));
    expect(write.closest('section')).toHaveAttribute('id', 'start');
    expect(screen.queryByText('What happens after the trial?')).not.toBeInTheDocument();
    expect(screen.getByText('What happens if a payment is late?')).toBeInTheDocument();
  });

  it('shows on the plan that the plan cannot be had any more', async () => {
    const user = userEvent.setup();
    server.use(
      plans(),
      open(true),
      mswHttp.post(apiPath('/public/sign-up'), () =>
        fail(422, 'VALIDATION_FAILED', 'Check the form.', {
          fields: { PlanId: ['Choose one of the plans on the page.'] },
        }),
      ),
    );
    renderWithProviders(<PublicSite />);

    await user.type(await screen.findByLabelText(/^Clinic name/), 'Greenfield');
    await user.type(screen.getByLabelText(/^Your name/), 'Someone');
    await user.type(screen.getByLabelText(/^Email/), 'someone@example.test');
    await user.click(screen.getByRole('button', { name: SITE.signUp.submit }));

    expect(await screen.findByText('Choose one of the plans on the page.')).toBeInTheDocument();
    expect(screen.getByLabelText(SITE.signUp.plan)).toHaveFocus();
  });

  it('asks for an address and a name, and says to look in the inbox — having created nothing', async () => {
    const user = userEvent.setup();
    const asked: unknown[] = [];
    server.use(
      plans(),
      open(true),
      mswHttp.post(apiPath('/public/sign-up'), async ({ request }) => {
        asked.push(await request.json());
        return ok({ email: 'imran@cityheart.test' });
      }),
    );
    renderWithProviders(<PublicSite />);

    // Every "start" on the page now leads to the form.
    expect((await screen.findAllByRole('link', { name: SITE.signUp.cta }))[0]).toHaveAttribute(
      'href',
      '#start',
    );

    // Chosen on the price list, and carried to the form.
    await user.click(await screen.findByRole('link', { name: `${SITE.signUp.cta}: Standard` }));
    expect(screen.getByLabelText(SITE.signUp.plan)).toHaveValue('2');

    // Typed as a person would type it; kept as an address.
    await user.type(screen.getByLabelText(/^Clinic’s web address/), 'City Heart');
    expect(screen.getByText('city-heart.localhost')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Clinic name/), 'City Heart');
    await user.type(screen.getByLabelText(/^Your name/), 'Imran Rahat');
    await user.type(screen.getByLabelText(/^Email/), 'imran@cityheart.test');
    await user.click(screen.getByRole('button', { name: SITE.signUp.submit }));

    expect(await screen.findByRole('heading', { name: SITE.signUp.sentTitle })).toHaveFocus();
    expect(screen.getByText(/We sent a link to imran@cityheart.test/)).toBeInTheDocument();
    expect(asked).toEqual([
      {
        code: 'city-heart',
        businessName: 'City Heart',
        contactName: 'Imran Rahat',
        email: 'imran@cityheart.test',
        phone: null,
        planId: 2,
      },
    ]);
  });

  it('makes an address of whole words from a long name, and asks for another one after a mistake', async () => {
    const user = userEvent.setup();
    server.use(
      plans(),
      open(true),
      mswHttp.post(apiPath('/public/sign-up'), () => ok({ email: 'wrong@example.test' })),
    );
    renderWithProviders(<PublicSite />);

    await user.type(
      await screen.findByLabelText(/^Clinic name/),
      'Lakeside Medical Centre and Family Clinic',
    );
    expect(screen.getByLabelText(/^Clinic’s web address/)).toHaveValue('lakeside-medical-centre');
    await user.type(screen.getByLabelText(/^Your name/), 'Someone');
    await user.type(screen.getByLabelText(/^Email/), 'wrong@example.test');
    await user.click(screen.getByRole('button', { name: SITE.signUp.submit }));
    await user.click(await screen.findByRole('button', { name: SITE.signUp.again }));

    expect(screen.getByLabelText(/^Clinic’s web address/)).toHaveFocus();
    expect(screen.getByLabelText(/^Clinic’s web address/)).toHaveValue('');
    expect(screen.getByLabelText(/^Your name/)).toHaveValue('Someone');
  });

  it('puts what the server says about a taken address on the address itself', async () => {
    const user = userEvent.setup();
    server.use(
      plans(),
      open(true),
      mswHttp.post(apiPath('/public/sign-up'), () =>
        fail(409, 'CLINIC_CODE_TAKEN', 'That address is taken. Try another.', {
          fields: { code: ['That address is taken.'] },
        }),
      ),
    );
    renderWithProviders(<PublicSite />);

    await user.type(await screen.findByLabelText(/^Clinic’s web address/), 'greenfield');
    await user.type(screen.getByLabelText(/^Clinic name/), 'Greenfield');
    await user.type(screen.getByLabelText(/^Your name/), 'Someone');
    await user.type(screen.getByLabelText(/^Email/), 'someone@example.test');
    await user.click(screen.getByRole('button', { name: SITE.signUp.submit }));

    expect(await screen.findByText('That address is taken.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Clinic’s web address/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('will not send a form that is missing the things only the person can give', async () => {
    const user = userEvent.setup();
    let posted = 0;
    server.use(
      plans(),
      open(true),
      mswHttp.post(apiPath('/public/sign-up'), () => {
        posted += 1;
        return ok({ email: 'nobody@example.test' });
      }),
    );
    renderWithProviders(<PublicSite />);

    await user.click(await screen.findByRole('button', { name: SITE.signUp.submit }));
    expect(await screen.findByText(SITE.signUp.codeInvalid)).toBeInTheDocument();
    expect(screen.getAllByText(SITE.signUp.required)).toHaveLength(2);
    expect(screen.getByText(SITE.signUp.emailInvalid)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Clinic name/)).toHaveFocus();
    expect(posted).toBe(0);
  });
});

describe('the link in the sign-up email', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('is what creates the clinic, and shows the password once', async () => {
    const opened: unknown[] = [];
    server.use(
      plans(),
      mswHttp.get(apiPath('/public/sign-up'), () => ok({ open: true })),
      mswHttp.post(apiPath('/public/sign-up/verify'), async ({ request }) => {
        opened.push(await request.json());
        return ok({
          code: 'city-heart',
          address: 'https://city-heart.medzivo.test/',
          username: 'admin',
          oneTimePassword: 'Kp7#vX2-qR9?mT4w',
          emailed: true,
        });
      }),
    );
    welcomeAt(`#token=${'a1'.repeat(32)}`);
    renderWithProviders(<PublicSite />);

    expect(await screen.findByRole('heading', { name: SITE.welcome.title })).toBeInTheDocument();
    expect(opened).toEqual([{ token: 'a1'.repeat(32) }]);
    expect(screen.getByText('city-heart.localhost')).toBeInTheDocument();
    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.getByText('Kp7#vX2-qR9?mT4w')).toBeInTheDocument();
    expect(screen.getByText(SITE.welcome.emailed)).toBeInTheDocument();
    // Spent: the token is not left in the address bar for the next person at that computer.
    expect(window.location.hash).toBe('');
  });

  it('says plainly when a link has been used already, and offers to start again', async () => {
    server.use(
      plans(),
      mswHttp.get(apiPath('/public/sign-up'), () => ok({ open: true })),
      mswHttp.post(apiPath('/public/sign-up/verify'), () =>
        fail(422, 'INVALID_CODE', 'This link has been used already, or it has run out.'),
      ),
    );
    welcomeAt(`#token=${'b2'.repeat(32)}`);
    renderWithProviders(<PublicSite />);

    expect(
      await screen.findByRole('heading', { name: SITE.welcome.failedTitle }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('This link has been used already, or it has run out.'),
    ).toBeInTheDocument();
    // Somebody opening the email a second time has a clinic already, and is told so.
    expect(screen.getByText(SITE.welcome.usedBefore)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: SITE.welcome.again })).toHaveAttribute(
      'href',
      '/#start',
    );
  });

  it('does not blame the link when it is the server that failed', async () => {
    server.use(
      plans(),
      open(true),
      mswHttp.post(apiPath('/public/sign-up/verify'), () =>
        fail(500, 'INTERNAL_ERROR', 'Something went wrong.'),
      ),
    );
    welcomeAt(`#token=${'d4'.repeat(32)}`);
    renderWithProviders(<PublicSite />);

    expect(
      await screen.findByRole('heading', { name: SITE.welcome.lostTitle }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SITE.welcome.retry })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: SITE.welcome.again })).not.toBeInTheDocument();
  });

  it('does not call the link broken when no answer came, and tries it again', async () => {
    const user = userEvent.setup();
    const opened: unknown[] = [];
    server.use(
      plans(),
      open(true),
      mswHttp.post(apiPath('/public/sign-up/verify'), async ({ request }) => {
        opened.push(await request.json());
        return opened.length === 1
          ? Response.error()
          : ok({
              code: 'city-heart',
              address: 'https://city-heart.medzivo.test/',
              username: 'admin',
              oneTimePassword: 'Kp7#vX2-qR9?mT4w',
              emailed: false,
            });
      }),
    );
    welcomeAt(`#token=${'c3'.repeat(32)}`);
    renderWithProviders(<PublicSite />);

    expect(
      await screen.findByRole('heading', { name: SITE.welcome.lostTitle }),
    ).toBeInTheDocument();
    expect(screen.queryByText(SITE.welcome.failedTitle)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: SITE.welcome.retry }));

    expect(await screen.findByRole('heading', { name: SITE.welcome.title })).toHaveFocus();
    expect(screen.getByText(SITE.welcome.notEmailed)).toBeInTheDocument();
    expect(opened).toEqual([{ token: 'c3'.repeat(32) }, { token: 'c3'.repeat(32) }]);
  });

  it('asks for the whole link when the address carries no code at all', async () => {
    server.use(
      plans(),
      mswHttp.get(apiPath('/public/sign-up'), () => ok({ open: true })),
    );
    welcomeAt('');
    renderWithProviders(<PublicSite />);

    expect(await screen.findByText(SITE.welcome.noToken)).toBeInTheDocument();
  });
});
