import { useEffect, useState } from 'react';
import { MedzivoLogo } from '@/components/brand/MedzivoLogo';
import { buttonClass } from '@/components/ui/Button';
import { addressUnder, useHost } from '@/app/host';
import { SITE } from './content';
import consultation from './pictures/consultation.webp';
import consultationPhone from './pictures/consultation-phone.webp';
import laboratory from './pictures/laboratory.webp';
import laboratoryPhone from './pictures/laboratory-phone.webp';
import record from './pictures/record.webp';
import recordPhone from './pictures/record-phone.webp';
import { PrescriptionPicture } from './PrescriptionPicture';
import { cheapest, priceText, usePrices, type PricedPlan, type Prices } from './prices';
import { ContactSection, StartSection, useSignUpOpen, WelcomePage } from './SignUp';
import { Part, PartHeading, SPACE, SPLIT, WIDTH } from './Part';

/**
 * Medzivo's public website, at the bare domain: what it does, what it costs, and signing up. One page
 * and its own chunk: nobody signing in to a clinic downloads it. With sign-up closed, or the server out
 * of reach, everything but the form and the prices is still there to read, and an address to write to
 * stands where the form would be.
 *
 * It is laid out as the product's own forms are: what a part is about stands down the start edge, and
 * the part itself beside it.
 */
export default function PublicSite() {
  const host = useHost();
  const domain = host.baseDomain ?? window.location.hostname.replace(/^www\./, '');
  const open = useSignUpOpen();
  const prices = usePrices();
  const [planId, setPlanId] = useState<number | null>(null);
  useArrival(open !== null && prices.status !== 'loading');
  const welcome = /^\/welcome\/?$/i.test(window.location.pathname);

  useEffect(() => {
    document.title = welcome ? SITE.welcome.pageTitle : SITE.title;
  }, [welcome]);

  // The link in a sign-up email: opening it is what creates the clinic.
  if (welcome) return <WelcomePage domain={domain} />;

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <TopBar domain={domain} />
      <main id="main">
        <Hero open={open} prices={prices} />
        <Features />
        <Prescriptions />
        <Privacy />
        <Pricing prices={prices} open={open === true} onChoose={setPlanId} />
        {open === null ? null : open ? (
          <StartSection domain={domain} prices={prices.list} planId={planId} onPlan={setPlanId} />
        ) : (
          <ContactSection />
        )}
        <Questions trial={open === true} />
      </main>
      <Footer domain={domain} />
    </div>
  );
}

/**
 * Somebody who came for one part (`/#pricing`, `/#start`) is taken to it. The browser looks for it
 * before the page is drawn and finds nothing, so it is done here, once the parts above it have their
 * height, and only while the reader has not started reading.
 */
function useArrival(settled: boolean) {
  useEffect(() => {
    if (!settled || window.scrollY > 0) return;
    const id = window.location.hash.slice(1);
    if (/^[a-z]+$/.test(id)) document.getElementById(id)?.scrollIntoView?.();
  }, [settled]);
}

function TopBar({ domain }: { domain: string }) {
  return (
    <header className="sticky top-0 z-20 border-b border-rule bg-paper">
      <div className={`${WIDTH} flex h-15 items-center gap-1`}>
        <a href="#main" className="me-auto rounded-md" aria-label="Medzivo">
          <MedzivoLogo size={28} />
        </a>
        <nav className="flex items-center" aria-label="This page">
          {SITE.menu.map(([label, id]) => (
            <a
              key={id}
              href={`#${id}`}
              // A phone has room for the one people look for.
              className={`px-3 py-2.5 text-base text-graphite-600 hover:text-ink ${id === 'pricing' ? '' : 'max-lg:hidden'}`}
            >
              {label}
            </a>
          ))}
        </nav>
        <a href={addressUnder(domain, 'app')} className={`${buttonClass('secondary')} ms-2`}>
          {SITE.signIn}
        </a>
      </div>
    </header>
  );
}

function Hero({ open, prices }: { open: boolean | null; prices: Prices }) {
  const from = prices.list ? cheapest(prices.list) : null;
  const days = open && prices.list ? prices.list.trialDays : 0;
  const note = from
    ? (days > 0 ? SITE.hero.noteTrial : SITE.hero.notePrice)
        .replace('{{days}}', String(days))
        .replace('{{price}}', from)
    : SITE.hero.note;
  // Neither the button nor the line under it changes in front of the reader: until the server has
  // answered, only their place is kept.
  return (
    <section
      className={`${WIDTH} grid gap-x-10 gap-y-12 py-12 sm:py-20 md:grid-cols-[minmax(0,1fr)_21rem] md:items-center lg:grid-cols-[minmax(0,1fr)_27rem] lg:gap-x-16`}
    >
      <div>
        <h1 className="max-w-lg text-3xl leading-[1.12] font-semibold text-balance text-ink sm:text-4xl md:text-3xl md:leading-[1.12] lg:text-4xl lg:leading-[1.12]">
          {SITE.hero.title}
        </h1>
        <p className="mt-5 max-w-lg text-md leading-relaxed text-graphite-700">{SITE.hero.body}</p>
        <div className={`mt-8 flex flex-wrap gap-3 ${open === null ? 'invisible' : ''}`}>
          {open ? (
            <a href="#start" className={buttonClass('primary', 'lg')}>
              {SITE.signUp.cta}
            </a>
          ) : null}
          <a href="#pricing" className={buttonClass(open ? 'secondary' : 'primary', 'lg')}>
            {SITE.hero.primary}
          </a>
        </div>
        <p
          className={`mt-4 text-base text-graphite-600 ${open === null || prices.status === 'loading' ? 'invisible' : ''}`}
        >
          {note}
        </p>
      </div>
      <PrescriptionPicture />
    </section>
  );
}

/** Taken from the running product. What is in them is a demonstration clinic's. */
const PICTURES = {
  record: { wide: [record, 1680, 1112], phone: [recordPhone, 770, 1120] },
  consultation: { wide: [consultation, 2176, 1188], phone: [consultationPhone, 770, 1120] },
  laboratory: { wide: [laboratory, 1576, 912], phone: [laboratoryPhone, 770, 1120] },
} as const;

/** Three screens of the product itself, and the rest in words. */
function Features() {
  return (
    <section id="features" className={`${WIDTH} scroll-mt-15`}>
      <h2 className="border-t border-rule pt-12 text-2xl font-semibold text-balance text-ink sm:pt-16">
        {SITE.features.title}
      </h2>
      {SITE.features.screens.map((screen) => {
        const [wide, wideWidth, wideHeight] = PICTURES[screen.picture].wide;
        const [phone, phoneWidth, phoneHeight] = PICTURES[screen.picture].phone;
        return (
          // The one that shows two columns of its own takes the whole page, or nobody could read it.
          <div
            key={screen.picture}
            className={`${screen.wide ? 'grid gap-y-6' : SPLIT} pt-10 sm:pt-12`}
          >
            <PartHeading as="h3" title={screen.title} body={screen.body} />
            <picture>
              <source
                media="(max-width: 639px)"
                srcSet={phone}
                width={phoneWidth}
                height={phoneHeight}
              />
              <img
                src={wide}
                alt={screen.alt}
                width={wideWidth}
                height={wideHeight}
                loading="lazy"
                decoding="async"
                className="block h-auto w-full rounded-md border border-rule-strong"
              />
            </picture>
          </div>
        );
      })}
      <div className={`${SPLIT} ${SPACE}`}>
        <PartHeading as="h3" title={SITE.features.moreTitle} />
        <Terms items={SITE.features.more} />
      </div>
    </section>
  );
}

function Prescriptions() {
  return (
    <Part id="prescriptions" title={SITE.prescriptions.title} body={SITE.prescriptions.body}>
      <Terms items={SITE.prescriptions.items} />
    </Part>
  );
}

function Privacy() {
  const { authenticator } = useHost();
  const { title, body, items, secondStep } = SITE.privacy;
  return (
    <Part id="privacy" title={title} body={body}>
      <Terms items={authenticator ? [...items, secondStep] : items} />
    </Part>
  );
}

/** Names and what they mean, one to a row. */
function Terms({ items }: { items: readonly { title: string; body: string }[] }) {
  return (
    <dl className="divide-y divide-rule border-y border-rule">
      {items.map((item) => (
        <div key={item.title} className="gap-x-6 py-3.5 sm:grid sm:grid-cols-[14rem_minmax(0,1fr)]">
          <dt className="text-md font-medium text-ink">{item.title}</dt>
          <dd className="text-md text-graphite-600 max-sm:mt-0.5">{item.body}</dd>
        </div>
      ))}
    </dl>
  );
}

function Pricing({
  prices,
  open,
  onChoose,
}: {
  prices: Prices;
  open: boolean;
  onChoose: (planId: number) => void;
}) {
  const list = prices.list;
  return (
    <Part id="pricing" title={SITE.pricing.title} body={SITE.pricing.body} wide>
      {list === null ? (
        <output className="block text-md text-graphite-600">
          {prices.status === 'loading' ? SITE.pricing.loading : SITE.pricing.failed}
        </output>
      ) : list.plans.length === 0 ? (
        <p className="text-md text-graphite-600">{SITE.pricing.none}</p>
      ) : (
        <>
          {/* One plan to a row, so each limit and each price reads straight down. On a phone a plan is
              its own small table, with the same three limits in the same three places. */}
          <table className="w-full border-t border-rule-strong text-md max-md:block">
            <thead className="text-base text-graphite-600 max-md:hidden">
              <tr className="border-b border-rule">
                <th scope="col" className="py-2.5 text-start font-medium">
                  {SITE.pricing.plan}
                </th>
                {LIMITS.map(([label]) => (
                  <th key={label} scope="col" className="w-20 py-2.5 text-end font-medium lg:w-28">
                    {label}
                  </th>
                ))}
                <th scope="col" className="w-32 py-2.5 text-end font-medium lg:w-44">
                  {SITE.pricing.monthly}
                </th>
                {open ? (
                  <th scope="col" className="w-40 lg:w-48">
                    <span className="sr-only">{SITE.signUp.cta}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="max-md:block">
              {list.plans.map((plan) => (
                <Plan
                  key={plan.id}
                  plan={plan}
                  currency={list.currency}
                  open={open}
                  onChoose={onChoose}
                />
              ))}
            </tbody>
          </table>
          <p className="mt-5 text-base text-graphite-600">
            {open && list.trialDays > 0
              ? `${SITE.pricing.trial.replace('{{days}}', String(list.trialDays))} `
              : ''}
            {SITE.pricing.note}
          </p>
        </>
      )}
    </Part>
  );
}

const LIMITS = [
  [SITE.pricing.branches, 'maxBranches'],
  [SITE.pricing.doctors, 'maxDoctors'],
  [SITE.pricing.users, 'maxUsers'],
] as const;

function Plan({
  plan,
  currency,
  open,
  onChoose,
}: {
  plan: PricedPlan;
  currency: string;
  open: boolean;
  onChoose: (planId: number) => void;
}) {
  return (
    <tr className="border-b border-rule align-baseline max-md:grid max-md:grid-cols-3 max-md:gap-x-4 max-md:gap-y-4 max-md:py-6">
      <th scope="row" className="text-start font-normal max-md:col-span-2 md:py-5 md:pe-6">
        <span className="block font-semibold text-ink">{plan.name}</span>
        {plan.description ? (
          <span className="mt-0.5 block text-base text-graphite-600">{plan.description}</span>
        ) : null}
      </th>
      {LIMITS.map(([label, limit]) => (
        <td key={label} className="text-ink tabular-nums md:py-5 md:text-end">
          <span className="block text-base text-graphite-600 md:hidden">{label}</span>
          {plan[limit] ?? SITE.pricing.noLimit}
        </td>
      ))}
      <td className="text-end max-md:col-start-3 max-md:row-start-1 md:py-5">
        <span className="font-semibold whitespace-nowrap text-ink tabular-nums md:text-lg">
          {priceText(plan.monthlyPrice, currency)}
        </span>
        <span className="block text-base text-graphite-600 md:hidden">{SITE.pricing.month}</span>
      </td>
      {open ? (
        <td className="text-end max-md:col-span-3 md:py-3">
          <a
            href="#start"
            onClick={() => onChoose(plan.id)}
            aria-label={`${SITE.signUp.cta}: ${plan.name}`}
            className={`${buttonClass('secondary', 'lg')} max-md:w-full`}
          >
            {SITE.signUp.cta}
          </a>
        </td>
      ) : null}
    </tr>
  );
}

/** Open, all of them: five short answers are quicker to read than to unfold. */
function Questions({ trial }: { trial: boolean }) {
  return (
    <Part id="questions" title={SITE.faq.title} rule={!trial}>
      <dl className="divide-y divide-rule border-y border-rule">
        {SITE.faq.items.map((item) => {
          const { question, answer } = 'withoutTrial' in item && !trial ? item.withoutTrial : item;
          return (
            <div key={question} className="py-4">
              <dt className="text-md font-medium text-ink">{question}</dt>
              <dd className="mt-1 max-w-2xl text-md leading-relaxed text-graphite-600">{answer}</dd>
            </div>
          );
        })}
      </dl>
    </Part>
  );
}

function Footer({ domain }: { domain: string }) {
  return (
    <footer className="border-t border-rule bg-frame">
      <div
        className={`${WIDTH} flex flex-wrap items-center gap-x-6 gap-y-2 py-7 text-base text-graphite-600`}
      >
        <p className="me-auto">© {new Date().getFullYear()} Medzivo</p>
        <a
          href={`mailto:${SITE.contact}`}
          className="py-1 hover:text-ink hover:underline pointer-coarse:py-2.5"
        >
          {SITE.contact}
        </a>
        <a
          href={addressUnder(domain, 'app')}
          className="py-1 hover:text-ink hover:underline pointer-coarse:py-2.5"
        >
          {SITE.signIn}
        </a>
      </div>
    </footer>
  );
}
