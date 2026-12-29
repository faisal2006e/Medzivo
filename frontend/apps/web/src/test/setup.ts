// Registers the jest-dom matchers (toBeInTheDocument, …) with Vitest's expect.
// oxlint-disable-next-line import/no-unassigned-import
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
// Initialises i18next (with the app's resources) before any component renders.
import { setLocale } from '@/i18n';
import { applyFormatSettings } from '@/utils/format';
import { server } from './server';

/*
 * jsdom has no layout, so it has none of the observers that measure it. The
 * ported grid uses them for column fitting and infinite-scroll prefetch — pure
 * geometry — so inert stand-ins are enough for behaviour tests (the grid
 * package's own test setup does the same).
 */
class InertResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

class InertIntersectionObserver {
  readonly root = null;
  readonly rootMargin = '0px';
  readonly thresholds: readonly number[] = [];
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const globals = globalThis as Record<string, unknown>;
globals.ResizeObserver ??= InertResizeObserver;
globals.IntersectionObserver ??= InertIntersectionObserver;

// Vitest runs without globals, so Testing Library's automatic cleanup is wired here.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  // The formatter and the language are app-wide: a test that changes them must not leak.
  applyFormatSettings(null);
  setLocale('en');
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* no storage in this environment */
  }
});

afterAll(() => server.close());
