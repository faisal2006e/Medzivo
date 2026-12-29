import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MedzivoLogo } from '@/components/brand/MedzivoLogo';
import { AddressInput } from '@/components/ui/AddressInput';
import { Button, buttonClass } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { SignedOutPage } from '@/layouts/SignedOutPage';
import { addressUnder, browserNavigation, type HostClinicDto } from './host';

/**
 * The pages an address shows when it is not a clinic anyone can sign in to (docs/20 §1): the clinic
 * finder at `app.medicore.local`, an address no clinic has, a closed clinic, and Medzivo out of reach.
 * Small and in the first chunk: nothing here waits for another download.
 */

/**
 * Medzivo's logo over the page's one message: the sign-in page's frame, without a clinic's name.
 * Somebody who landed here by mistake may be looking for Medzivo itself: the website is one step away.
 */
function HostShell({
  baseDomain = null,
  children,
}: {
  baseDomain?: string | null;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <SignedOutPage
      brand={<MedzivoLogo size={34} />}
      note={
        baseDomain ? (
          <a
            href={addressUnder(baseDomain, null)}
            className="inline-block py-2.5 text-base text-pen-700 hover:underline"
          >
            {t('host.finderHome')}
          </a>
        ) : null
      }
    >
      {children}
    </SignedOutPage>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h1 className="text-lg font-semibold text-ink">{children}</h1>;
}

const CLINIC_CODE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

/**
 * What someone typed as their clinic's address, reduced to its code: `Greenfield`,
 * `greenfield.medicore.local` and `https://greenfield.medicore.local/login` all mean `greenfield`.
 */
export function clinicCodeFrom(typed: string, baseDomain: string): string {
  const host = typed
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]!
    .replace(/:\d+$/, '');
  const suffix = `.${baseDomain.toLowerCase()}`;
  return host.endsWith(suffix) ? host.slice(0, -suffix.length) : host;
}

/** `app.medicore.local` (and the bare domain): type the clinic's address, go there. */
export function FinderPage({ baseDomain }: { baseDomain: string }) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<'host.finderEmpty' | 'host.finderInvalid' | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // The page exists to be typed into.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const go = (event: React.FormEvent) => {
    event.preventDefault();
    const code = clinicCodeFrom(typed, baseDomain);
    if (!CLINIC_CODE.test(code)) {
      setProblem(code === '' ? 'host.finderEmpty' : 'host.finderInvalid');
      inputRef.current?.focus();
      return;
    }
    browserNavigation.assign(addressUnder(baseDomain, code));
  };

  return (
    <HostShell baseDomain={baseDomain}>
      <Heading>{t('host.finderTitle')}</Heading>
      <form onSubmit={go} noValidate className="mt-5">
        <Field
          label={t('host.finderLabel')}
          hint={t('host.finderHint')}
          errors={problem ? [t(problem)] : undefined}
        >
          <AddressInput
            ref={inputRef}
            domain={baseDomain}
            value={typed}
            onChange={(value) => {
              setTyped(value);
              setProblem(null);
            }}
            className="min-h-11"
          />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="mt-5 w-full">
          {t('host.finderGo')}
        </Button>
      </form>
    </HostShell>
  );
}

/** An address under the domain that no clinic has — a typo, most likely. */
export function UnknownHostPage({ baseDomain }: { baseDomain: string | null }) {
  const { t } = useTranslation();
  return (
    <HostShell baseDomain={baseDomain}>
      <Heading>{t('host.unknownTitle')}</Heading>
      <p className="mt-2 text-base break-words text-graphite-700">
        {t('host.unknownBody', { host: window.location.hostname })}
      </p>
      {baseDomain ? (
        <a
          href={addressUnder(baseDomain, 'app')}
          className={`${buttonClass('primary', 'lg')} mt-5 w-full`}
        >
          {t('host.unknownAction')}
        </a>
      ) : null}
    </HostShell>
  );
}

/** A suspended or cancelled clinic: nobody can sign in, and here is who can help. */
export function ClosedClinicPage({
  clinic,
  baseDomain,
}: {
  clinic: HostClinicDto;
  baseDomain: string | null;
}) {
  const { t } = useTranslation();
  const contact = clinic.contact?.trim();
  // An address to write to or a number to call is a link; anything else stays the words it is.
  const link = !contact
    ? null
    : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)
      ? `mailto:${contact}`
      : /^\+?[\d\s()-]{7,}$/.test(contact)
        ? `tel:${contact.replace(/[^\d+]/g, '')}`
        : null;
  return (
    <HostShell baseDomain={baseDomain}>
      <Heading>
        {clinic.status === 'suspended' ? t('host.suspendedTitle') : t('host.cancelledTitle')}
      </Heading>
      <p className="mt-2 text-base break-words text-graphite-700">
        {t('host.closedBody', { name: clinic.name })}
      </p>
      <p className="mt-4 text-base font-medium text-ink">
        {!contact ? (
          t('host.closedNoContact')
        ) : link ? (
          <>
            {t('host.closedContactLabel')}{' '}
            <a href={link} className="text-pen-700 hover:underline pointer-coarse:py-2.5">
              {contact}
            </a>
          </>
        ) : (
          t('host.closedContact', { contact })
        )}
      </p>
    </HostShell>
  );
}

/** Medzivo did not answer the first question: say so, and try again on request. */
export function HostErrorPage({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <HostShell>
      <div role="alert">
        <Heading>{t('host.errorTitle')}</Heading>
        <p className="mt-2 text-base break-words text-graphite-700">{t('host.errorBody')}</p>
      </div>
      <Button variant="primary" size="lg" onClick={onRetry} className="mt-5 w-full">
        {t('common.retry')}
      </Button>
    </HostShell>
  );
}
