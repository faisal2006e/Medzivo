import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useDrawnWidth } from '../components/drawnWidth';
import { onlyOpensRow } from '../components/rowMenu';

const action = () => {};

/** A device: which media queries are true on it. */
function device(...parts: string[]) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: parts.some((part) => query.includes(part)),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

afterEach(() => vi.unstubAllGlobals());

describe('the "More" button of a row under a finger', () => {
  it('is spared only where the menu does no more than a tap', () => {
    expect(onlyOpensRow({ onViewAction: action })).toBe(true);
    expect(onlyOpensRow({ onViewAction: action, onEditAction: action })).toBe(false);
    expect(onlyOpensRow({ onViewAction: action, customContextMenuItems: [{}] })).toBe(false);
    expect(onlyOpensRow({ onEditAction: action })).toBe(false);
    expect(onlyOpensRow({})).toBe(false);
  });

  it('has room of its own in the column that carries it', () => {
    const name = { width: 200, dataType: 'string' as const };
    const extra = (onlyOpens: boolean) => {
      const { result } = renderHook(() =>
        useDrawnWidth({ hasRowMenu: true, onlyOpens, headerSearch: false }),
      );
      return result.current(name, { hasMenuButton: true }) - result.current(name);
    };
    device('hover: hover');
    expect(extra(false)).toBe(20);
    device('pointer: coarse');
    expect(extra(false)).toBe(28);
    expect(extra(true)).toBe(0);
  });
});

describe('a column with a width of its own on a phone', () => {
  it('is drawn that wide there, and as saved anywhere else', () => {
    const when = { width: 165, phoneWidth: 128, dataType: 'string' as const };
    const drawn = () =>
      renderHook(() => useDrawnWidth({ hasRowMenu: false, headerSearch: false })).result.current(
        when,
      );
    device('hover: hover');
    expect(drawn()).toBe(165);
    device('max-width: 640px');
    expect(drawn()).toBe(128);
  });
});
