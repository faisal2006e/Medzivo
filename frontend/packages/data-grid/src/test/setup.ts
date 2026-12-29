// Registers the jest-dom matchers (toBeInTheDocument, …) with Vitest's expect.
// oxlint-disable-next-line import/no-unassigned-import
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

/*
 * jsdom does not implement the two observers the grid uses for layout
 * (column fitting, footer measurement) and infinite-scroll prefetch. They only
 * drive geometry, which jsdom does not have either, so inert stand-ins are
 * enough for behaviour tests.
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

const g = globalThis as Record<string, unknown>;
if (!g.ResizeObserver) g.ResizeObserver = InertResizeObserver;
if (!g.IntersectionObserver) g.IntersectionObserver = InertIntersectionObserver;

afterEach(() => {
  cleanup();
  // URL state (sort / filter params) must not leak between tests.
  window.history.replaceState(null, '', '/');
});
