import React from 'react';
import { Controller, type Control, type FieldPath, type FieldValues } from 'react-hook-form';
import { MoneyInput, type MoneyInputProps } from '@/components/money/MoneyInput';
import { QuantityInput, type QuantityInputProps } from '@/components/quantity/QuantityInput';
import { Checkbox } from '@/components/ui/Checkbox';
import { DateField, type DateFieldProps } from '@/components/ui/DateField';
import { TimeField, type TimeFieldProps } from '@/components/ui/TimeField';
import { Field } from '@/components/ui/Field';
import { Input, Textarea, type InputProps, type TextareaProps } from '@/components/ui/Input';
import {
  MultiSearchableSelect,
  type MultiSearchableSelectProps,
} from '@/components/ui/MultiSearchableSelect';
import { SearchableSelect, type SearchableSelectProps } from '@/components/ui/SearchableSelect';

/**
 * React Hook Form bindings (docs/05 §5 "Form").
 *
 * Each is a `Controller` around the ported control inside a `Field`: the label
 * is bound, the error (client Zod or server `errors.fields`) shows under the
 * control and is announced, and the control takes RHF's ref — so on a failed
 * submit the first invalid field, dropdowns included, receives the focus.
 */

interface BindingProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  required?: boolean;
  hint?: React.ReactNode;
  /** Span the whole row of a multi-column section. */
  wide?: boolean;
}

function errorList(message: string | undefined): string[] | undefined {
  return message ? [message] : undefined;
}

/* ── Text ─────────────────────────────────────────────────────────────────── */

export type FormInputProps<T extends FieldValues> = BindingProps<T> &
  Omit<InputProps, 'value' | 'onChange' | 'onBlur' | 'name' | 'required'>;

export function FormInput<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  ...input
}: FormInputProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <Input
            {...input}
            ref={field.ref}
            name={field.name}
            value={field.value == null ? '' : String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}

export type FormTextareaProps<T extends FieldValues> = BindingProps<T> &
  Omit<TextareaProps, 'value' | 'onChange' | 'onBlur' | 'name' | 'required'>;

export function FormTextarea<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  ...textarea
}: FormTextareaProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <Textarea
            {...textarea}
            ref={field.ref}
            name={field.name}
            value={field.value == null ? '' : String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}

/* ── Choice ───────────────────────────────────────────────────────────────── */

export type FormSelectProps<T extends FieldValues> = BindingProps<T> &
  Omit<SearchableSelectProps, 'value' | 'onChange' | 'onBlur' | 'name'>;

/** A dropdown — static `options`, or a server lookup via `{...lookup(endpoint)}`. The value is a string. */
export function FormSelect<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  ...select
}: FormSelectProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <SearchableSelect
            {...select}
            ref={field.ref}
            name={field.name}
            value={field.value == null ? '' : String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}

export type FormMultiSelectProps<T extends FieldValues> = BindingProps<T> &
  Omit<MultiSearchableSelectProps, 'value' | 'onChange' | 'onBlur' | 'name'> & {
    /** The order they were chosen in means nothing: kept sorted, so that only another choice is a change. */
    sorted?: boolean;
  };

export function FormMultiSelect<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  sorted = false,
  ...select
}: FormMultiSelectProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <MultiSearchableSelect
            {...select}
            ref={field.ref}
            name={field.name}
            value={Array.isArray(field.value) ? (field.value as unknown[]).map(String) : []}
            onChange={(chosen) => field.onChange(sorted ? chosen.toSorted() : chosen)}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}

export type FormCheckboxProps<T extends FieldValues> = Omit<
  BindingProps<T>,
  'required' | 'label'
> & {
  label: React.ReactNode;
  disabled?: boolean;
};

export function FormCheckbox<T extends FieldValues>({
  control,
  name,
  label,
  hint,
  wide,
  disabled,
}: FormCheckboxProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <div className={wide ? 'sm:col-span-full' : undefined}>
          <Checkbox
            ref={field.ref}
            name={field.name}
            checked={Boolean(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
            label={label}
            hint={hint}
            disabled={disabled}
            aria-invalid={Boolean(fieldState.error)}
          />
          {fieldState.error?.message ? (
            <p role="alert" className="mt-1.5 text-sm text-strike-700">
              {fieldState.error.message}
            </p>
          ) : null}
        </div>
      )}
    />
  );
}

/* ── Dates and money ──────────────────────────────────────────────────────── */

export type FormDateProps<T extends FieldValues> = BindingProps<T> &
  Omit<DateFieldProps, 'value' | 'onChange' | 'onBlur' | 'name'>;

/** A calendar date as ISO `yyyy-MM-dd` ('' when empty), shown in the business's format. */
export function FormDate<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  ...date
}: FormDateProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <DateField
            {...date}
            ref={field.ref}
            name={field.name}
            value={field.value == null ? '' : String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}

export type FormTimeProps<T extends FieldValues> = BindingProps<T> &
  Omit<TimeFieldProps, 'value' | 'onChange' | 'onBlur' | 'name'>;

/** A time of day as `HH:mm` ('' when empty), shown on the business's clock. */
export function FormTime<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  ...time
}: FormTimeProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <TimeField
            {...time}
            ref={field.ref}
            name={field.name}
            value={field.value == null ? '' : String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}

export type FormQuantityProps<T extends FieldValues> = BindingProps<T> &
  Omit<QuantityInputProps, 'value' | 'onChange' | 'onBlur' | 'name'>;

/**
 * A quantity as a decimal STRING ("2.5"), big.js all the way. `allowDecimals`
 * is the unit's (BR-16): a fraction on a whole-number unit is kept and flagged,
 * and the schema's message says why.
 */
export function FormQuantity<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  ...quantity
}: FormQuantityProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <QuantityInput
            {...quantity}
            ref={field.ref}
            name={field.name}
            value={field.value == null ? '' : String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}

export type FormMoneyProps<T extends FieldValues> = BindingProps<T> &
  Omit<MoneyInputProps, 'value' | 'onChange' | 'onBlur' | 'name'>;

/** An amount as a decimal STRING ("1250.50"), normalised with big.js — never a float. */
export function FormMoney<T extends FieldValues>({
  control,
  name,
  label,
  required,
  hint,
  wide,
  ...money
}: FormMoneyProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field
          label={label}
          required={required}
          hint={hint}
          wide={wide}
          errors={errorList(fieldState.error?.message)}
        >
          <MoneyInput
            {...money}
            ref={field.ref}
            name={field.name}
            value={field.value == null ? '' : String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
          />
        </Field>
      )}
    />
  );
}
