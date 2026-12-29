import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFormat } from '@/utils/format';
import { CONTROL, CONTROL_HEIGHT } from './Input';

/**
 * A time of day, on the clinic's own clock (24-hour or am/pm), beside {@link DateField}.
 *
 * Replaces `<input type="time">`, which follows the browser's language. Type it any way people
 * write a time (930, 9.30, 2pm) or pick a quarter of an hour. The value in and out is always
 * `HH:mm`, or `''`.
 */
export interface TimeFieldProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  id?: string;
  name?: string;
  disabled?: boolean;
  /** Minutes between the times offered. */
  step?: number;
  className?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-label'?: string;
  'aria-required'?: boolean;
}

const two = (part: number) => String(part).padStart(2, '0');

/** `HH:mm` as the clinic writes it. */
export function writeTime(value: string, clock: '12h' | '24h'): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return '';
  const hour = Number(match[1]);
  if (clock === '24h') return `${two(hour)}:${match[2]}`;
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'am' : 'pm'}`;
}

/** What somebody typed, as `HH:mm`; null when it is not a time. */
export function readTime(typed: string): string | null {
  const text = typed.trim().toLowerCase().replace(/\s+/g, '');
  const match = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm|a|p)?$/.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const half = match[3]?.[0];
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === 'p' ? 12 : 0);
  }
  return hour < 24 && minute < 60 ? `${two(hour)}:${two(minute)}` : null;
}

const LIST_HEIGHT = 224;

export const TimeField = React.forwardRef<HTMLInputElement, TimeFieldProps>(function TimeField(
  { value, onChange, onBlur, id, name, disabled, step = 15, className = '', ...aria },
  forwardedRef,
) {
  const clock = useFormat().settings.timeFormat;
  const listId = useId();
  const [text, setText] = useState(() => writeTime(value, clock));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);

  const [shownFor, setShownFor] = useState({ value, clock });
  if (shownFor.value !== value || shownFor.clock !== clock) {
    setShownFor({ value, clock });
    setText(writeTime(value, clock));
  }

  const times = Array.from({ length: Math.floor(1440 / step) }, (_, index) => {
    const minutes = index * step;
    return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
  });

  const show = () => {
    if (open || disabled) return;
    const from = readTime(text) ?? '09:00';
    setActive(times.findLastIndex((time) => time <= from));
    setOpen(true);
  };

  // Fixed and portalled, as the calendar is: a dialog's scroll box would cut it off.
  useLayoutEffect(() => {
    if (!open) return;
    const put = (event?: Event) => {
      // Its own scrolling moves nothing, and placing it again would take it back to the chosen time.
      if (event?.target === list.current && list.current) return;
      const box = input.current?.getBoundingClientRect();
      if (!box) return;
      const upward = box.bottom + LIST_HEIGHT + 8 > window.innerHeight && box.top > LIST_HEIGHT + 8;
      setPlace({
        top: upward ? box.top - LIST_HEIGHT - 4 : box.bottom + 4,
        left: box.left,
        width: Math.max(box.width, 112),
      });
    };
    put();
    window.addEventListener('resize', put);
    window.addEventListener('scroll', put, true);
    return () => {
      window.removeEventListener('resize', put);
      window.removeEventListener('scroll', put, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !place) return;
    const option = list.current?.children[active];
    if (option instanceof HTMLElement && list.current) {
      list.current.scrollTop = option.offsetTop - LIST_HEIGHT / 2 + option.offsetHeight;
    }
  }, [open, place, active]);

  const choose = (time: string) => {
    onChange(time);
    setText(writeTime(time, clock));
    setOpen(false);
  };

  /** What was typed: a time, an empty field, or the last good time put back. */
  const commit = () => {
    const read = readTime(text);
    if (text.trim() === '') {
      if (value !== '') onChange('');
    } else if (read) {
      if (read !== value) onChange(read);
      setText(writeTime(read, clock));
    } else setText(writeTime(value, clock));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return show();
      const next = active + (event.key === 'ArrowDown' ? 1 : -1);
      if (next >= 0 && next < times.length) {
        setActive(next);
        setText(writeTime(times[next]!, clock));
      }
    } else if (event.key === 'Enter') {
      if (open) event.preventDefault();
      commit();
      setOpen(false);
    } else if (event.key === 'Escape' && open) {
      // Closes the list, not the dialog around it.
      event.preventDefault();
      event.stopPropagation();
      setText(writeTime(value, clock));
      setOpen(false);
    }
  };

  return (
    <div className={className}>
      <input
        {...aria}
        ref={(node) => {
          input.current = node;
          if (typeof forwardedRef === 'function') forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        }}
        id={id}
        name={name}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        disabled={disabled}
        value={text}
        placeholder={clock === '24h' ? '09:00' : '9:00 am'}
        onClick={show}
        onChange={(event) => {
          const typed = event.target.value;
          setText(typed);
          setOpen(false);
          // Written out in full it is handed over at once, as DateField does.
          const read = readTime(typed);
          if (read && read !== value && writeTime(read, clock) === typed) onChange(read);
        }}
        onBlur={() => {
          commit();
          setOpen(false);
          onBlur?.();
        }}
        onKeyDown={onKeyDown}
        className={`${CONTROL} ${CONTROL_HEIGHT} tabular-nums`}
      />
      {open && place
        ? createPortal(
            <div
              ref={list}
              id={listId}
              // A native list cannot be placed, or written on the clinic's clock.
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              role="listbox"
              tabIndex={-1}
              // Pressing a time or the scroll bar leaves the cursor in the field, or the list would close.
              onMouseDown={(event) => event.preventDefault()}
              style={{ top: place.top, left: place.left, width: place.width, height: LIST_HEIGHT }}
              className="animate-fade-in fixed z-[55] overflow-y-auto rounded-md border border-rule bg-surface py-1 shadow-lg"
            >
              {times.map((time, index) => (
                // The keyboard drives these from the field (aria-activedescendant).
                // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                  key={time}
                  id={`${listId}-${index}`}
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                  role="option"
                  tabIndex={-1}
                  aria-selected={time === value}
                  onClick={() => choose(time)}
                  className={`cursor-pointer px-3 py-1.5 text-sm tabular-nums ${
                    index === active ? 'bg-graphite-100' : 'hover:bg-graphite-50'
                  } ${time === value ? 'font-medium text-ink' : 'text-graphite-800'}`}
                >
                  {writeTime(time, clock)}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
});
