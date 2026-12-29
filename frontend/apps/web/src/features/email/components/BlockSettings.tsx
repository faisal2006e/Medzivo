import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field } from '@/components/ui/Field';
import { Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import type { Align, EmailBlock, MergeField } from '../types';
import { ColourInput } from './ColourInput';
import { PixelsInput } from './PixelsInput';

/**
 * What one block says and how it looks (docs/33 §4).
 *
 * The blocks that carry the message itself, the rows and the totals, have nothing to set: what
 * they hold comes from the report, not from here, which is the point of them.
 */
export function BlockSettings({
  block,
  fields,
  accent,
  urlError,
  onChange,
}: {
  block: EmailBlock;
  /** What the server says about the address of this button or picture. */
  urlError?: string | undefined;
  fields: MergeField[];
  /** The design's button colour, which a button has until it is given its own. */
  accent: string;
  onChange: (block: EmailBlock) => void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<EmailBlock>) => onChange({ ...block, ...patch });
  const urlErrors = urlError ? [urlError] : undefined;

  const words = useRef<(HTMLInputElement & HTMLTextAreaElement) | null>(null);
  const visited = useRef(false);
  /** A field goes where the cursor was left, and the typing goes on behind it. */
  const insert = (name: string) => {
    const text = block.text ?? '';
    const box = visited.current ? words.current : null;
    const from = box?.selectionStart ?? text.length;
    const to = box?.selectionEnd ?? from;
    const token = `{{${name}}}`;
    set({ text: text.slice(0, from) + token + text.slice(to) });
    requestAnimationFrame(() => {
      words.current?.focus();
      words.current?.setSelectionRange(from + token.length, from + token.length);
    });
  };

  if (block.kind === 'lines' || block.kind === 'figures' || block.kind === 'divider') {
    return (
      <p className="text-sm text-graphite-600">{t(`email.designer.automatic.${block.kind}`)}</p>
    );
  }

  if (block.kind === 'spacer') {
    return (
      <Field label={t('email.designer.height')}>
        <PixelsInput value={block.size ?? 16} min={4} max={80} onChange={(size) => set({ size })} />
      </Field>
    );
  }

  const alignment = (
    <Field label={t('email.designer.align')}>
      <Select
        searchable={false}
        value={block.align ?? 'left'}
        onChange={(value) => set({ align: value as Align })}
        options={[
          { value: 'left', label: t('email.designer.alignments.left') },
          { value: 'center', label: t('email.designer.alignments.center') },
          { value: 'right', label: t('email.designer.alignments.right') },
        ]}
      />
    </Field>
  );

  return (
    <div className="space-y-4">
      {block.kind === 'image' ? (
        <>
          <Field label={t('email.designer.picture')} required errors={urlErrors}>
            <Input
              value={block.url ?? ''}
              onChange={(value) => set({ url: value })}
              spellCheck={false}
            />
          </Field>
          <Field label={t('email.designer.alt')} hint={t('email.designer.altHint')}>
            <Input value={block.alt ?? ''} onChange={(value) => set({ alt: value })} />
          </Field>
        </>
      ) : (
        <div className="space-y-2">
          <Field label={t(`email.designer.words.${block.kind}`)}>
            {block.kind === 'text' ? (
              <Textarea
                ref={words}
                onFocus={() => (visited.current = true)}
                rows={3}
                value={block.text ?? ''}
                onChange={(value) => set({ text: value })}
              />
            ) : (
              <Input
                ref={words}
                onFocus={() => (visited.current = true)}
                value={block.text ?? ''}
                onChange={(value) => set({ text: value })}
              />
            )}
          </Field>
          {fields.length > 0 ? (
            <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
              <span className="text-graphite-500">{t('email.designer.fields')}</span>
              {fields.map((field) => (
                <button
                  key={field.name}
                  type="button"
                  title={field.example}
                  className="min-h-7 text-pen-700 underline-offset-2 hover:text-pen-900 hover:underline disabled:text-graphite-500 disabled:no-underline pointer-coarse:min-h-10"
                  onClick={() => insert(field.name)}
                >
                  {field.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {block.kind === 'button' ? (
        <Field label={t('email.designer.goesTo')} required errors={urlErrors}>
          <Input
            value={block.url ?? ''}
            onChange={(value) => set({ url: value })}
            spellCheck={false}
          />
        </Field>
      ) : null}

      <div className="grid grid-cols-2 gap-x-5 gap-y-4">
        {block.kind === 'heading' ? (
          <Field label={t('email.designer.size')}>
            <Select
              searchable={false}
              value={String(block.size ?? 2)}
              onChange={(value) => set({ size: Number(value) })}
              options={[
                { value: '1', label: t('email.designer.sizes.large') },
                { value: '2', label: t('email.designer.sizes.medium') },
                { value: '3', label: t('email.designer.sizes.small') },
              ]}
            />
          </Field>
        ) : null}
        {alignment}
        {block.kind === 'button' ? (
          <Field label={t('email.designer.colour')}>
            <ColourInput
              value={block.colour ?? accent}
              onChange={(value) => set({ colour: value })}
            />
          </Field>
        ) : null}
      </div>

      {block.kind === 'text' ? (
        <Checkbox
          label={t('email.designer.quiet')}
          hint={t('email.designer.quietHint')}
          checked={block.quiet === true}
          onChange={(quiet) => set({ quiet })}
        />
      ) : null}
    </div>
  );
}
