import { useEffect, useState } from 'react';

/**
 * `value`, once it has stopped changing for `delayMs` — for a request that
 * follows typing (a return's preview) without one per keystroke. Compare by
 * value: pass a string (a JSON key) rather than a fresh object each render.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
