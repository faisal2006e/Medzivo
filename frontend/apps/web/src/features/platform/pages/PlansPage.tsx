import { useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import {
  FormCheckbox,
  FormInput,
  FormMoney,
  FormTextarea,
  blankToNull,
  createValidators,
  useServerErrors,
} from '@/components/form';
import { StatusDot, UsualState } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { useSaveFailure } from '../components/useSaveFailure';
import { limitText, limitsLine, sentence } from '../components/PlatformBits';
import type { PlanDto, PlanRequest } from '../types';

/** The plans clinics are on: the price a month and the most branches, doctors and users (docs/20 §7). */
export default function PlansPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const plans = useQuery({
    queryKey: platformKeys.plans(),
    queryFn: ({ signal }) => platformApi.plans(signal),
  });
  const [editing, setEditing] = useState<PlanDto | 'new' | null>(null);
  const add = (
    <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing('new')}>
      {t('platform.plans.new')}
    </Button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('platform.plans.title')}
        actions={plans.data?.length === 0 ? null : add}
      />
      <Card className="overflow-hidden">
        {plans.isError ? (
          <ErrorState
            error={plans.error}
            onRetry={() => void plans.refetch()}
            retrying={plans.isFetching}
          />
        ) : !plans.data ? (
          <div className="animate-late space-y-2 p-4" aria-hidden>
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-9" />
            ))}
          </div>
        ) : plans.data.length === 0 ? (
          <EmptyState
            title={t('platform.plans.empty')}
            body={t('platform.plans.emptyBody')}
            action={add}
          />
        ) : (
          <Table label={t('platform.plans.title')}>
            <thead>
              <tr>
                <Th>{t('platform.plans.name')}</Th>
                <Th className="max-sm:hidden">{t('common.status')}</Th>
                <Th end>{t('platform.plans.price')}</Th>
                <Th end className="max-md:hidden">
                  {t('platform.plans.maxBranches')}
                </Th>
                <Th end className="max-md:hidden">
                  {t('platform.plans.maxDoctors')}
                </Th>
                <Th end className="max-md:hidden">
                  {t('platform.plans.maxUsers')}
                </Th>
                <Th end className="max-sm:hidden">
                  {t('platform.plans.clinicCount')}
                </Th>
                <Th>
                  <span className="sr-only">{t('platform.actionsColumn')}</span>
                </Th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {plans.data.map((plan) => {
                const limit = (value: number | null) => (
                  <span className={value === null ? 'text-graphite-500' : undefined}>
                    {limitText(t, value)}
                  </span>
                );
                const status = plan.isActive
                  ? t('platform.plans.offered')
                  : t('platform.plans.notOffered');
                return (
                  <tr key={plan.id}>
                    <Td className="py-3">
                      <span className="font-medium">{plan.name}</span>
                      {plan.description ? (
                        <span className="mt-0.5 block max-w-md text-graphite-600">
                          {plan.description}
                        </span>
                      ) : null}
                      {/* A phone has room for the name and the price: the rest goes under the name. */}
                      <span className="mt-0.5 block text-xs text-graphite-500 md:hidden">
                        {sentence(
                          limitsLine(t, {
                            branches: plan.maxBranches,
                            doctors: plan.maxDoctors,
                            users: plan.maxUsers,
                          }),
                        )}
                      </span>
                      <span className="mt-0.5 block text-xs text-graphite-500 sm:hidden">
                        {t('platform.clinics.count', { count: plan.clinicCount })}
                        {plan.isActive ? null : <span className="block">{status}</span>}
                      </span>
                    </Td>
                    <Td className="py-3 max-sm:hidden">
                      {plan.isActive ? (
                        <UsualState>{status}</UsualState>
                      ) : (
                        <StatusDot>{status}</StatusDot>
                      )}
                    </Td>
                    <Td end className="py-3 font-medium whitespace-nowrap">
                      {format.money(plan.monthlyPrice)}
                    </Td>
                    <Td end className="py-3 whitespace-nowrap max-md:hidden">
                      {limit(plan.maxBranches)}
                    </Td>
                    <Td end className="py-3 whitespace-nowrap max-md:hidden">
                      {limit(plan.maxDoctors)}
                    </Td>
                    <Td end className="py-3 whitespace-nowrap max-md:hidden">
                      {limit(plan.maxUsers)}
                    </Td>
                    <Td end className="py-3 max-sm:hidden">
                      {plan.clinicCount}
                    </Td>
                    <Td className="w-px">
                      <Button
                        size="sm"
                        aria-label={t('platform.plans.editTitle', { name: plan.name })}
                        onClick={() => setEditing(plan)}
                      >
                        {t('common.edit')}
                      </Button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {editing ? (
        <PlanDialog plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  );
}

/** An empty limit is no limit. */
const limitOrNull = (value: string) => (value.trim() === '' ? null : Number(value));

interface PlanValues {
  name: string;
  monthlyPrice: string;
  maxBranches: string;
  maxDoctors: string;
  maxUsers: string;
  description: string;
  isActive: boolean;
}

function PlanDialog({ plan, onClose }: { plan: PlanDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const formId = useId();
  const saveFailure = useSaveFailure();
  const [failure, setFailure] = useState<string | null>(null);
  const schema = useMemo(() => {
    const v = createValidators(t);
    const limit = z
      .string()
      .trim()
      .refine(
        (value) =>
          value === '' || (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 10_000),
        t('validation.wholeBetween', { min: 1, max: 10_000 }),
      );
    return z.object({
      name: v.requiredText(60),
      monthlyPrice: v.decimal({ required: true, min: 'zero' }),
      maxBranches: limit,
      maxDoctors: limit,
      maxUsers: limit,
      description: v.optionalText(500),
      isActive: z.boolean(),
    });
  }, [t]);
  const form = useForm<PlanValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: plan?.name ?? '',
      monthlyPrice: plan?.monthlyPrice ?? '',
      maxBranches: plan?.maxBranches?.toString() ?? '',
      maxDoctors: plan?.maxDoctors?.toString() ?? '',
      maxUsers: plan?.maxUsers?.toString() ?? '',
      description: plan?.description ?? '',
      isActive: plan?.isActive ?? true,
    },
  });
  const applyServerErrors = useServerErrors(form);

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    const body: PlanRequest = {
      name: values.name.trim(),
      monthlyPrice: values.monthlyPrice,
      maxBranches: limitOrNull(values.maxBranches),
      maxDoctors: limitOrNull(values.maxDoctors),
      maxUsers: limitOrNull(values.maxUsers),
      description: blankToNull(values.description),
      isActive: values.isActive,
      rowVersion: plan?.rowVersion ?? null,
    };
    try {
      if (plan) await platformApi.updatePlan(plan.id, body);
      else await platformApi.createPlan(body);
      void queryClient.invalidateQueries({ queryKey: platformKeys.all });
      toast.success(plan ? t('platform.plans.saved') : t('platform.plans.created'));
      onClose();
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(saveFailure(caught));
    }
  });

  return (
    <Dialog
      title={
        plan ? t('platform.plans.editTitle', { name: plan.name }) : t('platform.plans.newTitle')
      }
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={form.formState.isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={form.formState.isSubmitting}>
            {plan ? t('common.saveChanges') : t('platform.plans.newTitle')}
          </Button>
        </>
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
        <FormInput control={form.control} name="name" label={t('platform.plans.name')} required />
        <FormMoney
          control={form.control}
          name="monthlyPrice"
          label={t('platform.plans.price')}
          required
        />
        <FormTextarea
          control={form.control}
          name="description"
          label={t('platform.plans.description')}
          rows={2}
          wide
        />
        <fieldset className="min-w-0 border-t border-rule pt-4 sm:col-span-full">
          <legend className="float-left mb-3 w-full text-base font-semibold text-ink">
            {t('platform.plans.limits')}
            <span className="block text-sm font-normal text-graphite-500">
              {t('platform.plans.limitsHint')}
            </span>
          </legend>
          <div className="clear-both grid grid-cols-3 gap-x-5">
            {(['maxBranches', 'maxDoctors', 'maxUsers'] as const).map((name) => (
              <FormInput
                key={name}
                control={form.control}
                name={name}
                label={t(`platform.plans.${name}`)}
                inputMode="numeric"
              />
            ))}
          </div>
        </fieldset>
        <div className="border-t border-rule pt-4 sm:col-span-full">
          <FormCheckbox
            control={form.control}
            name="isActive"
            label={t('platform.plans.offerToNew')}
          />
        </div>
        {failure ? (
          <div className="sm:col-span-full">
            <Notice tone="strike" live="alert" title={failure} />
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
