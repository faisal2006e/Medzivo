import { useState } from 'react';
import { toBig } from '@/utils/money';

/**
 * What a number field shows versus what it holds.
 *
 * It HOLDS a canonical decimal string ("1250.5") — never a JS number — and
 * SHOWS it the way the business writes numbers ("1,250.50"). While focused,
 * the text is exactly what was typed; on blur (or Enter) it is parsed, handed
 * out canonical, and shown formatted again. Shared by the money and quantity
 * inputs, so both behave the same under the hands of the same people.
 */
export interface DecimalTextOptions {
  /** The canonical value, or '' for empty. */
  value: string;
  onChange: (value: string) => void;
  /** Canonical → what the field shows while nobody is typing in it. */
  display: (canonical: string) => string;
  /** Typed text → canonical, or null when it is not a number. */
  parse: (text: string) => string | null;
  /**
   * Changes whenever `display` would draw the same value differently (the
   * business changed its separators), so the shown text follows.
   */
  displayKey: string;
}

export interface DecimalText {
  text: string;
  setText: (text: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  /** Parse what was typed and hand it out now (Enter). */
  commit: () => void;
}

export function useDecimalText({
  value,
  onChange,
  display,
  parse,
  displayKey,
}: DecimalTextOptions): DecimalText {
  const [text, setText] = useState(() => display(value));
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState({ value, displayKey });

  // A value set from outside — a form reset, a scan incrementing the line —
  // is shown at once, unless someone is typing in the field right now.
  if (!focused && (shown.value !== value || shown.displayKey !== displayKey)) {
    setShown({ value, displayKey });
    setText(display(value));
  }

  const commit = () => {
    const parsed = parse(text);
    if (parsed === null) {
      // Blank clears; anything unparseable goes back to the last good value.
      if (text.trim() === '') {
        if (value !== '') onChange('');
        setText('');
      } else setText(display(value));
      return;
    }
    // "180.00" and "180.0000" are the same amount: no change, no dirty form.
    const current = toBig(value);
    const next = toBig(parsed);
    if (!current || !next || !current.eq(next)) onChange(parsed);
    setText(display(parsed));
  };

  return {
    text,
    setText,
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      commit();
    },
    commit,
  };
}
