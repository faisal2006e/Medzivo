import type { FieldControlProps } from '@/components/ui/Field';

/** A colour: the swatch opens the browser's own picker, and its code stands beside it. */
export function ColourInput({
  value,
  onChange,
  id,
  ...said
}: FieldControlProps & { value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex items-center gap-2.5">
      <input
        type="color"
        id={id}
        aria-describedby={said['aria-describedby']}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-rule-strong bg-surface p-1 disabled:cursor-not-allowed pointer-coarse:h-11"
      />
      <span className="text-sm text-graphite-600">{value}</span>
    </div>
  );
}
