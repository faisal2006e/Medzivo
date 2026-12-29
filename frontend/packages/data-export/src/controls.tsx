import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X, type LucideIcon } from 'lucide-react';

/**
 * The few controls the export dialog and its messages are made of.
 *
 * This package cannot import the app's own components, so these repeat their
 * classes (apps/web/src/components/ui: Button, Input, Checkbox, Segmented,
 * Dialog). When one of those changes its look, change it here too, or the export
 * dialog starts to look like another product again. Colours come from the theme's
 * tokens only.
 */

/* ── Icons ───────────────────────────────────────────────────────────────── */

export function Glyph({
  icon: Shape,
  size = 16,
  className = '',
}: {
  icon: LucideIcon;
  size?: number;
  className?: string;
}) {
  return (
    <Shape
      size={size}
      strokeWidth={1.5}
      absoluteStrokeWidth
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    />
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 animate-spin ${className}`}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

/* ── Buttons ─────────────────────────────────────────────────────────────── */

const BUTTON_BASE =
  'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md ' +
  'font-medium transition-colors duration-100 select-none ' +
  'disabled:pointer-events-none disabled:opacity-50 aria-busy:pointer-events-none aria-busy:opacity-50';

const BUTTON_VARIANTS = {
  primary: 'bg-pen-600 text-white hover:bg-pen-700 active:bg-pen-800',
  secondary:
    'bg-surface text-graphite-800 ring-1 ring-inset ring-rule-strong ' +
    'hover:bg-graphite-50 hover:text-ink active:bg-graphite-100',
  quiet:
    'text-pen-700 underline-offset-2 decoration-pen-300 hover:text-pen-900 hover:underline',
};

const BUTTON_SIZES = {
  md: 'h-9 px-4 text-sm pointer-coarse:h-11',
  /* A quiet button is a line of text: no box to pad, but room for a finger. */
  text: 'text-sm pointer-coarse:min-h-10',
};

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BUTTON_VARIANTS;
  size?: keyof typeof BUTTON_SIZES;
  icon?: LucideIcon;
  /**
   * At work: a spinner over the label, which keeps its width, and no second
   * press. Not `disabled`, which would drop the keyboard's focus.
   */
  busy?: boolean;
}

export function ActionButton({
  variant = 'secondary',
  size = 'md',
  icon,
  busy = false,
  disabled,
  onClick,
  className = '',
  children,
  ...rest
}: ActionButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      disabled={disabled && !busy}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onClick}
      className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
    >
      {busy ? <Spinner className="absolute" /> : null}
      <span className={`inline-flex min-w-0 items-center gap-2 ${busy ? 'opacity-0' : ''}`}>
        {icon ? <Glyph icon={icon} /> : null}
        <span className="truncate">{children}</span>
      </span>
    </button>
  );
}

/* ── Fields ──────────────────────────────────────────────────────────────── */

/** A field's look. Its width is the caller's: a field is as wide as its answer. */
export const FIELD =
  'h-9 rounded-md border border-field bg-surface px-3 text-base text-ink outline-none ' +
  'transition-[border-color,box-shadow] duration-100 pointer-coarse:h-11 pointer-coarse:text-md ' +
  'placeholder:text-graphite-500 hover:border-graphite-400 ' +
  'focus:border-pen-600 focus:ring-2 focus:ring-pen-200';

export const FIELD_LABEL = 'mb-1.5 block text-sm font-medium text-graphite-800';

export function SelectBox({
  id,
  value,
  onChange,
  options,
  className = '',
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  /** Its width. */
  className?: string;
}) {
  return (
    <span className={`relative block ${className}`}>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${FIELD} w-full cursor-pointer appearance-none pe-9`}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Glyph
        icon={ChevronDown}
        className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-graphite-500"
      />
    </span>
  );
}

const CHECK_MARK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='white'%3E%3Cpath d='M12.2 4.8a1 1 0 0 1 0 1.4l-5 5a1 1 0 0 1-1.4 0l-2-2a1 1 0 0 1 1.4-1.4l1.3 1.3 4.3-4.3a1 1 0 0 1 1.4 0Z'/%3E%3C/svg%3E\")";

/** A tick box and its words, one target. */
export function CheckRow({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 py-1 pointer-coarse:py-2.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className={
          'mt-0.5 size-4 shrink-0 cursor-pointer appearance-none rounded-sm border border-graphite-400 ' +
          'bg-surface bg-contain transition-colors checked:border-pen-600 checked:bg-pen-600 hover:border-pen-600'
        }
        style={checked ? { backgroundImage: CHECK_MARK } : undefined}
      />
      <span className="min-w-0 text-sm break-words text-ink">{label}</span>
    </label>
  );
}

/**
 * A few choices side by side, one of them taken. Real radio buttons underneath,
 * so one tab stop, the arrow keys and right-to-left come from the browser.
 */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  focusOnOpen = false,
  describedBy,
}: {
  /** What is being chosen, for a screen reader. */
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  /** The dialog puts the focus here when it opens. */
  focusOnOpen?: boolean;
  describedBy?: string;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-describedby={describedBy}
      className="inline-flex divide-x divide-rule-strong overflow-hidden rounded-md border border-rule-strong bg-surface max-sm:flex rtl:divide-x-reverse"
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={
            'relative inline-flex h-[34px] min-w-20 cursor-pointer items-center justify-center px-3.5 text-sm whitespace-nowrap ' +
            'text-graphite-600 transition-colors select-none hover:bg-graphite-50 hover:text-ink max-sm:flex-1 pointer-coarse:h-[42px] ' +
            'has-checked:bg-graphite-100 has-checked:font-medium has-checked:text-ink ' +
            'has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-pen-500'
          }
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
            data-autofocus={focusOnOpen && option.value === value ? '' : undefined}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

/**
 * One question of the dialog: what it is about at the side, the answer beside
 * it, a rule between questions. On a phone the name stands above the answer.
 */
export function Group({
  title,
  hint,
  actions,
  besideControl = false,
  children,
}: {
  title: string;
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  /** The answer starts with a button or a field: the name lines up with the words in it. */
  besideControl?: boolean;
  children: React.ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="grid gap-x-8 gap-y-2.5 border-t border-rule py-5 first:border-t-0 first:pt-0 sm:grid-cols-[9rem_minmax(0,1fr)]"
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-x-4 sm:block ${besideControl ? 'sm:pt-2' : ''}`}
      >
        <div>
          <h3 id={titleId} className="text-sm font-medium text-graphite-800">
            {title}
          </h3>
          {hint ? <p className="text-xs text-graphite-500">{hint}</p> : null}
        </div>
        {actions}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/* ── The dialog ──────────────────────────────────────────────────────────── */

const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function tabbable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (element) => element.tabIndex >= 0 && !element.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
}

/** The last one on <body> is the one on top: a dialog under it leaves the keys alone. */
function isTopDialog(panel: HTMLElement): boolean {
  const open = document.querySelectorAll('[aria-modal="true"]');
  return open[open.length - 1] === panel;
}

/**
 * Escape closes the dialog, Tab stays inside it. Heard on the way DOWN, so that
 * Escape does not also close a drawer the dialog was opened from. While a
 * calendar is open (flatpickr draws it on <body>) the keys are the calendar's.
 */
function useDialogKeys(panelRef: React.RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel || event.defaultPrevented || event.isComposing || !isTopDialog(panel)) return;
      if (document.querySelector('.flatpickr-calendar.open')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = tabbable(panel);
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !panel.contains(active) || active === panel;
      const next = event.shiftKey
        ? outside || active === first
          ? last
          : null
        : !panel.contains(active) || active === last
          ? first
          : null;
      if (!next) return;
      event.preventDefault();
      next.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [panelRef]);
}

/** Focus moves in when the dialog opens, and back to what opened it when it closes. */
function useDialogFocus(panelRef: React.RefObject<HTMLElement | null>) {
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      (panel.querySelector<HTMLElement>('[data-autofocus]') ?? tabbable(panel)[0] ?? panel).focus();
    }
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [panelRef, opener]);
}

export function DialogFrame({
  title,
  onClose,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogKeys(panel, onClose);
  useDialogFocus(panel);

  // Hung from the top, not centred: choosing PDF or showing the preview makes the
  // dialog taller, and what is under the pointer must not move when it does. It
  // stops short of the bottom, where the messages about the export stand.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center sm:px-4 sm:pt-[7vh]">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 bg-graphite-950/45"
      />
      <div
        ref={panel}
        // As the app's own Dialog: a <dialog> brings its own focus and layer rules.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="animate-rise relative flex h-full w-full flex-col overflow-hidden bg-surface text-ink shadow-xl outline-none sm:h-auto sm:max-h-[82vh] sm:max-w-3xl sm:rounded-xl"
      >
        <header className="flex shrink-0 items-start justify-between gap-4 px-4 pt-4 pb-4 sm:px-6 sm:pt-5">
          <h2 id={titleId} className="min-w-0 text-md font-semibold break-words text-ink">
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            title="Close"
            onClick={onClose}
            className="-my-1 -me-1.5 grid size-8 shrink-0 place-items-center rounded-md text-graphite-600 transition-colors hover:bg-graphite-100 hover:text-ink pointer-coarse:-my-2 pointer-coarse:size-10"
          >
            <Glyph icon={X} />
          </button>
        </header>

        {/* Each part brings the space under it. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-1 text-base sm:px-6">{children}</div>

        <footer className="flex shrink-0 justify-end gap-2 border-t border-rule px-4 py-3.5 sm:px-6">
          {footer}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
