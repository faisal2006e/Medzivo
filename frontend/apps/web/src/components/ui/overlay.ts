import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * What every modal surface (Dialog, Drawer) shares: Escape closes only the
 * TOPMOST one, Tab cycles inside it, focus moves in on open and back to the
 * opener on close.
 */

/* ── The layer stack ─────────────────────────────────────────────────────── */

const layers: symbol[] = [];

/** Whether a modal surface is open — the computer's hotkeys and scanner stand down while one is. */
export function hasOpenModal(): boolean {
  return layers.length > 0;
}

/**
 * Registers a modal layer for the lifetime of the component. Escape closes the
 * topmost layer only — a confirmation opened from a drawer closes alone, not
 * with the drawer under it. Dropdowns and calendars inside a layer stop their
 * own Escape before it gets here.
 */
export function useModalLayer(onEscape: () => void): void {
  const handler = useRef(onEscape);
  useLayoutEffect(() => {
    handler.current = onEscape;
  });

  useEffect(() => {
    const layer = Symbol('modal-layer');
    layers.push(layer);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (layers[layers.length - 1] !== layer) return;
      event.preventDefault();
      handler.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const index = layers.lastIndexOf(layer);
      if (index >= 0) layers.splice(index, 1);
    };
  }, []);
}

/* ── Focus ───────────────────────────────────────────────────────────────── */

const TABBABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const FIELD =
  'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [role="combobox"]:not([disabled])';

/** Tabbable descendants in DOM order, skipping anything hidden or inert. */
export function tabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (element) =>
      element.tabIndex >= 0 && !element.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
}

/**
 * Keeps Tab inside `ref` while it is mounted: Tab from the last element goes to
 * the first, Shift+Tab from the first to the last.
 *
 * A NATIVE listener on the container, deliberately: React bubbles synthetic
 * events through portals, so a dropdown panel portalled to <body> from inside a
 * dialog would otherwise have its Tab re-routed by the dialog. Natively, the
 * panel is outside the container and handles its own Tab.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const items = tabbableElements(container);
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof HTMLElement && container.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first || active === container) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    container.addEventListener('keydown', onKey);
    return () => container.removeEventListener('keydown', onKey);
  }, [ref]);
}

/**
 * Moves focus into `ref` on mount and back to whatever opened it on unmount.
 *
 * The opener is read during the FIRST RENDER — before a field inside can take
 * the focus with `autoFocus`, which runs before effects. Inside the surface,
 * the order is: a `[data-autofocus]` control, else the first form field, else
 * the first tabbable, else the surface itself.
 */
export function useFocusOnMount(ref: RefObject<HTMLElement | null>): void {
  const opener = useRef<Element | null>(
    typeof document === 'undefined' ? null : document.activeElement,
  );

  useEffect(() => {
    const container = ref.current;
    // In development StrictMode runs this twice and the first cleanup hands focus
    // to the opener; a field that already holds focus inside keeps it.
    if (container && !container.contains(document.activeElement)) {
      const target =
        container.querySelector<HTMLElement>('[data-autofocus]') ??
        Array.from(container.querySelectorAll<HTMLElement>(FIELD)).find(
          (element) => element.tabIndex >= 0,
        ) ??
        tabbableElements(container)[0] ??
        container;
      target.focus();
    }
    const previous = opener.current;
    return () => giveBack(previous);
  }, [ref]);
}

/** Focus on nothing at all: the next Tab would start at the top of the window. */
const isLost = () => !document.activeElement || document.activeElement === document.body;

/** What the closed surface stood on: another one, else the open tab, else the main area. */
function focusPage(): void {
  const page =
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')).at(
      -1,
    ) ??
    document.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])') ??
    document.querySelector<HTMLElement>('main');
  if (!page) return;
  if (!page.hasAttribute('tabindex')) page.tabIndex = -1;
  page.focus({ preventScroll: true });
}

/**
 * Focus back to the opener. What was just confirmed often takes the opener away — "Sign" on a signed
 * record, "Remove" on a removed signature — at once, or when the record has been read again a moment
 * later. The focus then stays on the page instead of falling out of it.
 */
function giveBack(opener: Element | null): void {
  if (!(opener instanceof HTMLElement)) return;
  if (opener.isConnected) opener.focus();
  let looks = 0;
  const look = () => {
    if (opener.isConnected && !isLost()) {
      if (document.activeElement === opener && ++looks < 12) window.setTimeout(look, 250);
      return;
    }
    if (isLost()) focusPage();
  };
  look();
}
