import { useSyncExternalStore } from 'react';

/** Whether a CSS media query matches, following it as it changes (a tablet turned, a tablet docked). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(query).matches
        : false,
    () => false,
  );
}

/**
 * The device is worked by touch: a phone or a tablet, where nothing hovers and a double-click or a
 * right-click is not something a finger does. A laptop with a touch screen still has its mouse.
 */
export function useTouchScreen(): boolean {
  return useMediaQuery('(hover: none) and (pointer: coarse)');
}
