import { useEffect, useState } from 'react';

/**
 * The current instant, re-rendered on each boundary of `intervalMs` — aligned
 * to the wall clock, so a minute display turns over when the minute does
 * rather than up to a minute late. Format it with `useFormat().time(now)`,
 * which shows it on the business's clock.
 */
export function useBusinessClock(intervalMs = 1_000): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      const delay = intervalMs - (Date.now() % intervalMs) + 5;
      timer = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, delay);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [intervalMs]);

  return now;
}
