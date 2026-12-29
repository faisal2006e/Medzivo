import React, { useRef } from 'react';
import { isRtl } from '@/i18n';
import { Icon, type IconName } from './Icon';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

export interface SegmentedProps<T extends string> {
  /** Accessible name of the group ("View"). */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  /** Shown but not changeable — a setting the user may read but not edit. */
  disabled?: boolean;
  id?: string;
  'aria-describedby'?: string;
}

/**
 * A handful of mutually exclusive choices shown side by side — a view switch.
 * A radio group underneath: one tab stop, arrows move the choice (mirrored in
 * RTL), and the chosen one is announced as checked. Where it is wider than its
 * place it scrolls, so that no choice is out of reach.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  size = 'sm',
  disabled = false,
  id,
  'aria-describedby': describedBy,
}: SegmentedProps<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement>());

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (disabled) return;
    const index = options.findIndex((option) => option.value === value);
    const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight';
    const back = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    let next: SegmentedOption<T> | undefined;
    if (event.key === forward || event.key === 'ArrowDown')
      next = options[(index + 1) % options.length];
    else if (event.key === back || event.key === 'ArrowUp')
      next = options[(index - 1 + options.length) % options.length];
    if (!next) return;
    event.preventDefault();
    onChange(next.value);
    refs.current.get(next.value)?.focus();
  };

  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={label}
      aria-describedby={describedBy}
      aria-disabled={disabled || undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="inline-flex max-w-full divide-x divide-rule-strong overflow-x-auto rounded-md [scrollbar-width:none] border border-rule-strong bg-surface rtl:divide-x-reverse"
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) refs.current.set(option.value, node);
              else refs.current.delete(option.value);
            }}
            type="button"
            // A radio group of buttons: a native radio cannot look like a segment.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-offset-[-2px] ${
              size === 'sm'
                ? 'h-[30px] px-3 text-sm pointer-coarse:h-[38px]'
                : 'h-[34px] px-3.5 text-sm pointer-coarse:h-[42px]'
            } ${
              checked
                ? 'bg-graphite-100 font-medium text-ink'
                : 'text-graphite-600 enabled:hover:bg-graphite-50 enabled:hover:text-ink'
            } disabled:cursor-default`}
          >
            {option.icon ? <Icon name={option.icon} size={16} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
