import React, { useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';

/**
 * Buttons.
 *
 * The handful of shapes the product repeats, each with the states it needs:
 * hover, pressed, disabled, busy. One primary to a screen: the thing most people
 * came to do. An icon only where it is quicker to find than the word (print,
 * download, add), never on every button of a row.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_BASE =
  'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md ' +
  'font-medium transition-colors duration-100 ' +
  'disabled:pointer-events-none disabled:opacity-50 select-none';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  /* The one affirmative action on a screen. If two things look like this, one of them is wrong. */
  primary:
    'bg-pen-600 text-white hover:bg-pen-700 active:bg-pen-800',
  /* Everything else that is still an action. */
  secondary:
    'bg-surface text-graphite-800 ring-1 ring-inset ring-rule-strong ' +
    'hover:bg-graphite-50 hover:text-ink active:bg-graphite-100',
  ghost: 'text-graphite-600 hover:bg-graphite-100 hover:text-ink active:bg-graphite-200',
  danger:
    'bg-strike-600 text-white hover:bg-strike-700 active:bg-strike-800',
  /* Reads as a link, behaves as a button. For a tertiary action inside a row. */
  quiet: 'text-pen-700 hover:text-pen-900 hover:underline underline-offset-2 decoration-pen-300',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-sm pointer-coarse:h-10',
  md: 'h-9 px-4 text-sm pointer-coarse:h-11',
  lg: 'h-11 px-5 text-base',
};

/**
 * The button's appearance without the button — for a `<Link>` that must look
 * like one, or a `<button type="submit" form="…">`. Same strings, so the two
 * stay pixel-identical.
 */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md'): string {
  return `${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]}`;
}

/** The form control's appearance, for the odd bare `<input>` that is not a form component. */
export function controlClass(extra = ''): string {
  return (
    'rounded-md border border-field bg-surface px-3 h-9 text-base text-ink outline-none ' +
    'transition-[border-color,box-shadow] duration-100 pointer-coarse:h-11 pointer-coarse:text-md ' +
    'placeholder:text-graphite-500 hover:border-graphite-400 ' +
    'focus:border-pen-600 focus:ring-2 focus:ring-pen-200 ' +
    `disabled:border-rule disabled:bg-inset disabled:text-graphite-600 ${extra}`
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /** Icon after the label — for "next", "open", anything that moves forward. */
  iconEnd?: IconName;
  /**
   * Shows a spinner and blocks input without collapsing the button's width.
   * Swapping the label for "Saving…" reflows the toolbar under the cursor, so
   * the second click of an impatient double-click lands on whatever moved there.
   */
  busy?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    icon,
    iconEnd,
    busy = false,
    className = '',
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  const iconSize = 16;
  const own = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => own.current as HTMLButtonElement, []);
  // A button that is busy is disabled, and a disabled one lets go of the keyboard. When it has
  // finished it takes it back, unless whoever pressed it has gone somewhere else meanwhile.
  const held = useRef(false);
  useLayoutEffect(() => {
    const button = own.current;
    if (!button) return;
    if (busy) held.current = document.activeElement === button;
    else if (held.current) {
      held.current = false;
      if (document.activeElement === document.body) button.focus({ preventScroll: true });
    }
  }, [busy]);
  return (
    <button
      {...rest}
      ref={own}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
    >
      {busy ? <Spinner className="absolute" /> : null}
      <span className={`inline-flex items-center gap-2 ${busy ? 'invisible' : ''}`}>
        {icon ? <Icon name={icon} size={iconSize} /> : null}
        {children}
        {iconEnd ? <Icon name={iconEnd} size={iconSize} /> : null}
      </span>
    </button>
  );
});

export type IconButtonProps = Omit<ButtonProps, 'icon' | 'iconEnd' | 'children' | 'busy'> & {
  icon: IconName;
  /** Required: the button has no text, so this IS its accessible name. */
  label: string;
};

/** A square button whose only content is an icon. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size = 'md', variant = 'ghost', className = '', type = 'button', ...rest },
  ref,
) {
  const box =
    size === 'sm'
      ? 'size-8 pointer-coarse:size-10'
      : size === 'lg'
        ? 'size-11'
        : 'size-9 pointer-coarse:size-11';
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      title={rest.title ?? label}
      aria-label={label}
      className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${box} shrink-0 p-0 ${className}`}
    >
      <Icon name={icon} size={size === 'lg' ? 20 : 16} />
    </button>
  );
});
