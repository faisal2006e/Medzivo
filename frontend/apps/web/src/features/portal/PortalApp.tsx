import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { MedzivoLogo, MedzivoMark } from '@/components/brand/MedzivoLogo';
import { passwordRuleText } from '@/components/form/passwordRule';
import { StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Section } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field, FormSection } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { NativeSelect } from '@/components/ui/NativeSelect';
import { Notice } from '@/components/ui/Notice';
import { ShowPasswordToggle } from '@/components/ui/ShowPasswordToggle';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { Tabs } from '@/components/ui/Tabs';
import { describeLoginFailure } from '@/features/auth/loginFailure';
import { currentLanguage } from '@/features/printing/language';
import { pageHtml } from '@/features/printing/pageHtml';
import { printHtml } from '@/features/printing/printHtml';
import { setLocale } from '@/i18n';
import { SignedOutPage } from '@/layouts/SignedOutPage';
import type {
  PortalAppointmentDto,
  PortalMeDto,
  PortalOverviewDto,
  PortalRecordDto,
  PortalUrlDto,
  PrintDocumentDto,
  PrintSectionDto,
  PrintTableDto,
  SavePortalContact,
} from '@/types/api';
import type { PasswordPolicyDto, PublicRegionalDto } from '@/types/auth';
import { ErrorCode } from '@/types/envelope';
import {
  applyFormatSettings,
  formatSettingsFromRegional,
  useFormat,
  type FormatSettings,
} from '@/utils/format';
import { portalGet, portalPost, portalPut } from './api';

/* The portal's cache is its own: nothing the staff's app ever read is in it. */
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const ME = ['portal', 'me'];
const OVERVIEW = ['portal', 'overview'];

/*
 * Patients read this on a phone, once in a while, and not all of them see well: every size is a step
 * above the staff's app, the palest words are a step darker, and everything to press is at least 44
 * pixels tall. Set here once, so the shared parts follow.
 */
const PATIENT_SCALE =
  'text-base [--text-xs:0.9375rem] [--text-sm:1rem] [--text-base:1rem] [--text-md:1.125rem] ' +
  '[--text-lg:1.25rem] [--text-xl:1.5rem] [--color-graphite-500:var(--color-graphite-600)] ' +
  '[&_button]:min-h-11 [&_input]:min-h-11 [&_select]:min-h-11 ' +
  '[&_input[type=checkbox]]:size-5 [&_input[type=checkbox]]:min-h-0';

/*
 * The month in letters, as the records themselves have it: 03/04/2026 is two different days to two
 * readers. The clock is the clinic's; if the clinic's settings cannot be had, this phone's own.
 */
function writeDatesForPatients(regional: PublicRegionalDto['regional'] | null) {
  const clinic: Partial<FormatSettings> = regional
    ? formatSettingsFromRegional(regional)
    : { timeZone: null };
  // Joined by spaces that do not break: a date stays on one line.
  applyFormatSettings({ ...clinic, dateFormat: 'D\u00a0MMM\u00a0YYYY' });
}

/** `/portal`: a patient's own pages (spec §13), what their doctors released to them and nothing else. */
export default function PortalApp() {
  return (
    <QueryClientProvider client={client}>
      <div className={PATIENT_SCALE}>
        <Portal />
      </div>
    </QueryClientProvider>
  );
}

/** Nobody is signed in: an answer here, not a failure. */
const SIGNED_OUT: readonly string[] = [
  ErrorCode.Unauthorized,
  ErrorCode.SessionExpired,
  ErrorCode.SessionRevoked,
];

function Portal() {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const regional = useQuery({
    queryKey: ['portal', 'regional'],
    queryFn: async ({ signal }) => {
      // In force before the answer is: no appointment is ever shown on another country's clock.
      try {
        const clinic = await portalGet<PublicRegionalDto>(API.PUBLIC.REGIONAL, signal);
        writeDatesForPatients(clinic.regional);
        return clinic;
      } catch (error) {
        writeDatesForPatients(null);
        throw error;
      }
    },
    staleTime: Infinity,
  });
  useEffect(() => {
    if (regional.data) setLocale(regional.data.regional.locale);
  }, [regional.data]);
  const me = useQuery({
    queryKey: ME,
    queryFn: async ({ signal }) => {
      try {
        return await portalGet<PortalMeDto>(API.PORTAL.ME, signal);
      } catch (error) {
        const problem = toApiError(error);
        if (problem.statusCode === 401 || SIGNED_OUT.includes(problem.code)) return null;
        throw problem;
      }
    },
  });
  /** Why somebody who was signed in is looking at the sign-in page. */
  const [why, setWhy] = useState<'passwordChanged' | 'sessionOver' | null>(null);
  const clinic = me.data?.clinicName ?? regional.data?.businessName ?? '';
  useEffect(() => {
    document.title = [t('portal.title'), clinic].filter(Boolean).join(' · ');
  }, [t, clinic]);
  // Everything the last patient saw leaves the page with them.
  const leave = (reason: typeof why = null) => {
    setWhy(reason);
    cache.removeQueries({ queryKey: OVERVIEW });
    cache.setQueryData(ME, null);
  };
  const passwordChanged = () => leave('passwordChanged');
  const sessionOver = () => leave('sessionOver');

  if (me.isPending)
    return (
      <div className="animate-late mx-auto max-w-3xl space-y-4 px-4 py-6 sm:px-6" aria-hidden>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40" />
      </div>
    );
  if (me.isError)
    return (
      <SignedOut clinic={clinic}>
        <ErrorState error={me.error} onRetry={() => void me.refetch()} retrying={me.isFetching} />
      </SignedOut>
    );
  if (!me.data)
    return (
      <SignedOut clinic={clinic}>
        <SignIn
          why={why}
          onDone={async () => {
            await me.refetch();
            setWhy(null);
          }}
        />
      </SignedOut>
    );
  if (me.data.mustChangePassword)
    return (
      <SignedOut clinic={clinic}>
        <NewPassword
          first
          rule={me.data.password}
          onDone={passwordChanged}
          onSessionOver={sessionOver}
        />
      </SignedOut>
    );
  return (
    <Home
      me={me.data}
      datesReady={!regional.isPending}
      onSignedOut={() => leave()}
      onSessionOver={sessionOver}
      onPasswordChanged={passwordChanged}
    />
  );
}

function SignedOut({ clinic, children }: { clinic: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <SignedOutPage
      brand={clinic ? <Clinic name={clinic} large /> : <MedzivoLogo size={34} />}
      note={t('portal.private')}
    >
      {children}
    </SignedOutPage>
  );
}

/** Whose pages these are. A long name takes a second line: a patient knows the clinic by all of it. */
function Clinic({ name, large = false }: { name: string; large?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <MedzivoMark size={large ? 28 : 22} />
      <span className="sr-only">{t('app.name')}</span>
      <span className={`min-w-0 font-semibold break-words text-ink ${large ? 'text-md' : ''}`}>
        {name}
      </span>
    </span>
  );
}

/**
 * Runs one request at a time and keeps what the server said about it. For somebody signed in, a 401
 * is not a message to read: the session has ended, and the way on is the sign-in page.
 */
function useSend(onSessionOver?: () => void) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{
    message: string;
    detail: string | null;
    fields: Record<string, string[]>;
  } | null>(null);
  const send = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      const said = toApiError(error);
      if (onSessionOver && said.statusCode === 401) return onSessionOver();
      setProblem({
        message: said.message,
        detail:
          said.code === ErrorCode.AccountLocked
            ? t('portal.lockedDetail')
            : (describeLoginFailure(said, t).detail ?? null),
        fields: said.fields ?? {},
      });
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, send };
}

/** The first box still to fill gets the focus, so the message under it is read. */
function focusFirst(...boxes: [empty: boolean, box: RefObject<HTMLInputElement | null>][]) {
  const first = boxes.find(([empty]) => empty);
  first?.[1].current?.focus();
  return first !== undefined;
}

/** After the server refuses a form, the first box it refused gets the focus. */
function useFocusRefused(refused: unknown) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (refused) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);
  return form;
}

function SignIn({
  why,
  onDone,
}: {
  why: 'passwordChanged' | 'sessionOver' | null;
  /** Fetches the patient's own page, which takes the place of this one. */
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { busy, problem, send } = useSend();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [tried, setTried] = useState(false);
  const loginBox = useRef<HTMLInputElement>(null);
  const passwordBox = useRef<HTMLInputElement>(null);
  // The page exists to be typed into.
  useEffect(() => loginBox.current?.focus(), []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (focusFirst([!login.trim(), loginBox], [!password, passwordBox])) return;
    void send(async () => {
      try {
        await portalPost(API.PORTAL.LOGIN, { login: login.trim(), password });
      } catch (error) {
        passwordBox.current?.focus();
        throw error;
      } finally {
        // The box was emptied here, not left empty: that is nothing to complain about.
        setTried(false);
        setPassword('');
      }
      await onDone();
    });
  };
  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-lg font-semibold text-ink">{t('portal.heading')}</h1>
      <p className="mt-1 text-graphite-600">{t('portal.signInHint')}</p>
      <div className="mt-5 space-y-4">
        {why ? (
          <Notice tone={why === 'passwordChanged' ? 'mark' : 'neutral'} live="status">
            {t(`portal.${why}`)}
          </Notice>
        ) : null}
        <Field
          label={t('portal.login')}
          errors={tried && !login.trim() ? [t('portal.loginRequired')] : undefined}
        >
          <Input
            ref={loginBox}
            value={login}
            maxLength={256}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            onChange={setLogin}
          />
        </Field>
        <Field
          label={t('auth.password')}
          errors={tried && !password ? [t('auth.passwordRequired')] : undefined}
        >
          <Input
            ref={passwordBox}
            type={shown ? 'text' : 'password'}
            value={password}
            maxLength={128}
            autoComplete="current-password"
            onChange={setPassword}
          />
        </Field>
        <ShowPassword shown={shown} onChange={setShown} />
        {problem ? (
          <Notice tone="strike" live="alert" title={problem.message}>
            {problem.detail}
          </Notice>
        ) : null}
        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>
          {t('portal.signIn')}
        </Button>
        <p className="text-graphite-600">{t('portal.forgotten')}</p>
      </div>
    </form>
  );
}

/** The shared toggle, with a finger's room around it. */
function ShowPassword({ shown, onChange }: { shown: boolean; onChange: (shown: boolean) => void }) {
  return (
    <div className="-mt-1 mb-3 flex [&_input]:mt-0 [&>label]:min-h-11 [&>label]:items-center">
      <ShowPasswordToggle checked={shown} onChange={onChange} />
    </div>
  );
}

function NewPassword({
  first,
  rule,
  onDone,
  onSessionOver,
}: {
  first?: boolean;
  rule: PasswordPolicyDto;
  onDone: () => void;
  onSessionOver: () => void;
}) {
  const { t } = useTranslation();
  const { busy, problem, send } = useSend(onSessionOver);
  const form = useFocusRefused(problem);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [shown, setShown] = useState(false);
  const [tried, setTried] = useState(false);
  const [left, setLeft] = useState(false);
  const currentBox = useRef<HTMLInputElement>(null);
  const nextBox = useRef<HTMLInputElement>(null);
  const againBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (first) currentBox.current?.focus();
  }, [first]);
  const differs = again !== next;
  const type = shown ? 'text' : 'password';
  const missing = (value: string) => (tried && !value ? [t('validation.required')] : undefined);
  return (
    <form
      ref={form}
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (focusFirst([!current, currentBox], [!next, nextBox], [differs, againBox])) return;
        void send(async () => {
          await portalPost(API.PORTAL.CHANGE_PASSWORD, {
            currentPassword: current,
            newPassword: next,
          });
          onDone();
        });
      }}
    >
      {first ? (
        <div className="mb-5">
          <h1 className="text-lg font-semibold text-ink">{t('portal.choosePassword')}</h1>
          <p className="mt-1 text-graphite-600">{t('portal.choosePasswordHint')}</p>
        </div>
      ) : null}
      <Field
        label={t(first ? 'portal.oneTimePassword' : 'portal.currentPassword')}
        errors={missing(current) ?? problem?.fields.currentPassword}
      >
        <Input
          ref={currentBox}
          type={type}
          value={current}
          maxLength={128}
          autoComplete="current-password"
          onChange={setCurrent}
        />
      </Field>
      <Field
        label={t('portal.newPassword')}
        hint={passwordRuleText(t, rule)}
        errors={missing(next) ?? problem?.fields.newPassword}
      >
        <Input
          ref={nextBox}
          type={type}
          value={next}
          maxLength={128}
          autoComplete="new-password"
          onChange={setNext}
        />
      </Field>
      <Field
        label={t('portal.newPasswordAgain')}
        // Said once the box is left, not while the second one is still being typed.
        errors={
          differs && (tried || (left && again !== '')) ? [t('portal.passwordsDiffer')] : undefined
        }
      >
        <Input
          ref={againBox}
          type={type}
          value={again}
          maxLength={128}
          autoComplete="new-password"
          onChange={setAgain}
          onBlur={() => setLeft(true)}
        />
      </Field>
      <ShowPassword shown={shown} onChange={setShown} />
      {problem && Object.keys(problem.fields).length === 0 ? (
        <Notice tone="strike" live="alert">
          {problem.message}
        </Notice>
      ) : null}
      <Button
        type="submit"
        variant={first ? 'primary' : 'secondary'}
        size="lg"
        className={first ? 'w-full' : ''}
        busy={busy}
      >
        {t('portal.savePassword')}
      </Button>
    </form>
  );
}

function Home({
  me,
  datesReady,
  onSignedOut,
  onSessionOver,
  onPasswordChanged,
}: {
  me: PortalMeDto;
  /** The clinic's clock is known: until then no time is shown. */
  datesReady: boolean;
  onSignedOut: () => void;
  onSessionOver: () => void;
  onPasswordChanged: () => void;
}) {
  const { t } = useTranslation();
  const overview = useQuery({
    queryKey: OVERVIEW,
    queryFn: ({ signal }) => portalGet<PortalOverviewDto>(API.PORTAL.OVERVIEW, signal),
  });
  const { busy, problem, send } = useSend(onSessionOver);
  const [open, setOpen] = useState<PrintDocumentDto | null>(null);
  // The sign-in form is gone from under the button that was pressed: the page starts at its name.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  /** The row last pressed: the wait, or the reason it did not open, shows there. */
  const [pressed, setPressed] = useState<string | null>(null);
  // The two hours are over: the sign-in page, not a list of errors.
  const over = overview.isError && toApiError(overview.error).statusCode === 401;
  useEffect(() => {
    if (over) onSessionOver();
  }, [over, onSessionOver]);

  // On a phone the way back is the phone's own: from a record it leads to the list, not out of here.
  useEffect(() => {
    const back = () => setOpen(null);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const read = (record: PrintDocumentDto) => {
    window.history.pushState({ portalRecord: true }, '');
    setOpen(record);
  };
  const close = () => {
    // Closed at once: going back takes a moment, and a second tap in it would leave the portal.
    setOpen(null);
    const state = window.history.state as { portalRecord?: boolean } | null;
    if (state?.portalRecord) window.history.back();
  };
  // Back at the list, the reader is where they left it.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open && pressed) {
      const row = document.getElementById(rowId(pressed));
      row?.scrollIntoView?.({ block: 'center' });
      row?.focus({ preventScroll: true });
    }
    wasOpen.current = open !== null;
  }, [open, pressed]);

  const show = (record: PortalRecordDto) => {
    // Opened now, while the click allows it; the address follows.
    const tab = record.kind === 'document' ? window.open('', '_blank') : null;
    setPressed(keyOf(record));
    void send(async () => {
      try {
        if (record.kind !== 'document') {
          read(await portalGet<PrintDocumentDto>(API.PORTAL.RECORD(record.kind, record.id)));
          return;
        }
        const { url } = await portalPost<PortalUrlDto>(API.PORTAL.DOCUMENT(record.id));
        if (tab) {
          tab.opener = null;
          tab.location.replace(url);
        } else window.location.assign(url);
      } catch (error) {
        tab?.close();
        throw error;
      }
    });
  };

  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <header className="border-b border-rule">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-2 sm:px-6">
          <Clinic name={me.clinicName} />
          <Button
            variant="ghost"
            className="-me-4 shrink-0"
            busy={busy && pressed === null}
            disabled={busy}
            onClick={() => {
              setPressed(null);
              void send(async () => {
                await portalPost(API.PORTAL.LOGOUT);
                onSignedOut();
              });
            }}
          >
            {t('portal.signOut')}
          </Button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6">
        {/* Signing out is what failed: nobody should walk away from a shared phone believing it worked. */}
        {problem && pressed === null ? (
          <Notice tone="strike" live="alert" title={t('portal.stillSignedIn')} className="mb-5">
            {problem.message}
          </Notice>
        ) : null}
        {open ? <Reader record={open} onClose={close} /> : null}
        {/* Hidden, not taken away: what is typed in "My details" is still there afterwards. */}
        <div hidden={open !== null}>
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-xl font-semibold break-words text-ink outline-none"
          >
            {me.fullName}
          </h1>
          <p className="mb-3 text-graphite-600">{t('portal.number', { code: me.code })}</p>
          <Tabs
            label={t('portal.title')}
            keepMounted
            items={[
              {
                id: 'records',
                label: t('portal.myRecords'),
                content:
                  overview.isError && !over ? (
                    <ErrorState
                      error={overview.error}
                      onRetry={() => void overview.refetch()}
                      retrying={overview.isFetching}
                    />
                  ) : overview.data && datesReady ? (
                    <Overview
                      overview={overview.data}
                      busy={busy}
                      pressed={pressed}
                      problem={problem?.message ?? null}
                      onOpen={show}
                    />
                  ) : (
                    <div className="animate-late space-y-3" aria-hidden>
                      <Skeleton className="h-6 w-44" />
                      <Skeleton className="h-24" />
                      <Skeleton className="h-6 w-32" />
                      <Skeleton className="h-14" />
                      <Skeleton className="h-14" />
                    </div>
                  ),
              },
              {
                id: 'details',
                label: t('portal.myDetails'),
                content: (
                  <Details
                    me={me}
                    onPasswordChanged={onPasswordChanged}
                    onSessionOver={onSessionOver}
                  />
                ),
              },
            ]}
          />
        </div>
      </main>
      <footer className="mx-auto w-full max-w-3xl px-4 pb-8 text-xs text-graphite-600 sm:px-6">
        {t('portal.private')}
      </footer>
    </div>
  );
}

const where = (one: PortalAppointmentDto) => `${one.doctorName}, ${one.branchName}`;
const keyOf = (record: PortalRecordDto) => `${record.kind}:${record.id}`;
const rowId = (key: string) => `record-${key.replace(':', '-')}`;

/** Still ahead, or going on now. */
const OPEN: readonly string[] = ['scheduled', 'checkedIn', 'inConsultation'];
/** A late start is still the next appointment; a booking from this morning nobody closed is not. */
const LATE_MS = 2 * 60 * 60_000;

function Overview({
  overview,
  busy,
  pressed,
  problem,
  onOpen,
}: {
  overview: PortalOverviewDto;
  busy: boolean;
  /** The row last pressed, and why it did not open. */
  pressed: string | null;
  problem: string | null;
  onOpen: (record: PortalRecordDto) => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [now] = useState(() => Date.now());
  const { appointments, records } = overview;
  const next = appointments.find(
    (one) => OPEN.includes(one.status) && Date.parse(one.startsAt) > now - LATE_MS,
  );
  const others = appointments.filter((one) => one !== next);
  // Nothing is booked, but a doctor said when to come back: that is what to know first.
  const today = format.today();
  const askedBack = next
    ? undefined
    : records
        .filter((one) => one.kind === 'followUp' && one.doctorName && (one.detail ?? '') >= today)
        // The soonest. No `toSorted`: patients' phones are older than the clinic's computers.
        .reduce<PortalRecordDto | undefined>(
          (soonest, one) =>
            soonest && (soonest.detail ?? '') <= (one.detail ?? '') ? soonest : one,
          undefined,
        );
  const weekday = (at: string) => {
    const day = format.dayOf(at);
    return day ? format.weekdayNames('long')[new Date(`${day}T00:00:00Z`).getUTCDay()] : '';
  };

  return (
    <>
      <Section title={t(next ? 'portal.nextAppointment' : 'portal.appointments')}>
        {next ? (
          <>
            <p className="text-lg font-semibold text-ink">
              {weekday(next.startsAt)}, {format.date(next.startsAt)},{' '}
              <span className="whitespace-nowrap">{format.time(next.startsAt)}</span>
            </p>
            <p className="mt-0.5 text-graphite-700">{where(next)}</p>
            {next.status === 'scheduled' ? null : (
              <p className="mt-1.5">
                <StatusDot>{t(`appointments.statuses.${next.status}`)}</StatusDot>
              </p>
            )}
          </>
        ) : (
          <>
            <p className="text-graphite-700">{t('portal.noAppointments')}</p>
            {askedBack ? (
              <p className="mt-1 font-medium text-ink">
                {t('portal.askedBack', {
                  doctor: askedBack.doctorName,
                  date: format.date(askedBack.detail),
                })}
              </p>
            ) : null}
          </>
        )}
        {others.length > 0 ? (
          <>
            <h3 className="mt-6 font-semibold text-ink">{t('portal.otherAppointments')}</h3>
            <ul className="mt-2 divide-y divide-rule border-t border-rule">
              {others.map((one) => (
                <li key={one.id} className="flex items-baseline justify-between gap-4 py-3">
                  <span className="min-w-0">
                    <span className="block text-ink">{format.dateTime(one.startsAt)}</span>
                    <span className="block break-words text-graphite-600">{where(one)}</span>
                  </span>
                  <span className="shrink-0 text-graphite-700">
                    {t(`appointments.statuses.${one.status}`)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Section>
      <Records records={records} busy={busy} pressed={pressed} problem={problem} onOpen={onOpen} />
    </>
  );
}

/** More than this and somebody looking for one kind of record has to hunt for it. */
const MANY = 8;

function Records({
  records,
  busy,
  pressed,
  problem,
  onOpen,
}: {
  records: PortalRecordDto[];
  busy: boolean;
  pressed: string | null;
  problem: string | null;
  onOpen: (record: PortalRecordDto) => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [kind, setKind] = useState('');
  if (records.length === 0)
    return (
      <Section title={t('portal.records')}>
        <p className="font-medium text-ink">{t('portal.noRecords')}</p>
        <p className="mt-1 max-w-prose text-graphite-600">{t('portal.noRecordsBody')}</p>
      </Section>
    );

  const kindName = (of: string) => t(`portal.kinds.${of as 'consultation'}`);
  const kinds = [...new Set(records.map((one) => one.kind))];
  return (
    <Section
      title={t('portal.records')}
      hint={t('portal.recordsHint')}
      actions={
        records.length > MANY && kinds.length > 1 ? (
          <label className="flex items-center gap-2.5 text-graphite-700">
            {t('portal.show')}
            {/* The phone's own list: the easiest one to use with a thumb. */}
            <NativeSelect value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="">{t('portal.allRecords')}</option>
              {kinds.map((one) => (
                <option key={one} value={one}>
                  {kindName(one)}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : null
      }
    >
      <ul className="divide-y divide-rule border-t border-rule">
        {records
          .filter((record) => kind === '' || record.kind === kind)
          .map((record) => {
            const key = keyOf(record);
            const file = record.kind === 'document';
            /** A prescription and a laboratory report have only a number to add, for a call to the clinic. */
            const numbered = record.kind === 'prescription' || record.kind === 'labReport';
            const about =
              record.kind === 'followUp'
                ? t('portal.comeBack', { date: format.date(record.detail) })
                : numbered
                  ? null
                  : record.detail;
            return (
              <li key={key}>
                <button
                  id={rowId(key)}
                  type="button"
                  disabled={busy}
                  aria-busy={busy && pressed === key}
                  onClick={() => onOpen(record)}
                  className="group flex w-full items-start gap-3 py-3.5 text-start aria-busy:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold break-words text-ink group-hover:text-pen-700 group-hover:underline">
                      {file ? record.title : kindName(record.kind)}
                    </span>
                    {about ? (
                      <span className="block break-words text-graphite-800">{about}</span>
                    ) : null}
                    {record.doctorName ? (
                      <span className="block break-words text-graphite-600">
                        {record.doctorName}
                      </span>
                    ) : null}
                    {numbered && record.detail ? (
                      <span className="block text-xs text-graphite-600">
                        {t('portal.recordNumber', { number: record.detail })}
                      </span>
                    ) : null}
                    {file ? (
                      <span className="block text-xs text-graphite-600">
                        {t('portal.opensInTab')}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-graphite-700">{format.date(record.at)}</span>
                  <Icon
                    name="chevronRight"
                    size={18}
                    className="mt-[3px] shrink-0 text-graphite-400"
                  />
                </button>
                {problem && pressed === key ? (
                  <Notice tone="strike" live="alert" className="mb-3.5">
                    {problem}
                  </Notice>
                ) : null}
              </li>
            );
          })}
      </ul>
    </Section>
  );
}

/**
 * A released record, set out to be read on the screen it is on. The clinic's own page, as it prints,
 * is one press away and is what "Print or save as PDF" gives.
 */
function Reader({ record, onClose }: { record: PrintDocumentDto; onClose: () => void }) {
  const { t } = useTranslation();
  const [asPrinted, setAsPrinted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // A new page as far as the reader is concerned: it starts at the top, and is read out from there.
  useEffect(() => {
    document.documentElement.scrollTop = 0;
    heading.current?.focus();
  }, []);
  const { tokens, rx, watermark } = record;
  const from = [tokens.doctorName, tokens.branchName].filter(Boolean).join(', ');
  const number = tokens.documentNumber;
  const phone = tokens.branchPhone ?? tokens.clinicPhone;
  return (
    <article>
      <Button variant="ghost" className="-ms-4" icon="chevronLeft" onClick={onClose}>
        {t('portal.back')}
      </Button>
      <h1 ref={heading} tabIndex={-1} className="mt-2 text-xl font-semibold text-ink outline-none">
        {t(`portal.kinds.${record.kind as 'consultation'}`, { defaultValue: record.title })}
      </h1>
      {tokens.date ? <p className="mt-0.5 text-graphite-700">{tokens.date}</p> : null}
      {from ? <p className="break-words text-graphite-700">{from}</p> : null}
      {number ? (
        <p className="text-xs text-graphite-600">{t('portal.recordNumber', { number })}</p>
      ) : null}
      {watermark ? (
        <Notice tone="flag" className="mt-4">
          {watermark.charAt(0) + watermark.slice(1).toLowerCase()}
        </Notice>
      ) : null}
      {/* Quiet: the record is what they came for, and it starts right underneath. */}
      <div className="mt-4 mb-6 flex flex-wrap items-center gap-x-5 gap-y-1">
        <Button size="lg" onClick={() => void printHtml(pageHtml(record, currentLanguage()))}>
          {t('portal.print')}
        </Button>
        <Button
          variant="quiet"
          size="lg"
          className="px-0!"
          onClick={() => setAsPrinted(!asPrinted)}
        >
          {t(asPrinted ? 'portal.asText' : 'portal.asPrinted')}
        </Button>
      </div>
      {asPrinted ? (
        <Paper record={record} />
      ) : rx ? (
        <PrescriptionText rx={rx} />
      ) : (
        inReadingOrder(record).map((section, index) => (
          <RecordSection key={index} kind={record.kind} section={section} />
        ))
      )}
      {phone ? (
        <p className="border-t border-rule pt-4 pb-7 text-graphite-700">
          {t('portal.questions')}{' '}
          <a
            href={`tel:${phone.replace(/[^+\d]/g, '')}`}
            className="inline-block py-2.5 font-medium whitespace-nowrap text-pen-700 hover:underline"
          >
            {phone}
          </a>
        </p>
      ) : null}
    </article>
  );
}

/** On a prescription the medicines come first, as they do on a two-column pad. */
function inReadingOrder({ kind, sections }: PrintDocumentDto) {
  if (kind !== 'prescription') return sections;
  return [...sections.filter((one) => one.table), ...sections.filter((one) => !one.table)];
}

/** Lines as they were written, each in its own direction: Urdu starts at the right. */
function Lines({ text }: { text: string }) {
  return text.split('\n').map((line, index) => (
    <span
      key={index}
      dir="auto"
      className="block break-words [&:dir(rtl)]:mt-1 [&:dir(rtl)]:text-md"
    >
      {line}
    </span>
  ));
}

const TEXT = 'text-graphite-800';

/** The clinic's own headings, in the words a patient would use. The printed page keeps the clinic's. */
const PLAIN: Partial<
  Record<string, 'reason' | 'illness' | 'pastHealth' | 'measurements' | 'corrections'>
> = {
  'Chief complaint': 'reason',
  'History of present illness': 'illness',
  'Past history': 'pastHealth',
  'Vital signs': 'measurements',
  Amendments: 'corrections',
};

function RecordSection({ kind, section }: { kind: string; section: PrintSectionDto }) {
  const { t } = useTranslation();
  const { heading, text, table } = section;
  const medicines = kind === 'prescription' && table?.columns.length === 6;
  const results = kind === 'labReport' && table?.columns.length === 5;
  const plain = heading ? PLAIN[heading] : undefined;
  return (
    <Section
      title={medicines ? t('portal.medicines') : plain ? t(`portal.${plain}`) : (heading ?? '')}
    >
      {text ? (
        <p className={TEXT}>
          <Lines text={text} />
        </p>
      ) : null}
      {!table ? null : medicines ? (
        <Medicines medicines={table.rows.map(([, name, ...how]) => ({ name: name ?? '', how }))} />
      ) : results ? (
        <Results table={table} />
      ) : (
        <PlainTable title={heading ?? ''} table={table} />
      )}
    </Section>
  );
}

/** A prescription on a two-column pad: what to take first, then what was found. */
function PrescriptionText({ rx }: { rx: NonNullable<PrintDocumentDto['rx']> }) {
  const { t } = useTranslation();
  return (
    <>
      <Section title={t('portal.medicines')}>
        <Medicines
          medicines={rx.medicines.map((one) => ({
            name:
              [one.name, one.strength, one.form].filter(Boolean).join(' ') +
              (one.generic ? `\n(${one.generic})` : ''),
            // Set apart by a long dash for the printed line; here each part has a line of its own.
            how: [one.dose, ...(one.taken ?? '').split(' \u2014 '), one.urdu],
          }))}
        />
      </Section>
      {rx.advice.length > 0 ? (
        <Section title={t('portal.advice')}>
          <ul className="space-y-2">
            {rx.advice.map((one, index) => (
              <li key={index} className={TEXT}>
                <Lines text={[one.english, one.urdu].filter(Boolean).join('\n')} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {rx.followUp ? (
        <Section title={t('portal.kinds.followUp')}>
          <p className={TEXT}>
            <Lines text={[rx.followUp.english, rx.followUp.urdu].filter(Boolean).join('\n')} />
          </p>
        </Section>
      ) : null}
      {rx.diagnoses.length > 0 ? (
        <Section title={t('portal.diagnosis')}>
          <p className={TEXT}>
            <Lines text={rx.diagnoses.join('\n')} />
          </p>
        </Section>
      ) : null}
      {rx.vitals.length > 0 ? (
        <Section title={t('portal.measurements')}>
          <p className={TEXT}>
            <Lines text={rx.vitals.join('\n')} />
          </p>
        </Section>
      ) : null}
      {rx.examination ? (
        <Section title={t('portal.examination')}>
          <p className={TEXT}>
            <Lines text={rx.examination} />
          </p>
        </Section>
      ) : null}
    </>
  );
}

/**
 * One medicine under another, each with everything the doctor wrote about taking it: how much, how
 * often, for how long, one to a line, because that is what a patient comes back to look up.
 */
function Medicines({
  medicines,
}: {
  /** The name's second line is the generic name. */
  medicines: { name: string; how: (string | null)[] }[];
}) {
  const { t } = useTranslation();
  /** The prescription's own short word, written out on a line of its own: "5 days, Qty 15". */
  const plainly = (line: string) =>
    line.replace(
      /(, )?\bQty ([\d.]+)$/,
      (_, joined: string | undefined, number: string) =>
        (joined ? '\n' : '') + t('portal.quantity', { number }),
    );
  return (
    <ol className="divide-y divide-rule border-t border-rule">
      {medicines.map((medicine, index) => {
        const [name, ...rest] = medicine.name.split('\n');
        return (
          <li key={index} className="py-3.5">
            <p className="font-semibold break-words text-ink">{name}</p>
            {rest.length > 0 ? (
              <p className="break-words text-graphite-600">{rest.join(' ')}</p>
            ) : null}
            <p className="mt-1 text-graphite-800">
              <Lines
                text={medicine.how
                  .filter(Boolean)
                  .map((line) => plainly(line!))
                  .join('\n')}
              />
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** Each test with its result at the end of the line, and what is usual underneath. */
function Results({ table }: { table: PrintTableDto }) {
  const { t } = useTranslation();
  return (
    <ul className="divide-y divide-rule border-t border-rule">
      {table.rows.map(([test, result, flag, unit, range], index) => {
        const [name, ...notes] = (test ?? '').split('\n');
        return (
          <li key={index} className="flex items-start justify-between gap-4 py-3">
            <div className="min-w-0">
              <p className="break-words text-ink">{name}</p>
              {range ? (
                <p className="text-graphite-600">
                  {t('portal.usualRange', {
                    // "0 - 45" could be read as a minus.
                    range: range.replace(/^([\d.]+) - ([\d.]+)$/, (_, low: string, high: string) =>
                      t('portal.rangeTo', { low, high }),
                    ),
                  })}
                </p>
              ) : null}
              {notes.length > 0 ? (
                <p className="mt-1 text-graphite-700">
                  <Lines text={notes.join('\n')} />
                </p>
              ) : null}
            </div>
            <div className="max-w-[50%] shrink-0 text-end">
              <p className="font-semibold break-words text-ink">
                {[result, unit].filter(Boolean).join(' ')}
              </p>
              {flag ? (
                <StatusDot tone="flag">
                  {flag === 'High' ? t('portal.high') : flag === 'Low' ? t('portal.low') : flag}
                </StatusDot>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PlainTable({ title, table }: { title: string; table: PrintTableDto }) {
  return (
    <Table label={title}>
      <thead>
        <tr>
          {table.columns.map((column, index) => (
            <Th key={index}>{column}</Th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, at) => (
              <Td key={at}>{cell ? <Lines text={cell} /> : null}</Td>
            ))}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

const PIXELS_PER_MM = 96 / 25.4;

/** The record as the clinic prints it, in a frame that may run nothing, the whole sheet in view. */
function Paper({ record }: { record: PrintDocumentDto }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(([entry]) => setRoom(entry?.contentRect.width ?? 0));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const width = Math.ceil(record.pad.widthMm * PIXELS_PER_MM);
  const height = Math.ceil(record.pad.heightMm * PIXELS_PER_MM) + 1;
  const scale = room > 0 ? Math.min(1, room / width) : 1;
  return (
    <div
      ref={box}
      className="relative overflow-hidden rounded-lg border border-rule bg-white"
      style={{ height: height * scale }}
    >
      <iframe
        title={record.title}
        sandbox=""
        srcDoc={pageHtml(record, currentLanguage(), true)}
        className="absolute top-0 left-0 origin-top-left"
        style={{ width, height, transform: `scale(${scale})` }}
      />
    </div>
  );
}

function Details({
  me,
  onPasswordChanged,
  onSessionOver,
}: {
  me: PortalMeDto;
  onPasswordChanged: () => void;
  onSessionOver: () => void;
}) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const { busy, problem, send } = useSend(onSessionOver);
  const element = useFocusRefused(problem);
  const [state, setState] = useState<'unsaved' | 'saved' | null>(null);
  /** Counts the changes: one made while a save is on its way is not in it. */
  const changes = useRef(0);
  const [form, setForm] = useState({
    phone: me.phone ?? '',
    email: me.email ?? '',
    address: me.address ?? '',
    city: me.city ?? '',
    allowEmail: me.allowEmail,
    allowSms: me.allowSms,
  });
  const set = (over: Partial<typeof form>) => {
    changes.current += 1;
    setState('unsaved');
    setForm((current) => ({ ...current, ...over }));
  };
  return (
    <>
      <form
        ref={element}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const sent = changes.current;
          void send(async () => {
            const body: SavePortalContact = {
              phone: form.phone.trim() || null,
              email: form.email.trim() || null,
              address: form.address.trim() || null,
              city: form.city.trim() || null,
              allowEmail: form.allowEmail,
              allowSms: form.allowSms,
            };
            cache.setQueryData(ME, await portalPut<PortalMeDto>(API.PORTAL.CONTACT, body));
            if (changes.current === sent) setState('saved');
          });
        }}
      >
        <FormSection large title={t('portal.contact')} hint={t('portal.contactHint')}>
          <Field label={t('fields.phone')} errors={problem?.fields.phone}>
            <Input
              type="tel"
              value={form.phone}
              maxLength={30}
              autoComplete="tel"
              onChange={(phone) => set({ phone })}
            />
          </Field>
          <Field label={t('fields.email')} errors={problem?.fields.email}>
            <Input
              type="email"
              value={form.email}
              maxLength={256}
              autoComplete="email"
              onChange={(email) => set({ email })}
            />
          </Field>
          <Field label={t('fields.address')} errors={problem?.fields.address} wide>
            <Input value={form.address} maxLength={500} onChange={(address) => set({ address })} />
          </Field>
          <Field label={t('fields.city')} errors={problem?.fields.city}>
            <Input value={form.city} maxLength={100} onChange={(city) => set({ city })} />
          </Field>
          <div className="col-span-full">
            <Checkbox
              label={t('portal.allowEmail')}
              checked={form.allowEmail}
              onChange={(allowEmail) => set({ allowEmail })}
              className="py-2.5"
            />
            <Checkbox
              label={t('portal.allowSms')}
              checked={form.allowSms}
              onChange={(allowSms) => set({ allowSms })}
              className="py-2.5"
            />
          </div>
          <div className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" variant="primary" size="lg" busy={busy}>
              {t('common.save')}
            </Button>
            {problem && Object.keys(problem.fields).length === 0 ? (
              <p role="alert" className="text-strike-700">
                {problem.message}
              </p>
            ) : state && !busy ? (
              <output>
                {state === 'saved' ? (
                  <StatusDot tone="mark">{t('portal.contactSaved')}</StatusDot>
                ) : (
                  <StatusDot tone="flag">{t('saveState.unsaved')}</StatusDot>
                )}
              </output>
            ) : null}
          </div>
        </FormSection>
      </form>
      <div className="border-t border-rule pt-6">
        <FormSection
          large
          title={t('portal.changePassword')}
          hint={t('portal.signInAgain')}
          cols={1}
        >
          <div className="max-w-sm">
            <NewPassword
              rule={me.password}
              onDone={onPasswordChanged}
              onSessionOver={onSessionOver}
            />
          </div>
        </FormSection>
      </div>
    </>
  );
}
