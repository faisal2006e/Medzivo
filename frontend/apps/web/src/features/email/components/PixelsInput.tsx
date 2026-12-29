import { useState } from 'react';
import type { FieldControlProps } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';

/**
 * A length in pixels: a short box, with its unit in it. It can be emptied and typed again; only a
 * length from `min` to `max` is taken, and leaving the box puts it back within them.
 */
export function PixelsInput({
  value,
  min,
  max,
  onChange,
  ...field
}: FieldControlProps & {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  // What is being typed, until the box is left: "6" on the way to "640" is no width yet.
  const [typing, setTyping] = useState<string | null>(null);

  const type = (text: string) => {
    setTyping(text);
    const length = Math.round(Number(text));
    if (text !== '' && length >= min && length <= max) onChange(length);
  };

  const leave = () => {
    if (typing !== null && typing !== '') {
      const length = Math.min(max, Math.max(min, Math.round(Number(typing))));
      if (length !== value) onChange(length);
    }
    setTyping(null);
  };

  return (
    <div className="max-w-28">
      <Input
        {...field}
        type="number"
        suffix="px"
        min={min}
        max={max}
        value={typing ?? String(value)}
        onChange={type}
        onBlur={leave}
      />
    </div>
  );
}
