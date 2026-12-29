import { useId, useMemo, type KeyboardEvent, type ReactNode } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, useFormState, useWatch, type Control, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import {
  createValidators,
  FormCheckbox,
  FormDate,
  FormInput,
  FormMultiSelect,
  FormSelect,
  FormTextarea,
  useServerErrors,
} from '@/components/form';
import { FormTime } from '@/components/form/FormFields';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { LoadOptions, ResolveOptions, SelectOption } from '@/types/lookup';

/**
 * A dialog that asks a handful of questions — a reading, an allergy, a consent, a catalogue entry.
 * The record has some twenty of these; each is a list of fields and what to do with the answers,
 * and this draws them, checks them and puts the server's own objections beside the right field.
 */
export interface FieldSpec {
  name: string;
  label: string;
  kind?:
    | 'text'
    | 'long'
    | 'select'
    | 'selects'
    | 'date'
    | 'time'
    | 'check'
    | 'whole'
    | 'decimal'
    | 'email'
    | 'tel';
  required?: boolean;
  max?: number;
  /** Written from the other answers where it depends on them. */
  hint?: ReactNode | ((values: Answers) => ReactNode);
  wide?: boolean;
  /** One of three short answers that belong on one line: a date, a time and a length. */
  third?: boolean;
  rows?: number;
  placeholder?: string;
  /** A closed set, or `source`: a server lookup. */
  options?: SelectOption[];
  source?: { loadOptions: LoadOptions; resolveOptions: ResolveOptions };
  clearable?: boolean;
  disabled?: boolean;
  /** What a reading may be: `[lowest, highest]`. */
  range?: readonly [number, number];
  /** What it is measured in, said inside the field. */
  unit?: string;
  /** Written after a slash beside the field of this name, as blood pressure is: 120 / 80. */
  beside?: string;
  /** What such a pair is called; the two fields keep their own names for a screen reader. */
  pair?: string;
  /** A date no later than this (`yyyy-MM-dd`). */
  latest?: string;
  /** Asked only while this is true of the other answers. */
  when?: (values: Answers) => boolean;
}

export type Answers = Record<string, string | boolean | string[]>;

export interface FieldsDialogProps<T extends Answers> {
  title: string;
  description?: ReactNode;
  fields: FieldSpec[];
  /** What each field starts with; every field needs one. */
  values: T;
  /** A record that exists already: the button says "Save changes". A new one's says the title again. */
  editing?: boolean;
  /** Where the title does not say what the button does. */
  submitLabel?: string;
  /** For a dialog that itself cancels something, where "Cancel" would mean two things. */
  dismissLabel?: string;
  /** Throws to stay open: the server's field messages land on the fields. */
  onSubmit: (values: T) => Promise<void>;
  /** The server's name for something → the field that asks for it, where the two differ. */
  fieldMap?: Record<string, string>;
  onClose: () => void;
  wide?: boolean;
  /** How many fields stand side by side in a wide one: three for short figures. */
  cols?: 2 | 3;
  /** Above the fields: a warning, the patient. */
  children?: ReactNode;
}

const asked = (field: FieldSpec, values: Answers) => !field.when || field.when(values);

export function FieldsDialog<T extends Answers>({
  title,
  description,
  fields,
  values,
  editing = false,
  submitLabel,
  dismissLabel,
  onSubmit,
  fieldMap = {},
  onClose,
  wide,
  cols = 2,
  children,
}: FieldsDialogProps<T>) {
  const { t } = useTranslation();
  const formId = useId();
  const report = useErrorReporter();

  const resolver = useMemo(() => {
    const v = createValidators(t);
    const schema = z.record(z.string(), z.unknown()).superRefine((raw, ctx) => {
      const answers = raw as Answers;
      for (const field of fields) {
        if (!asked(field, answers)) continue;
        const answer = answers[field.name];
        const problem = (message: string) =>
          ctx.addIssue({ code: 'custom', path: [field.name], message });
        if (field.kind === 'check') continue;
        if (field.kind === 'selects') {
          if (field.required && !(answer as string[]).length) problem(t('validation.selectRequired'));
          continue;
        }
        const text = String(answer ?? '').trim();
        if (!text) {
          if (field.required)
            problem(t(field.kind === 'select' ? 'validation.selectRequired' : 'validation.required'));
          continue;
        }
        if (field.max && text.length > field.max)
          problem(t('validation.maxLength', { count: field.max }));
        if (field.kind === 'email' && !v.optionalEmail().safeParse(text).success)
          problem(t('validation.email'));
        if (field.kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(text)) problem(t('validation.date'));
        if (field.kind === 'date' && field.latest && text > field.latest)
          problem(t('clinical.dateInFuture'));
        if (field.kind === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(text))
          problem(t('clinical.timeInvalid'));
        if (field.kind === 'whole' || field.kind === 'decimal') {
          const number = Number(text);
          if (!(field.kind === 'whole' ? /^\d+$/ : /^\d+(\.\d+)?$/).test(text))
            problem(t(field.kind === 'whole' ? 'validation.wholeNumber' : 'validation.number'));
          else if (field.range && (number < field.range[0] || number > field.range[1]))
            problem(t('clinical.between', { min: field.range[0], max: field.range[1] }));
        }
      }
    });
    return zodResolver(schema) as unknown as Resolver<Answers>;
  }, [fields, t]);

  const form = useForm<Answers>({ resolver, defaultValues: values });
  const applyServerErrors = useServerErrors(form, { fieldMap });
  const current = { ...values, ...(useWatch({ control: form.control }) as Answers) };
  const thirds = fields.some((field) => field.third);

  const submit = form.handleSubmit(async (answers) => {
    try {
      await onSubmit(answers as T);
    } catch (error) {
      report(error, applyServerErrors);
    }
  });

  return (
    <Dialog
      title={title}
      description={description}
      onClose={onClose}
      dismissOnBackdrop={false}
      wide={wide ?? false}
      footer={
        <>
          <Button onClick={onClose} disabled={form.formState.isSubmitting}>
            {dismissLabel ?? t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            busy={form.formState.isSubmitting}
          >
            {submitLabel ?? (editing ? t('common.saveChanges') : title)}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          // A dialog opened from inside a form must not submit that one too: React bubbles through portals.
          event.stopPropagation();
          void submit(event);
        }}
        className="space-y-4"
      >
        {children}
        <div
          className={`grid items-start gap-x-5 gap-y-4 ${
            !wide
              ? ''
              : thirds
                ? 'grid-cols-2 sm:grid-cols-6'
                : cols === 3
                  ? 'grid-cols-2 sm:grid-cols-3'
                  : 'sm:grid-cols-2'
          }`}
        >
          {fields
            .filter((field) => !field.beside && asked(field, current))
            .map((field) => {
              const second = fields.find((other) => other.beside === field.name);
              if (second)
                return <PairFor key={field.name} first={field} second={second} control={form.control} />;
              const drawn = (
                <FieldFor
                  key={field.name}
                  field={field}
                  hint={typeof field.hint === 'function' ? field.hint(current) : field.hint}
                  control={form.control}
                  fill={cols === 3 || field.third === true}
                />
              );
              return wide && thirds ? (
                <div
                  key={field.name}
                  className={field.third
                      ? // A whole date does not fit half of the narrowest phones.
                        `sm:col-span-2 ${field.kind === 'date' ? 'max-[379px]:col-span-full' : ''}`
                      : field.wide ? 'col-span-full' : 'col-span-2 sm:col-span-3'}
                >
                  {drawn}
                </div>
              ) : (
                drawn
              );
            })}
        </div>
      </form>
    </Dialog>
  );
}

/** Two figures said together, written the way they are said. A slash typed in the first moves on. */
function PairFor({
  first,
  second,
  control,
}: {
  first: FieldSpec;
  second: FieldSpec;
  control: Control<Answers>;
}) {
  const id = useId();
  const { errors } = useFormState({ control, name: [first.name, second.name] });
  const messages = [first, second].flatMap((spec) => String(errors[spec.name]?.message ?? '') || []);
  const described = messages.length > 0 ? `${id}-error` : undefined;
  return (
    // On a phone the pair has the row to itself: two figures and their unit need the room.
    <fieldset aria-labelledby={`${id}-label`} className="min-w-0 max-sm:col-span-full">
      <label
        id={`${id}-label`}
        htmlFor={`${id}-${first.name}`}
        className="mb-1.5 block text-sm font-medium text-graphite-800"
      >
        {first.pair ?? first.label}
      </label>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-2">
          <Figure
            id={`${id}-${first.name}`}
            spec={first}
            control={control}
            describedBy={described}
            onKeyDown={(event) => {
              if (event.key !== '/') return;
              event.preventDefault();
              document.getElementById(`${id}-${second.name}`)?.focus();
            }}
          />
        </div>
        <span aria-hidden className="text-graphite-500">
          /
        </span>
        <div className="min-w-0 flex-3">
          <Figure
            id={`${id}-${second.name}`}
            spec={second}
            control={control}
            describedBy={described}
            {...(second.unit ? { unit: second.unit } : {})}
          />
        </div>
      </div>
      {messages.length > 0 ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1.5 flex items-start gap-1.5 text-sm text-strike-700"
        >
          <Icon name="alert" size={14} className="mt-0.5" />
          <span>{[...new Set(messages)].join(' ')}</span>
        </p>
      ) : null}
    </fieldset>
  );
}

/** One of the pair: named for a screen reader by itself, and on the screen by the pair's label. */
function Figure({
  id,
  spec,
  control,
  describedBy,
  unit,
  onKeyDown,
}: {
  id: string;
  spec: FieldSpec;
  control: Control<Answers>;
  describedBy: string | undefined;
  /** After the second only: it is the unit of both. */
  unit?: string;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <Controller
      control={control}
      name={spec.name}
      render={({ field, fieldState }) => (
        <Input
          {...field}
          id={id}
          value={String(field.value ?? '')}
          inputMode="numeric"
          autoComplete="off"
          aria-label={spec.label}
          aria-invalid={fieldState.invalid}
          {...(describedBy ? { 'aria-describedby': describedBy } : {})}
          {...(unit ? { suffix: unit, className: 'pe-14' } : {})}
          {...(onKeyDown ? { onKeyDown } : {})}
        />
      )}
    />
  );
}

/** A date, a time or a figure is as wide as its answer, not as the dialog. */
const NARROW: ReadonlySet<FieldSpec['kind']> = new Set(['date', 'time', 'whole', 'decimal']);

function FieldFor({
  field,
  hint,
  control,
  fill,
}: {
  field: FieldSpec;
  hint: ReactNode;
  control: Control<Answers>;
  /** The columns are already narrow. */
  fill: boolean;
}) {
  const drawn = <OneField field={field} hint={hint} control={control} />;
  return !fill && NARROW.has(field.kind) && !field.wide ? <div className="max-w-44">{drawn}</div> : drawn;
}

function OneField({ field, hint, control }: { field: FieldSpec; hint: ReactNode; control: Control<Answers> }) {
  const base = {
    control,
    name: field.name,
    label: field.label,
    required: field.required ?? false,
    hint,
    wide: field.wide ?? false,
  };
  const limit = field.max ? { maxLength: field.max } : {};
  const placeholder = field.placeholder ? { placeholder: field.placeholder } : {};
  switch (field.kind) {
    case 'long':
      return <FormTextarea {...base} {...limit} {...placeholder} rows={field.rows ?? 3} />;
    case 'date':
      return <FormDate {...base} {...(field.latest ? { max: field.latest } : {})} />;
    case 'time':
      return <FormTime {...base} />;
    case 'check':
      return (
        <FormCheckbox
          control={control}
          name={field.name}
          label={field.label}
          hint={hint}
          wide={field.wide ?? false}
        />
      );
    case 'select':
      return (
        <FormSelect
          {...base}
          {...placeholder}
          options={field.options}
          {...field.source}
          disabled={field.disabled}
          clearable={field.clearable ?? !field.required}
        />
      );
    case 'selects':
      return <FormMultiSelect {...base} {...placeholder} options={field.options} {...field.source} />;
    case 'whole':
    case 'decimal':
      return (
        <FormInput
          {...base}
          {...placeholder}
          inputMode={field.kind === 'whole' ? 'numeric' : 'decimal'}
          autoComplete="off"
          // Room for the longest unit, so a figure never runs under it.
          {...(field.unit ? { suffix: field.unit, className: 'pe-14' } : {})}
        />
      );
    default:
      return (
        <FormInput
          {...base}
          {...limit}
          {...placeholder}
          type={field.kind === 'text' || !field.kind ? 'text' : field.kind}
          disabled={field.disabled}
          autoComplete="off"
        />
      );
  }
}
