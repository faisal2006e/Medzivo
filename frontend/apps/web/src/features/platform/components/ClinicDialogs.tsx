import { useEffect, useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useFormState, useWatch } from 'react-hook-form';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import {
  FormDate,
  FormInput,
  FormMoney,
  FormSelect,
  FormTextarea,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { useFormat } from '@/utils/format';
import { paidUntilAfter, priceFor } from '../billing';
import {
  PAYMENT_METHODS,
  type PaymentMethod,
  type PlanDto,
  type RecordPaymentRequest,
  type ClinicDto,
  type UpdateClinicRequest,
} from '../types';
import { limitText, paymentMethodLabel } from './PlatformBits';
import { useSaveFailure } from './useSaveFailure';

/** A whole number from `min` to `max`, or '' when `optional`. */
function wholeNumber(t: TFunction, min: number, max: number, optional = false) {
  return z
    .string()
    .trim()
    .refine(
      (value) =>
        (optional && value === '') ||
        (/^\d+$/.test(value) && Number(value) >= min && Number(value) <= max),
      t('validation.wholeBetween', { min, max }),
    );
}

const limitOrNull = (value: string) => (value.trim() === '' ? null : Number(value));

/** The footer every form dialog here shares: cancel, and the submit button of the form inside. */
function FormFooter({
  formId,
  busy,
  label,
  onClose,
}: {
  formId: string;
  busy: boolean;
  label: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Button onClick={onClose} disabled={busy}>
        {t('common.cancel')}
      </Button>
      <Button type="submit" form={formId} variant="primary" busy={busy}>
        {label}
      </Button>
    </>
  );
}

/* ── Edit ─────────────────────────────────────────────────────────────── */

interface EditValues {
  name: string;
  planId: string;
  maxBranches: string;
  maxDoctors: string;
  maxUsers: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  notes: string;
}

export function EditClinicDialog({
  clinic,
  plans,
  onSave,
  onClose,
}: {
  clinic: ClinicDto;
  plans: PlanDto[];
  onSave: (body: UpdateClinicRequest) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const saveFailure = useSaveFailure();
  // The version that was opened, not one read since: somebody else’s change must not be saved over.
  const [rowVersion] = useState(clinic.rowVersion);
  const [failure, setFailure] = useState<string | null>(null);
  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      name: v.requiredText(100),
      planId: v.requiredSelect(),
      maxBranches: wholeNumber(t, 1, 10_000, true),
      maxDoctors: wholeNumber(t, 1, 10_000, true),
      maxUsers: wholeNumber(t, 1, 10_000, true),
      contactName: v.optionalText(256),
      contactEmail: v.optionalEmail(256),
      contactPhone: v.optionalText(50),
      notes: v.optionalText(2000),
    });
  }, [t]);
  const form = useForm<EditValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: clinic.name,
      planId: String(clinic.planId),
      maxBranches: clinic.limitOverrides.branches?.toString() ?? '',
      maxDoctors: clinic.limitOverrides.doctors?.toString() ?? '',
      maxUsers: clinic.limitOverrides.users?.toString() ?? '',
      contactName: clinic.contactName ?? '',
      contactEmail: clinic.contactEmail ?? '',
      contactPhone: clinic.contactPhone ?? '',
      notes: clinic.notes ?? '',
    },
  });
  const applyServerErrors = useServerErrors(form);
  const planId = useWatch({ control: form.control, name: 'planId' });
  const plan = plans.find((candidate) => String(candidate.id) === planId);

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await onSave({
        name: values.name.trim(),
        planId: Number(values.planId),
        maxBranches: limitOrNull(values.maxBranches),
        maxDoctors: limitOrNull(values.maxDoctors),
        maxUsers: limitOrNull(values.maxUsers),
        contactName: blankToNull(values.contactName),
        contactEmail: blankToNull(values.contactEmail),
        contactPhone: blankToNull(values.contactPhone),
        notes: blankToNull(values.notes),
        rowVersion,
      });
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(saveFailure(caught));
    }
  });

  // A plan no longer offered stays choosable for the clinic already on it.
  const planOptions = plans
    .filter((candidate) => candidate.isActive || candidate.id === clinic.planId)
    .map((candidate) => ({ value: String(candidate.id), label: candidate.name }));
  const planLimit = (value: number | null | undefined) =>
    t('platform.clinic.planLimitHint', { limit: limitText(t, value ?? null) });

  return (
    <Dialog
      title={t('platform.clinic.editTitle', { name: clinic.name })}
      onClose={onClose}
      wide
      dismissOnBackdrop={false}
      footer={
        <FormFooter
          formId={formId}
          busy={form.formState.isSubmitting}
          label={t('common.saveChanges')}
          onClose={onClose}
        />
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.stopPropagation();
          void onSubmit(event);
        }}
      >
        <FormSection title={t('platform.clinic.clinicAndPlan')}>
          <FormInput
            control={form.control}
            name="name"
            label={t('platform.newClinic.name')}
            required
          />
          <FormSelect
            control={form.control}
            name="planId"
            label={t('platform.clinic.plan')}
            required
            options={planOptions}
          />
        </FormSection>
        <FormSection
          title={t('platform.clinic.limits')}
          hint={t('platform.clinic.limitsHint')}
          cols={1}
        >
          <div className="grid grid-cols-3 gap-x-5">
            <FormInput
              control={form.control}
              name="maxBranches"
              label={t('platform.clinic.branches')}
              inputMode="numeric"
              hint={planLimit(plan?.maxBranches)}
            />
            <FormInput
              control={form.control}
              name="maxDoctors"
              label={t('platform.clinic.doctors')}
              inputMode="numeric"
              hint={planLimit(plan?.maxDoctors)}
            />
            <FormInput
              control={form.control}
              name="maxUsers"
              label={t('platform.clinic.users')}
              inputMode="numeric"
              hint={planLimit(plan?.maxUsers)}
            />
          </div>
        </FormSection>
        <FormSection title={t('platform.clinic.contact')}>
          <FormInput
            control={form.control}
            name="contactName"
            label={t('platform.newClinic.contactName')}
          />
          <FormInput
            control={form.control}
            name="contactEmail"
            label={t('platform.newClinic.contactEmail')}
            type="email"
          />
          <FormInput
            control={form.control}
            name="contactPhone"
            label={t('platform.newClinic.contactPhone')}
          />
          <FormTextarea
            control={form.control}
            name="notes"
            label={t('platform.clinic.notes')}
            wide
          />
        </FormSection>
        {failure ? <Notice tone="strike" live="alert" title={failure} /> : null}
      </form>
    </Dialog>
  );
}

/* ── Extend the trial ─────────────────────────────────────────────────── */

export function ExtendTrialDialog({
  onExtend,
  onClose,
}: {
  onExtend: (days: number) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const saveFailure = useSaveFailure();
  const [failure, setFailure] = useState<string | null>(null);
  const schema = useMemo(() => z.object({ days: wholeNumber(t, 1, 90) }), [t]);
  const form = useForm<{ days: string }>({
    resolver: zodResolver(schema),
    defaultValues: { days: '7' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await onExtend(Number(values.days));
    } catch (caught) {
      setFailure(saveFailure(caught));
    }
  });

  return (
    <Dialog
      title={t('platform.clinic.extendTitle')}
      description={t('platform.clinic.extendBody')}
      onClose={onClose}
      footer={
        <FormFooter
          formId={formId}
          busy={form.formState.isSubmitting}
          label={t('platform.clinic.extend')}
          onClose={onClose}
        />
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.stopPropagation();
          void onSubmit(event);
        }}
        className="space-y-4"
      >
        <div className="w-28">
          <FormInput
            control={form.control}
            name="days"
            label={t('platform.clinic.days')}
            required
            inputMode="numeric"
          />
        </div>
        {failure ? <Notice tone="strike" live="alert" title={failure} /> : null}
      </form>
    </Dialog>
  );
}

/* ── Record a payment ─────────────────────────────────────────────────── */

interface PaymentValues {
  amount: string;
  paidOn: string;
  method: string;
  months: string;
  reference: string;
  note: string;
}

export function RecordPaymentDialog({
  clinic,
  onRecord,
  onClose,
}: {
  clinic: ClinicDto;
  onRecord: (body: RecordPaymentRequest) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const formId = useId();
  const saveFailure = useSaveFailure();
  const [failure, setFailure] = useState<string | null>(null);

  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      amount: v.decimal({ required: true, min: 'zero' }),
      paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, t('validation.date')),
      method: v.requiredSelect(),
      months: wholeNumber(t, 1, 36),
      reference: v.optionalText(100),
      note: v.optionalText(500),
    });
  }, [t]);
  const form = useForm<PaymentValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      amount: priceFor(clinic.monthlyPrice, 1),
      paidOn: format.today(),
      method: 'bankTransfer',
      months: '1',
      reference: '',
      note: '',
    },
  });
  const applyServerErrors = useServerErrors(form);
  const [months, paidOn] = useWatch({ control: form.control, name: ['months', 'paidOn'] });
  // Typed by hand (dirty): the amount stops following the months.
  const amountTouched = Boolean(
    useFormState({ control: form.control, name: 'amount' }).dirtyFields.amount,
  );
  const monthCount = /^\d+$/.test(months ?? '') ? Number(months) : 0;
  // The amount follows the months at the plan's price, until someone types an amount of their own.
  useEffect(() => {
    if (!amountTouched && monthCount >= 1 && monthCount <= 36) {
      form.setValue('amount', priceFor(clinic.monthlyPrice, monthCount));
    }
  }, [amountTouched, monthCount, clinic.monthlyPrice, form]);
  const preview =
    monthCount >= 1 && monthCount <= 36 && /^\d{4}-\d{2}-\d{2}$/.test(paidOn ?? '')
      ? paidUntilAfter(clinic, paidOn!, monthCount)
      : null;

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await onRecord({
        amount: values.amount,
        paidOn: values.paidOn,
        method: values.method as PaymentMethod,
        months: Number(values.months),
        reference: blankToNull(values.reference),
        note: blankToNull(values.note),
      });
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(saveFailure(caught));
    }
  });

  return (
    <Dialog
      title={t('platform.clinic.recordTitle')}
      onClose={onClose}
      wide
      dismissOnBackdrop={false}
      footer={
        <FormFooter
          formId={formId}
          busy={form.formState.isSubmitting}
          label={t('platform.clinic.record')}
          onClose={onClose}
        />
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.stopPropagation();
          void onSubmit(event);
        }}
        className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2"
      >
        <FormInput
          control={form.control}
          name="months"
          label={t('platform.clinic.months')}
          required
          inputMode="numeric"
        />
        <FormMoney
          control={form.control}
          name="amount"
          label={t('platform.clinic.amount')}
          required
        />
        <FormDate
          control={form.control}
          name="paidOn"
          label={t('platform.clinic.paidOn')}
          required
        />
        <FormSelect
          control={form.control}
          name="method"
          label={t('platform.clinic.method')}
          required
          searchable={false}
          options={PAYMENT_METHODS.map((method) => ({
            value: method,
            label: paymentMethodLabel(t, method),
          }))}
        />
        <FormInput control={form.control} name="reference" label={t('platform.clinic.reference')} />
        <FormInput control={form.control} name="note" label={t('platform.clinic.note')} />
        {preview ? (
          <p className="text-sm text-graphite-600 sm:col-span-full">
            {t('platform.clinic.paidUntilPreview', { date: format.date(preview) })}
          </p>
        ) : null}
        {failure ? (
          <div className="sm:col-span-full">
            <Notice tone="strike" live="alert" title={failure} />
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
