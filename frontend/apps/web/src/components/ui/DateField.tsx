import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { isRtl } from '@/i18n';
import { useFormat, type Formatter } from '@/utils/format';
import { Icon } from './Icon';

/**
 * A date, in the business's own format (ported from NSS).
 *
 * Replaces `<input type="date">`, which draws whatever the BROWSER's locale
 * says. This shows the business's pattern, starts the week on its day, tints
 * its weekend, and still accepts typing — someone entering forty hire dates
 * types them; a calendar is for when they don't know what day the 3rd was.
 *
 * The value in and out is always ISO `yyyy-MM-dd` (or `''`), so no form, API
 * call or validation rule changes when the business changes its format.
 */

type Size = 'md' | 'sm';

export interface DateFieldProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  id?: string;
  name?: string;
  /** Earliest and latest choosable dates, ISO. */
  min?: string;
  max?: string;
  disabled?: boolean;
  placeholder?: string;
  size?: Size;
  /** On the wrapper. */
  className?: string;
  /** Replaces the form-control look on the input itself — for hosts with their own (the grid). */
  inputClassName?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-label'?: string;
  'aria-required'?: boolean;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}

const CONTROL =
  'w-full rounded-md border bg-surface text-ink outline-none transition-[border-color,box-shadow] duration-100 ' +
  'placeholder:text-graphite-500 border-field hover:border-graphite-500 ' +
  'focus:border-pen-600 focus:ring-2 focus:ring-pen-200 pointer-coarse:text-md ' +
  'disabled:border-rule disabled:bg-inset disabled:text-graphite-600 ' +
  'aria-[invalid=true]:border-strike-500 aria-[invalid=true]:focus:ring-strike-200';

const SIZES: Record<Size, string> = {
  md: 'h-9 ps-3 pe-9 text-base pointer-coarse:h-11 pointer-coarse:pe-11',
  sm: 'h-7 ps-2 pe-7 text-sm pointer-coarse:pe-10',
};

/**
 * A popup placed against the viewport; `right`/`bottom` reset so the `<dialog>`
 * UA insets never fight `left`. Off-screen until placed — never `visibility:
 * hidden`, which under reduced motion is a (0.01ms) transition that is still
 * hidden when the focus moves in, so the focus would be lost.
 */
function popupStyle(
  position: { top: number; left: number; upward: boolean } | null,
): React.CSSProperties {
  return {
    position: 'fixed',
    top: position?.top ?? -9999,
    left: position?.left ?? -9999,
    right: 'auto',
    bottom: 'auto',
    transform: position?.upward ? 'translateY(-100%)' : undefined,
  };
}

/* ── Calendar arithmetic, on ISO strings through UTC (no DST, no local zone) ── */

function parts(value: string): [number, number, number] {
  const [year, month, day] = value.split('-').map(Number);
  return [year!, month!, day!];
}

function iso(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

function addDays(value: string, days: number): string {
  const [y, m, d] = parts(value);
  return iso(y, m, d + days);
}

function addMonths(value: string, months: number): string {
  const [y, m, d] = parts(value);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return iso(target.getUTCFullYear(), target.getUTCMonth() + 1, Math.min(d, last));
}

function weekday(value: string): number {
  const [y, m, d] = parts(value);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function clampTo(value: string, min?: string, max?: string): string {
  if (min && value < min) return min;
  if (max && value > max) return max;
  return value;
}

function assignRef<T>(ref: React.ForwardedRef<T>, node: T | null) {
  if (typeof ref === 'function') ref(node);
  else if (ref) ref.current = node;
}

/* ── The field ───────────────────────────────────────────────────────────── */

export const DateField = React.forwardRef<HTMLInputElement, DateFieldProps>(function DateField(
  {
    value,
    onChange,
    onBlur,
    id,
    name,
    min,
    max,
    disabled,
    placeholder,
    size = 'md',
    className = '',
    inputClassName,
    onKeyDown,
    ...aria
  },
  forwardedRef,
) {
  const format = useFormat();
  const { t } = useTranslation();
  const [text, setText] = useState(() => (value ? format.date(value) : ''));
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // The shown text follows the value — and the business's format, if it changes.
  const [shownFor, setShownFor] = useState({ value, format });
  if (shownFor.value !== value || shownFor.format !== format) {
    setShownFor({ value, format });
    setText(value ? format.date(value) : '');
  }

  /** What was typed, committed: a real date, an empty field, or put back. */
  const commit = () => {
    if (text.trim() === '') {
      if (value !== '') onChange('');
      return;
    }
    const parsed = format.parseDate(text);
    if (parsed && (!min || parsed >= min) && (!max || parsed <= max)) {
      if (parsed !== value) onChange(parsed);
      setText(format.date(parsed));
    } else {
      // Not a date this field can hold: show the last good one rather than keep
      // text the form will silently not submit.
      setText(value ? format.date(value) : '');
    }
  };

  /**
   * A date written out in full is handed over at once: the form knows that something changed, and Save is
   * on. Only when it reads exactly as this field writes it, so that nothing is rewritten under the cursor
   * and "14/03/20" is not taken for a year.
   */
  const type = (typed: string) => {
    setText(typed);
    const parsed = format.parseDate(typed);
    if (!parsed || parsed === value || format.date(parsed) !== typed) return;
    if ((!min || parsed >= min) && (!max || parsed <= max)) onChange(parsed);
  };

  const choose = (next: string) => {
    onChange(next);
    setText(format.date(next));
    setOpen(false);
    inputRef.current?.focus();
  };

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <input
        {...aria}
        ref={(node) => {
          inputRef.current = node;
          assignRef(forwardedRef, node);
        }}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        value={text}
        placeholder={placeholder ?? format.datePattern}
        onChange={(event) => type(event.target.value)}
        onBlur={() => {
          commit();
          onBlur?.();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit();
          } else if (event.key === 'ArrowDown' && (event.altKey || !open)) {
            event.preventDefault();
            setOpen(true);
          }
          onKeyDown?.(event);
        }}
        className={
          inputClassName
            ? `${inputClassName} pe-6 pointer-coarse:pe-10`
            : `${CONTROL} ${SIZES[size]} tabular-nums`
        }
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-label={t('dateField.open')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((current) => !current)}
        className={`absolute inset-y-0 end-0 grid place-items-center text-graphite-500 hover:text-ink disabled:opacity-40 ${
          size === 'sm' ? 'w-7 pointer-coarse:w-10' : 'w-9 pointer-coarse:w-11'
        }`}
      >
        <Icon name="calendar" size={size === 'sm' ? 13 : 15} />
      </button>

      {open ? (
        <CalendarPopover
          anchor={wrapRef}
          value={value}
          min={min}
          max={max}
          format={format}
          onChoose={choose}
          onClear={() => {
            onChange('');
            setText('');
            setOpen(false);
            inputRef.current?.focus();
          }}
          onClose={(refocus) => {
            setOpen(false);
            if (refocus) inputRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
});

/** A month, `yyyy-MM` — for the report that asks "which month?". */
export const MonthField = React.forwardRef<
  HTMLButtonElement,
  Omit<DateFieldProps, 'min' | 'max' | 'placeholder' | 'size' | 'onKeyDown' | 'inputClassName'>
>(function MonthField(
  { value, onChange, onBlur, id, name, disabled, className = '', ...aria },
  forwardedRef,
) {
  const format = useFormat();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDialogElement>(null);
  const [year, setYear] = useState(() => Number((value || format.today()).slice(0, 4)));
  const [position, setPosition] = useState<{ top: number; left: number; upward: boolean } | null>(
    null,
  );
  const rtl = isRtl();

  // A new value from outside shows its own year.
  const [yearFor, setYearFor] = useState(value);
  if (yearFor !== value) {
    setYearFor(value);
    if (value) setYear(Number(value.slice(0, 4)));
  }

  useEffect(() => {
    if (!open) return;
    // The popup is portalled out of the wrapper, so a press inside it is not "outside".
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!wrapRef.current?.contains(target) && !popupRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Fixed to the button and portalled onto <body>: inside a dialog, an absolutely
  // placed panel would be clipped by the dialog's scroll box.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 256;
      const height = 190;
      const upward = rect.bottom + height + 8 > window.innerHeight && rect.top > height + 8;
      const left = rtl
        ? Math.max(8, rect.right - width)
        : Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      setPosition({ top: upward ? rect.top - 4 : rect.bottom + 4, left, upward });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, rtl]);

  /** Escape closes the picker — and stops there, not at the dialog around the field. */
  const onEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    buttonRef.current?.focus();
  };

  const months = format.monthNames('short');

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        {...aria}
        ref={(node) => {
          buttonRef.current = node;
          assignRef(forwardedRef, node);
        }}
        id={id}
        name={name}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (open) onEscape(event);
        }}
        className={`${CONTROL} ${SIZES.md} text-start`}
      >
        {value ? (
          format.month(value)
        ) : (
          <span className="text-graphite-500">{t('dateField.chooseMonth')}</span>
        )}
        <Icon
          name="calendar"
          size={15}
          className="absolute end-3 top-1/2 -translate-y-1/2 text-graphite-400"
        />
      </button>

      {open
        ? createPortal(
            <dialog
              open
              ref={popupRef}
              aria-label={t('dateField.chooseMonth')}
              dir={rtl ? 'rtl' : 'ltr'}
              style={popupStyle(position)}
              className="animate-fade-in z-[55] m-0 w-64 pointer-coarse:w-72 rounded-lg border border-rule bg-surface p-3 text-ink shadow-lg"
            >
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={t('dateField.previousYear')}
                  onKeyDown={onEscape}
                  onClick={() => setYear((y) => y - 1)}
                  className="grid size-7 place-items-center rounded text-graphite-500 hover:bg-graphite-100 hover:text-ink pointer-coarse:size-10"
                >
                  <Icon name="chevronLeft" size={15} />
                </button>
                <span className="text-sm font-semibold text-ink tabular-nums">{year}</span>
                <button
                  type="button"
                  aria-label={t('dateField.nextYear')}
                  onKeyDown={onEscape}
                  onClick={() => setYear((y) => y + 1)}
                  className="grid size-7 place-items-center rounded text-graphite-500 hover:bg-graphite-100 hover:text-ink pointer-coarse:size-10"
                >
                  <Icon name="chevronRight" size={15} />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {months.map((monthName, index) => {
                  const key = `${year}-${String(index + 1).padStart(2, '0')}`;
                  const selected = key === value;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={selected}
                      onKeyDown={onEscape}
                      onClick={() => {
                        onChange(key);
                        setOpen(false);
                        buttonRef.current?.focus();
                      }}
                      className={`h-8 rounded-md text-sm pointer-coarse:h-10 ${
                        selected
                          ? 'bg-pen-600 font-medium text-white'
                          : 'text-graphite-700 hover:bg-pen-50 hover:text-pen-800'
                      }`}
                    >
                      {monthName}
                    </button>
                  );
                })}
              </div>
            </dialog>,
            document.body,
          )
        : null}
    </div>
  );
});

/* ── The calendar ────────────────────────────────────────────────────────── */

function CalendarPopover({
  anchor,
  value,
  min,
  max,
  format,
  onChoose,
  onClear,
  onClose,
}: {
  anchor: React.RefObject<HTMLDivElement | null>;
  value: string;
  min?: string | undefined;
  max?: string | undefined;
  format: Formatter;
  onChoose: (value: string) => void;
  onClear: () => void;
  onClose: (refocus: boolean) => void;
}) {
  const { t } = useTranslation();
  const today = format.today();
  const [focus, setFocus] = useState(() => clampTo(value || today, min, max));
  const [mode, setMode] = useState<'days' | 'years'>('days');
  const [position, setPosition] = useState<{ top: number; left: number; upward: boolean } | null>(
    null,
  );
  const panelRef = useRef<HTMLDialogElement>(null);
  const gridRef = useRef<HTMLTableElement>(null);
  const labelId = useId();
  const rtl = isRtl();

  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });

  // Placed against the viewport, beside the field; again whenever its own size
  // changes (days ↔ years), anything scrolls, or the window resizes.
  useLayoutEffect(() => {
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const height = panelRef.current?.offsetHeight || 330;
      const width = panelRef.current?.offsetWidth || 284;
      const upward = window.innerHeight - rect.bottom < height + 8 && rect.top > height + 8;
      const start = rtl ? rect.right - width : rect.left;
      setPosition({
        top: upward ? rect.top - 4 : rect.bottom + 4,
        left: Math.max(8, Math.min(start, window.innerWidth - width - 8)),
        upward,
      });
    };
    place();
    const frame = requestAnimationFrame(place);
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (panelRef.current) resize?.observe(panelRef.current);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor, rtl]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || anchor.current?.contains(target)) return;
      onCloseRef.current(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [anchor]);

  // Keyboard focus lives on the grid once the panel is placed.
  const placed = position !== null;
  useEffect(() => {
    if (placed && mode === 'days') gridRef.current?.focus();
  }, [placed, mode]);

  const [year, month] = parts(focus);
  const first = iso(year, month, 1);
  const lead = (weekday(first) - format.settings.weekStartsOn + 7) % 7;
  const gridStart = addDays(first, -lead);
  const days = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  const weeks = [0, 1, 2, 3, 4, 5].map((week) => days.slice(week * 7, week * 7 + 7));
  const shortNames = format.weekdayNames('short');
  const longNames = format.weekdayNames('long');
  const header = Array.from(
    { length: 7 },
    (_, index) => (format.settings.weekStartsOn + index) % 7,
  );

  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);
  const move = (next: string) => setFocus(clampTo(next, min, max));

  /** Escape closes the calendar — and stops there, not at the dialog around the field. */
  const onEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onClose(true);
  };

  const onGridKey = (event: React.KeyboardEvent) => {
    const forward = rtl ? -1 : 1;
    const offset = (weekday(focus) - format.settings.weekStartsOn + 7) % 7;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => move(addDays(focus, -forward)),
      ArrowRight: () => move(addDays(focus, forward)),
      ArrowUp: () => move(addDays(focus, -7)),
      ArrowDown: () => move(addDays(focus, 7)),
      PageUp: () => move(addMonths(focus, event.shiftKey ? -12 : -1)),
      PageDown: () => move(addMonths(focus, event.shiftKey ? 12 : 1)),
      Home: () => move(addDays(focus, -offset)),
      End: () => move(addDays(focus, 6 - offset)),
      Enter: () => {
        if (allowed(focus)) onChoose(focus);
      },
      ' ': () => {
        if (allowed(focus)) onChoose(focus);
      },
      Escape: () => onClose(true),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    // Escape closes the calendar, not the dialog the field sits in.
    event.stopPropagation();
    action();
  };

  const yearBase = year - (((year % 12) + 12) % 12);
  const dayId = (day: string) => `day-${labelId}-${day}`;

  return createPortal(
    <dialog
      open
      ref={panelRef}
      aria-labelledby={labelId}
      dir={rtl ? 'rtl' : 'ltr'}
      style={popupStyle(position)}
      className="z-[55] m-0 w-[284px] rounded-lg border border-rule bg-surface p-3 pointer-coarse:w-[19.5rem] pointer-coarse:p-2.5 text-ink shadow-lg"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={mode === 'days' ? t('dateField.previousMonth') : t('dateField.previousYears')}
          onKeyDown={onEscape}
          onClick={() =>
            mode === 'days' ? move(addMonths(focus, -1)) : move(addMonths(focus, -144))
          }
          className="grid size-7 place-items-center rounded text-graphite-500 hover:bg-graphite-100 hover:text-ink pointer-coarse:size-10"
        >
          <Icon name="chevronLeft" size={15} />
        </button>
        <button
          id={labelId}
          type="button"
          aria-live="polite"
          onKeyDown={onEscape}
          onClick={() => setMode(mode === 'days' ? 'years' : 'days')}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-sm font-semibold text-ink hover:bg-graphite-100 pointer-coarse:min-h-10"
        >
          {mode === 'days' ? format.month(focus.slice(0, 7)) : `${yearBase} – ${yearBase + 11}`}
          <Icon name="chevronDown" size={13} className={mode === 'years' ? 'rotate-180' : ''} />
        </button>
        <button
          type="button"
          aria-label={mode === 'days' ? t('dateField.nextMonth') : t('dateField.nextYears')}
          onKeyDown={onEscape}
          onClick={() =>
            mode === 'days' ? move(addMonths(focus, 1)) : move(addMonths(focus, 144))
          }
          className="grid size-7 place-items-center rounded text-graphite-500 hover:bg-graphite-100 hover:text-ink pointer-coarse:size-10"
        >
          <Icon name="chevronRight" size={15} />
        </button>
      </div>

      {mode === 'years' ? (
        <div className="grid grid-cols-4 gap-1">
          {Array.from({ length: 12 }, (_, index) => yearBase + index).map((candidate) => (
            <button
              key={candidate}
              type="button"
              aria-pressed={candidate === year}
              onKeyDown={onEscape}
              onClick={() => {
                move(iso(candidate, month, Math.min(parts(focus)[2], 28)));
                setMode('days');
              }}
              className={`h-9 rounded-md text-sm tabular-nums pointer-coarse:h-10 ${
                candidate === year
                  ? 'bg-pen-600 font-medium text-white'
                  : 'text-graphite-800 hover:bg-graphite-100'
              }`}
            >
              {candidate}
            </button>
          ))}
        </div>
      ) : (
        /*
         * A grid per the WAI-ARIA date picker: rows of weeks, column headers of
         * weekdays, one focus stop, arrows move the active day (announced
         * through aria-activedescendant), Enter picks it.
         */
        <table
          ref={gridRef}
          // The WAI-ARIA date picker grid IS a table with role="grid": rows of
          // weeks, weekday column headers, an active cell announced by id.
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role
          role="grid"
          aria-labelledby={labelId}
          tabIndex={0}
          aria-activedescendant={dayId(focus)}
          onKeyDown={onGridKey}
          className="w-full table-fixed border-separate border-spacing-0.5 outline-none"
        >
          <thead>
            <tr>
              {header.map((day) => (
                <th
                  key={day}
                  scope="col"
                  abbr={longNames[day]}
                  className={`py-1 text-center text-2xs font-semibold ${
                    format.isWeekend(day) ? 'text-graphite-500' : 'text-graphite-600'
                  }`}
                >
                  {shortNames[day]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => {
                  const inMonth = day.slice(0, 7) === focus.slice(0, 7);
                  const selected = day === value;
                  const isToday = day === today;
                  const off = format.isWeekend(weekday(day));
                  const enabled = allowed(day);
                  const focused = day === focus;
                  return (
                    <td
                      key={day}
                      id={dayId(day)}
                      aria-selected={selected}
                      aria-disabled={!enabled || undefined}
                      className="p-0"
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={format.longDate(day)}
                        disabled={!enabled}
                        onClick={() => onChoose(day)}
                        className={`relative h-8 w-full rounded-md text-sm tabular-nums transition-colors pointer-coarse:h-10 ${
                          selected
                            ? 'bg-pen-600 font-medium text-white'
                            : !enabled
                              ? 'cursor-not-allowed text-graphite-300 line-through'
                              : inMonth
                                ? `${off ? 'text-graphite-600' : 'text-ink'} hover:bg-graphite-100`
                                : 'text-graphite-400 hover:bg-graphite-100'
                        } ${focused && !selected ? 'ring-2 ring-pen-500 ring-inset' : ''} ${
                          isToday && !selected ? 'font-semibold text-pen-700' : ''
                        }`}
                      >
                        {Number(day.slice(8, 10))}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="mt-2 flex items-center justify-between border-t border-rule-subtle pt-2">
        <button
          type="button"
          onKeyDown={onEscape}
          onClick={() => {
            if (allowed(today)) onChoose(today);
          }}
          disabled={!allowed(today)}
          className="rounded px-2 py-1 text-sm font-medium text-pen-700 hover:bg-pen-50 disabled:text-graphite-400"
        >
          {t('dateField.today')}
        </button>
        {value ? (
          <button
            type="button"
            onKeyDown={onEscape}
            onClick={onClear}
            className="rounded px-2 py-1 text-sm font-medium text-graphite-600 hover:bg-graphite-100 hover:text-ink"
          >
            {t('dateField.clear')}
          </button>
        ) : null}
      </div>
    </dialog>,
    document.body,
  );
}

/**
 * The same field at the grid's header size, for the header search row's date
 * filters — handed to the grid through its adapters (`DateInput`).
 */
export function GridDateField({
  value,
  onChange,
  className,
  ariaLabel,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <DateField
      value={value}
      onChange={onChange}
      size="sm"
      className="w-full"
      {...(className ? { inputClassName: className } : {})}
      {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
      {...(onKeyDown ? { onKeyDown } : {})}
    />
  );
}
