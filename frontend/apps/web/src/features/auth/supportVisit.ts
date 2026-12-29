import type { MeDto } from '@/types/auth';

/**
 * A Medzivo Support visit's link and its end (docs/27).
 *
 * The admin portal opens `/support#code=…`: the code rides in the fragment, which no request, log or
 * Referer ever carries, and is taken off the address as soon as the page reads it. It works once, so
 * it is exchanged once per page load — React's development double effect must not spend it twice.
 */

const ENDED_KEY = 'medicore.supportEnded';

let takenCode: string | null = null;
const exchanges = new Map<string, Promise<MeDto>>();

/** The code from the address, read once and removed from it (and from the history entry). */
export function takeSupportCode(): string | null {
  if (typeof window === 'undefined') return takenCode;
  const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('code');
  if (fromHash) {
    takenCode = fromHash;
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${window.location.search}`,
    );
  }
  return takenCode;
}

/** Exchanges a code for the visit's session once, however often it is asked. */
export function exchangeSupportCode(
  code: string,
  enter: (code: string) => Promise<MeDto>,
): Promise<MeDto> {
  let exchange = exchanges.get(code);
  if (!exchange) {
    // Spent either way: coming back to /support later must not replay it.
    const done = () => {
      if (takenCode === code) takenCode = null;
    };
    exchange = enter(code);
    exchange.then(done, done);
    exchanges.set(code, exchange);
  }
  return exchange;
}

/** Remembers, for this tab, that a support visit has just ended: the next page says so. */
export function markSupportVisitEnded(): void {
  try {
    sessionStorage.setItem(ENDED_KEY, '1');
  } catch {
    /* No storage: the clinic's sign-in page shows instead. */
  }
}

export function supportVisitEnded(): boolean {
  try {
    return sessionStorage.getItem(ENDED_KEY) === '1';
  } catch {
    return false;
  }
}

export function forgetSupportVisitEnded(): void {
  try {
    sessionStorage.removeItem(ENDED_KEY);
  } catch {
    /* Nothing kept. */
  }
}

/** For tests: forgets the code this page load took. */
export function resetSupportCode(): void {
  takenCode = null;
  exchanges.clear();
}
