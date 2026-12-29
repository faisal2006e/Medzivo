import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusDot } from '@/components/ui/Badge';

/** Where the work on this page stands. */
export type SaveState = 'saving' | 'unsaved' | 'saved';

export interface FormActionsProps {
  /** Said in words beside the buttons, so nobody leaves or signs in doubt. */
  state?: SaveState | null;
  /** In place of the state: what is still missing, or why a button is off. */
  note?: ReactNode;
  children: ReactNode;
}

/** The button of the bar under the pointer, also a switched-off one, which gets no events of its own. */
function buttonAt({ currentTarget, clientX, clientY }: MouseEvent<HTMLElement>) {
  return (
    [...currentTarget.querySelectorAll('button')].find((button) => {
      const box = button.getBoundingClientRect();
      return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
    }) ?? null
  );
}

/**
 * The Save bar at the foot of every page one types into: in reach at the bottom of the window while
 * the page scrolls under it, and at the end of the page once that is reached. It stands under the
 * fields, on their side of the page, not at the window's far edge.
 *
 * Ctrl+S presses its Save button: the one marked `data-save`, else the submit button. A date, a time
 * and a number are taken over when their field is left, so the field is left for that moment.
 *
 * A press on Save leaves the field too. When that is what switches Save on, the browser counts the
 * press for the bar and not for the button, and the click would be lost: the bar passes it on.
 *
 * A sticky element sticks to its scroll container's PADDING edge, so a plain
 * `bottom-0` would float the bar a padding's height above the window's edge,
 * with the form scrolling past beneath it. The negative offsets are the
 * BackOffice `<main>`'s bottom padding (`py-5 lg:py-6`); change them together.
 */
export function FormActions({ state = null, note, children }: FormActionsProps) {
  const { t } = useTranslation();
  const bar = useRef<HTMLDivElement>(null);
  const pressed = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's')
        return;
      // Other tabs keep their pages, and their bars, hidden; and a dialog is a page of its own.
      if (!bar.current || bar.current.closest('[hidden]')) return;
      event.preventDefault();
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const field =
        document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
      field?.blur();
      // A moment later: what the field handed over has reached the page by then, and the Save button.
      window.setTimeout(() => {
        const save =
          bar.current?.querySelector<HTMLButtonElement>('button[data-save]') ??
          bar.current?.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (save && !save.disabled) save.click();
        if (field?.isConnected && document.activeElement === document.body) field.focus();
      });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    // Not a control of its own: it only finishes the press on a button inside it.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      ref={bar}
      data-action-bar
      onPointerDown={(event) => {
        const button = buttonAt(event);
        pressed.current = button?.disabled ? button : null;
      }}
      onClick={(event) => {
        const button = pressed.current;
        pressed.current = null;
        if (!button || button.disabled || button.contains(event.target as Node)) return;
        if (buttonAt(event) === button) button.click();
      }}
      className="sticky -bottom-5 z-10 flex flex-wrap items-center justify-end gap-2 border-t border-rule bg-paper py-3 lg:-bottom-6"
    >
      {note || state ? (
        // Three buttons fill a phone: the words stand over them, so that none drops to a line of its own.
        <output className="me-auto text-sm text-graphite-600 max-sm:has-[~button~button~button]:basis-full">
          {note ??
            (state === 'unsaved' ? (
              <StatusDot tone="flag">{t('saveState.unsaved')}</StatusDot>
            ) : (
              t(`saveState.${state!}`)
            ))}
        </output>
      ) : null}
      {children}
    </div>
  );
}
