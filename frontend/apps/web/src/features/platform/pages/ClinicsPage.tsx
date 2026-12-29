import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { GridToolbar } from '@/components/grid/filters';
import { Button, buttonClass } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { ClinicAccess, ClinicStatusDot, Pager } from '../components/PlatformBits';
import { CLINIC_STATUSES, type ClinicQuery, type ClinicStatus } from '../types';

const PAGE_SIZE = 25;

/** Every clinic, searchable and filtered by status and plan; the filters live in the address. */
export default function ClinicsPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const settledSearch = useDebouncedValue(search.trim(), 300);
  const status = (params.get('status') ?? '') as ClinicStatus | '';
  const planId = params.get('planId') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  // The typed search reaches the address once it settles, and starts again from the first page.
  useEffect(() => {
    if ((params.get('search') ?? '') !== settledSearch)
      update({ search: settledSearch || null, page: null });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a settled search moves the address
  }, [settledSearch]);

  const query: ClinicQuery = {
    search: params.get('search') ?? '',
    status,
    planId: planId ? Number(planId) : null,
    page,
    pageSize: PAGE_SIZE,
  };
  const clinics = useQuery({
    queryKey: platformKeys.clinics(query),
    queryFn: ({ signal }) => platformApi.clinics(query, signal),
    placeholderData: keepPreviousData,
  });
  const plans = useQuery({
    queryKey: platformKeys.plans(),
    queryFn: ({ signal }) => platformApi.plans(signal),
  });

  // A page past the end (an old link, a list grown shorter) is not an empty list: back to the first.
  const beyond = page > 1 && !clinics.isPlaceholderData && clinics.data?.items.length === 0;
  useEffect(() => {
    if (beyond) update({ page: null });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only being past the end moves the address
  }, [beyond]);

  const filtered = Boolean(query.search || status || planId);
  const none = !filtered && clinics.data?.total === 0;
  const add = (
    <Link to="/clinics/new" className={buttonClass('primary', 'sm')}>
      <Icon name="plus" size={14} />
      {t('platform.clinics.new')}
    </Link>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('platform.clinics.title')}
        subtitle={
          clinics.data && !none
            ? t('platform.clinics.count', { count: clinics.data.total })
            : undefined
        }
        actions={none ? null : add}
      />

      <GridToolbar label={t('common.filters')}>
        <div className="w-full sm:w-72">
          <Input
            size="sm"
            value={search}
            onChange={setSearch}
            placeholder={t('platform.clinics.search')}
            aria-label={t('platform.clinics.search')}
            prefix={<Icon name="search" size={16} />}
          />
        </div>
        <div className="min-w-36 flex-1 sm:w-44 sm:flex-none">
          <SearchableSelect
            size="sm"
            className="w-full"
            triggerClassName="w-full"
            value={status}
            onChange={(value) => update({ status: value || null, page: null })}
            options={CLINIC_STATUSES.map((value) => ({
              value,
              label: t(`platform.status.${value}`),
            }))}
            placeholder={t('platform.clinics.allStatuses')}
            clearable
            searchable={false}
            aria-label={t('platform.clinics.status')}
          />
        </div>
        <div className="min-w-36 flex-1 sm:w-44 sm:flex-none">
          <SearchableSelect
            size="sm"
            className="w-full"
            triggerClassName="w-full"
            value={planId}
            onChange={(value) => update({ planId: value || null, page: null })}
            options={(plans.data ?? []).map((plan) => ({
              value: String(plan.id),
              label: plan.name,
            }))}
            placeholder={t('platform.clinics.allPlans')}
            clearable
            searchable={false}
            aria-label={t('platform.clinics.plan')}
          />
        </div>
        {filtered ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSearch('');
              update({ search: null, status: null, planId: null, page: null });
            }}
          >
            {t('common.clearFilters')}
          </Button>
        ) : null}
      </GridToolbar>

      <Card className="overflow-hidden">
        {clinics.isError ? (
          <ErrorState
            error={clinics.error}
            onRetry={() => void clinics.refetch()}
            retrying={clinics.isFetching}
          />
        ) : !clinics.data ? (
          <div className="animate-late space-y-2 p-4" aria-hidden>
            {[0, 1, 2, 3, 4].map((key) => (
              <Skeleton key={key} className="h-8" />
            ))}
          </div>
        ) : clinics.data.items.length === 0 ? (
          <EmptyState
            title={filtered ? t('platform.clinics.noMatch') : t('platform.clinics.empty')}
            body={filtered ? undefined : t('platform.clinics.emptyBody')}
            action={none ? add : undefined}
          />
        ) : (
          <>
            <Table label={t('platform.clinics.title')}>
              <thead>
                <tr>
                  <Th>{t('platform.clinics.clinic')}</Th>
                  <Th>{t('platform.clinics.status')}</Th>
                  <Th className="max-sm:hidden">{t('platform.clinics.accessUntil')}</Th>
                  <Th className="max-sm:hidden">{t('platform.clinics.plan')}</Th>
                  <Th end className="max-sm:hidden">
                    {t('platform.clinics.price')}
                  </Th>
                  <Th className="ps-8 max-lg:hidden">{t('platform.clinics.address')}</Th>
                  <Th className="max-lg:hidden">{t('platform.clinics.contact')}</Th>
                  <Th className="max-lg:hidden">{t('platform.clinics.created')}</Th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0">
                {clinics.data.items.map((clinic) => (
                  <tr
                    key={clinic.id}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest('a')) return;
                      void navigate(`/clinics/${clinic.id}`);
                    }}
                    className="cursor-pointer hover:bg-graphite-50"
                  >
                    <Td>
                      <Link
                        to={`/clinics/${clinic.id}`}
                        className="font-medium text-ink hover:text-pen-700 hover:underline"
                      >
                        {clinic.name}
                      </Link>
                      {/* A phone has room for two columns: the rest that matters goes under the name. */}
                      <span className="mt-0.5 block text-xs text-graphite-500 sm:hidden">
                        {clinic.planName}
                        <span className="block">
                          <ClinicAccess clinic={clinic} words />
                        </span>
                      </span>
                    </Td>
                    <Td>
                      <ClinicStatusDot status={clinic.status} />
                    </Td>
                    <Td className="whitespace-nowrap max-sm:hidden">
                      <ClinicAccess clinic={clinic} />
                    </Td>
                    <Td className="max-sm:hidden">{clinic.planName}</Td>
                    <Td end className="whitespace-nowrap max-sm:hidden">
                      {format.money(clinic.monthlyPrice)}
                    </Td>
                    <Td className="ps-8 max-lg:hidden">{clinic.code}</Td>
                    <Td className="max-lg:hidden">{clinic.contactName}</Td>
                    <Td className="whitespace-nowrap max-lg:hidden">
                      {format.date(clinic.createdAt)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              total={clinics.data.total}
              onPage={(next) => update({ page: next > 1 ? String(next) : null })}
            />
          </>
        )}
      </Card>
    </div>
  );
}
