import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiGet, apiPost, isApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { browserNavigation } from '@/app/host';
import { MedzivoLogo } from '@/components/brand/MedzivoLogo';
import { AddressInput } from '@/components/ui/AddressInput';
import { Button, buttonClass } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { NativeSelect } from '@/components/ui/NativeSelect';
import { Notice } from '@/components/ui/Notice';
import { SignedOutPage } from '@/layouts/SignedOutPage';
import { ErrorCode } from '@/types/envelope';
import { SITE } from './content';
import { Part, PartHeading, SPACE, SPLIT, WIDTH } from './Part';
import { priceText, type PriceList } from './prices';

/**
 * Signing up on the website: the form that asks for a clinic, and the page the link in
 * the email opens.
 *
 * Nothing exists until that link is opened : the form writes a row and sends an email, and the clinic,
 * its database and its account are made by {@link WelcomePage}. So the form is safe to leave on a
 * public page, and somebody who types a stranger's address costs Medzivo nothing.
 *
 * The form only appears when Medzivo is taking sign-ups and has a mailbox to send from; otherwise
 * clinics are opened by Medzivo in the admin portal, and {@link ContactSection} says whom to write to.
 */

/** People fill this in once, on any screen: every size a step above the app's own. */
const LARGER =
  '[--text-xs:0.875rem] [--text-sm:0.875rem] [--text-base:1rem] ' +
  '[--color-graphite-500:var(--color-graphite-600)]';

/**
 * Whether the website should offer the form at all; null until the server has said. Asked once: no form
 * is a perfectly good answer, and so is no answer.
 */
export function useSignUpOpen(): boolean | null {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<{ open: boolean }>(API.PUBLIC.SIGN_UP, undefined, controller.signal).then(
      (answer) => setOpen(answer.open),
      () => {
        if (!controller.signal.aborted) setOpen(false);
      },
    );
    return () => controller.abort();
  }, []);
  return open;
}

const CODE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
const EMAIL = /^[^@\s]+@[^@\s.]+\.[^@\s]+$/;

interface Filled {
  code: string;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
}

const EMPTY: Filled = { code: '', businessName: '', contactName: '', email: '', phone: '' };

/** Every box a problem can stand under. The plan is one: it may be withdrawn while the form is open. */
type Asked = keyof Filled | 'planId';

/** `#start` while the form is not offered: the way to become a customer all the same. */
export function ContactSection() {
  return (
    <Part id="start" title={SITE.contactUs.title}>
      <p className="max-w-xl text-md leading-relaxed text-graphite-700">{SITE.contactUs.body}</p>
      <a
        href={`mailto:${SITE.contact}?subject=${encodeURIComponent(SITE.contactUs.subject)}`}
        className={`${buttonClass('primary', 'lg')} mt-6`}
      >
        {SITE.contactUs.cta}
      </a>
    </Part>
  );
}

/** `#start` : the form itself, where every "start" button on the page leads. */
export function StartSection({
  domain,
  prices,
  planId,
  onPlan,
}: {
  domain: string;
  prices: PriceList | null;
  planId: number | null;
  onPlan: (planId: number) => void;
}) {
  const plan = planId ?? prices?.plans[0]?.id ?? null;
  const [filled, setFilled] = useState<Filled>(EMPTY);
  const [problems, setProblems] = useState<Partial<Record<Asked, string>>>({});
  /** Counts the refusals, the server's and our own: each one moves the focus to the first wrong box. */
  const [refused, setRefused] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const sentHeading = useRef<HTMLHeadingElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  /** The address follows the clinic's name until somebody writes their own. */
  const [ownCode, setOwnCode] = useState(false);
  const codeBox = useRef<HTMLInputElement>(null);
  /** Back from "Check your email" for another address: that box is the one to fill in. */
  const [again, setAgain] = useState(false);

  useEffect(() => {
    if (refused > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);
  // The form is gone from under the button that was pressed: the news takes the focus, and the form
  // takes it back.
  useEffect(() => {
    if (sentTo !== null) sentHeading.current?.focus();
    else if (again) codeBox.current?.focus();
  }, [sentTo, again]);

  const settle = (field: Asked) =>
    setProblems((all) => (all[field] === undefined ? all : { ...all, [field]: undefined }));
  const set = (field: keyof Filled) => (value: string) => {
    setFilled((all) => ({ ...all, [field]: value }));
    settle(field);
  };

  const setName = (name: string) => {
    set('businessName')(name);
    if (!ownCode) set('code')(codeFromName(name));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found: Partial<Record<Asked, string>> = {};
    if (!CODE.test(filled.code)) found.code = SITE.signUp.codeInvalid;
    if (filled.businessName.trim() === '') found.businessName = SITE.signUp.required;
    if (filled.contactName.trim() === '') found.contactName = SITE.signUp.required;
    if (!EMAIL.test(filled.email.trim())) found.email = SITE.signUp.emailInvalid;
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) {
      setRefused((count) => count + 1);
      return;
    }

    setSending(true);
    try {
      const asked = await apiPost<{ email: string }>(API.PUBLIC.SIGN_UP, {
        code: filled.code,
        businessName: filled.businessName.trim(),
        contactName: filled.contactName.trim(),
        email: filled.email.trim(),
        phone: filled.phone.trim() === '' ? null : filled.phone.trim(),
        planId: plan,
      });
      setSentTo(asked.email);
    } catch (caught) {
      // What the person can put right themselves, such as a taken address, goes on its own field.
      const boxes: Asked[] = ['code', 'businessName', 'contactName', 'email', 'phone'];
      if (prices && prices.plans.length > 0) boxes.push('planId');
      const said = Object.entries((isApiError(caught) ? caught.fields : undefined) ?? {})
        .map(([field, messages]) => [lower(field) as Asked, messages[0] ?? ''] as const)
        .filter(([field, message]) => boxes.includes(field) && message !== '');
      if (said.length > 0) {
        setProblems(Object.fromEntries(said));
        setRefused((count) => count + 1);
      } else {
        setFailure(isApiError(caught) ? caught.message : SITE.signUp.failed);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section id="start" className="scroll-mt-15 border-y border-rule bg-frame">
      <div className={`${WIDTH} ${SPLIT} ${SPACE}`}>
        <PartHeading
          as="h2"
          title={SITE.signUp.title}
          {...(sentTo === null ? { body: SITE.signUp.body } : {})}
        />
        {sentTo === null ? (
          // Only the phone may be left out, and it says so: no stars on the rest.
          <form
            ref={form}
            onSubmit={(event) => void submit(event)}
            noValidate
            className={`grid max-w-md gap-5 ${LARGER}`}
          >
            <Field label={SITE.signUp.businessName} errors={errorsOf(problems.businessName)}>
              <Input
                aria-required
                value={filled.businessName}
                onChange={setName}
                autoComplete="organization"
                maxLength={200}
                className="min-h-11"
              />
            </Field>
            <Field
              label={SITE.signUp.code}
              errors={errorsOf(problems.code)}
              hint={
                filled.code === '' ? (
                  SITE.signUp.codeEmptyHint
                ) : (
                  <>
                    {SITE.signUp.codeHint} <Address code={filled.code} domain={domain} />
                  </>
                )
              }
            >
              <AddressInput
                ref={codeBox}
                aria-required
                domain={domain}
                value={filled.code}
                onChange={(value) => {
                  setOwnCode(value !== '');
                  set('code')(tidyCode(value));
                }}
                maxLength={30}
                className="min-h-11"
              />
            </Field>
            <Field label={SITE.signUp.contactName} errors={errorsOf(problems.contactName)}>
              <Input
                aria-required
                value={filled.contactName}
                onChange={set('contactName')}
                autoComplete="name"
                maxLength={150}
                className="min-h-11"
              />
            </Field>
            <Field
              label={SITE.signUp.email}
              hint={SITE.signUp.emailHint}
              errors={errorsOf(problems.email)}
            >
              <Input
                aria-required
                type="email"
                value={filled.email}
                onChange={set('email')}
                autoComplete="email"
                maxLength={256}
                className="min-h-11"
              />
            </Field>
            <Field label={SITE.signUp.phone} errors={errorsOf(problems.phone)}>
              <Input
                type="tel"
                value={filled.phone}
                onChange={set('phone')}
                autoComplete="tel"
                maxLength={40}
                className="min-h-11"
              />
            </Field>
            {prices && prices.plans.length > 0 ? (
              <Field
                label={SITE.signUp.plan}
                hint={SITE.signUp.planHint}
                errors={errorsOf(problems.planId)}
              >
                <PlanSelect
                  prices={prices}
                  value={plan}
                  onChange={(chosen) => {
                    onPlan(chosen);
                    settle('planId');
                  }}
                />
              </Field>
            ) : null}

            {failure ? (
              <Notice tone="strike" live="alert">
                {failure}
              </Notice>
            ) : null}

            <div>
              <Button type="submit" variant="primary" size="lg" busy={sending}>
                {sending ? SITE.signUp.sending : SITE.signUp.submit}
              </Button>
              <p className="mt-3 text-sm text-graphite-600">{SITE.signUp.note}</p>
            </div>
          </form>
        ) : (
          <div className="max-w-md">
            <h3
              ref={sentHeading}
              tabIndex={-1}
              className="text-lg font-semibold text-ink outline-none"
            >
              {SITE.signUp.sentTitle}
            </h3>
            <p className="mt-1.5 text-md text-graphite-700">
              {SITE.signUp.sentBody.replace('{{email}}', sentTo)}
            </p>
            <p className="mt-3 text-md text-graphite-700">{SITE.signUp.sentNote}</p>
            <p className="mt-6 border-t border-rule pt-4 text-base text-graphite-600">
              {SITE.signUp.sentWrong.split('{{address}}')[0]}
              <Address code={filled.code} domain={domain} />
              {SITE.signUp.sentWrong.split('{{address}}')[1]}
            </p>
            <Button
              size="lg"
              className="mt-4"
              onClick={() => {
                setAgain(true);
                setSentTo(null);
                setOwnCode(false);
                setFilled((all) => ({ ...all, code: '' }));
              }}
            >
              {SITE.signUp.again}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

const errorsOf = (problem: string | undefined) => (problem ? [problem] : undefined);

/** The phone's own list: it is the easiest one to use with a thumb. */
function PlanSelect({
  prices,
  value,
  onChange,
  ...field
}: {
  prices: PriceList;
  value: number | null;
  onChange: (planId: number) => void;
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}) {
  return (
    <NativeSelect
      {...field}
      value={value ?? ''}
      onChange={(event) => onChange(Number(event.target.value))}
      className="min-h-11 aria-[invalid=true]:border-strike-500"
    >
      {prices.plans.map((offer) => (
        <option key={offer.id} value={offer.id}>
          {`${offer.name}, ${priceText(offer.monthlyPrice, prices.currency)} ${SITE.pricing.month}`}
        </option>
      ))}
    </NativeSelect>
  );
}

/** What the link gives back: the clinic, and the password that is shown once. */
interface SignUpDone {
  code: string;
  address: string;
  username: string;
  oneTimePassword: string;
  emailed: boolean;
}

type WelcomeState =
  | { status: 'working' }
  | { status: 'done'; clinic: SignUpDone }
  | { status: 'failed'; message: string; used?: boolean }
  /** No answer came, or a broken one. The clinic may exist by now, so this is not "the link did not work". */
  | { status: 'lost' };

/**
 * `/welcome#token=…` : the link in the email, and the only thing that creates a clinic.
 *
 * The one-time password is shown here as well as emailed: the person is standing in front of the
 * page, and email is slow. The token leaves the address bar as soon as it has been spent.
 */
export function WelcomePage({ domain }: { domain: string }) {
  // The address does not change under this page, so the code in it is read once, before the first
  // render : an address with none in it is already an answer, not something an effect discovers.
  const [token] = useState(() => /token=([0-9a-f]{64})/.exec(window.location.hash)?.[1] ?? null);
  const [state, setState] = useState<WelcomeState>(
    token === null ? { status: 'failed', message: SITE.welcome.noToken } : { status: 'working' },
  );
  /** Counts the tries: the first is made on arrival, every other by the person. */
  const [attempt, setAttempt] = useState(1);
  const asked = useRef(0);

  useEffect(() => {
    // Once for each try, whatever React does with effects: this call creates a clinic.
    if (token === null || asked.current === attempt) return;
    asked.current = attempt;

    apiPost<SignUpDone>(API.PUBLIC.SIGN_UP_VERIFY, { token }, { timeout: 120_000 }).then(
      (clinic) => {
        // Spent: it should not sit in the address bar or in the back button.
        try {
          window.history.replaceState(null, '', '/welcome');
        } catch {
          /* An older browser keeps the link in the bar; it works once in any case. */
        }
        setState({ status: 'done', clinic });
      },
      (caught: unknown) => {
        // The server failing half way says nothing about the link, which can still be good.
        const noAnswer =
          isApiError(caught) && (caught.code === ErrorCode.Network || caught.statusCode >= 500);
        if (noAnswer) setState({ status: 'lost' });
        else
          setState({
            status: 'failed',
            message: isApiError(caught) ? caught.message : SITE.welcome.failedBody,
            used: isApiError(caught) && caught.code === ErrorCode.InvalidCode,
          });
      },
    );
  }, [token, attempt]);

  return (
    <SignedOutPage brand={<MedzivoLogo size={34} />}>
      <div className={LARGER}>
        {state.status === 'working' ? (
          <Said title={SITE.welcome.workingTitle}>
            <output className="mt-2 block text-base text-graphite-700">
              {SITE.welcome.working}
            </output>
          </Said>
        ) : state.status === 'lost' ? (
          <Said title={SITE.welcome.lostTitle} body={SITE.welcome.lostBody}>
            <Button
              variant="primary"
              size="lg"
              className="mt-5 w-full"
              onClick={() => {
                setState({ status: 'working' });
                setAttempt((count) => count + 1);
              }}
            >
              {SITE.welcome.retry}
            </Button>
          </Said>
        ) : state.status === 'failed' ? (
          <Said title={SITE.welcome.failedTitle} body={state.message}>
            {state.used ? (
              <p className="mt-3 text-base text-graphite-700">{SITE.welcome.usedBefore}</p>
            ) : null}
            {/* With half a link the way on is the email itself, so this is not the main thing to press. */}
            <a
              href="/#start"
              className={`${buttonClass(token === null ? 'secondary' : 'primary', 'lg')} mt-5 w-full`}
            >
              {SITE.welcome.again}
            </a>
          </Said>
        ) : (
          <Said title={SITE.welcome.title} body={SITE.welcome.body}>
            <dl className="mt-4 divide-y divide-rule-subtle border-y border-rule">
              <Detail label={SITE.welcome.address} value={`${state.clinic.code}.${domain}`}>
                <Address code={state.clinic.code} domain={domain} />
              </Detail>
              <Detail label={SITE.welcome.username} value={state.clinic.username} />
              <Detail label={SITE.welcome.password} value={state.clinic.oneTimePassword} mono />
            </dl>
            <p className="mt-4 text-sm text-graphite-600">{SITE.welcome.passwordNote}</p>
            {state.clinic.emailed ? (
              <p className="mt-1.5 text-sm text-graphite-600">{SITE.welcome.emailed}</p>
            ) : (
              <Notice tone="flag" className="mt-4">
                {SITE.welcome.notEmailed}
              </Notice>
            )}
            <Button
              variant="primary"
              size="lg"
              onClick={() => browserNavigation.assign(state.clinic.address)}
              className="mt-5 w-full"
            >
              {SITE.welcome.go}
            </Button>
          </Said>
        )}
      </div>
    </SignedOutPage>
  );
}

const takeFocus = (heading: HTMLElement | null) => heading?.focus();

/** What the page has to say. The page changes by itself, so each new heading takes the focus. */
function Said({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <>
      <h1
        key={title}
        ref={takeFocus}
        tabIndex={-1}
        className="text-lg font-semibold text-ink outline-none"
      >
        {title}
      </h1>
      {body ? <p className="mt-2 text-base text-graphite-700">{body}</p> : null}
      {children}
    </>
  );
}

/** A clinic's web address. One too long for its line breaks before the domain, not inside a word. */
function Address({ code, domain }: { code: string; domain: string }) {
  return (
    <span className="wrap-anywhere">
      {code}
      <wbr />.{domain}
    </span>
  );
}

/** One of the sign-in details. A password is in the typewriter face: there, l, I and 1 differ. */
function Detail({
  label,
  value,
  mono = false,
  children = value,
}: {
  label: string;
  value: string;
  mono?: boolean;
  /** The value as it is shown, where that is not simply the text that is copied. */
  children?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <dt className="text-xs text-graphite-600">{label}</dt>
        <dd className={`text-md text-ink ${mono ? 'font-mono break-all' : 'font-medium'}`}>
          {children}
        </dd>
      </div>
      <CopyButton value={value} name={label} />
    </div>
  );
}

/** What someone types as an address, as an address: `My Clinic!` → `my-clinic`. */
function tidyCode(typed: string): string {
  return typed
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 30);
}

/** An address made from the clinic's name. One too long for an address ends after a whole word. */
function codeFromName(name: string): string {
  const all = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (all.length <= 30) return all;
  const end = all.lastIndexOf('-', 30);
  return end >= 3 ? all.slice(0, end).replace(/-(and|of|the)$/, '') : all.slice(0, 30);
}

/** `BusinessName` → `businessName`: the server names a field as C# does. */
function lower(field: string): string {
  return field.charAt(0).toLowerCase() + field.slice(1);
}
