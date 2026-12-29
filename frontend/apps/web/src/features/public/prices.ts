import { useEffect, useState } from 'react';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { currencyFormatFor, formatMoney } from '@/utils/money';

/** A plan as the website shows it: the admin portal's own, so a price is changed in one place. */
export interface PricedPlan {
  id: number;
  name: string;
  monthlyPrice: string;
  maxBranches: number | null;
  maxDoctors: number | null;
  maxUsers: number | null;
  description: string | null;
}

export interface PriceList {
  currency: string;
  trialDays: number;
  plans: PricedPlan[];
}

export type Prices =
  | { status: 'loading'; list: null }
  | { status: 'failed'; list: null }
  | { status: 'ready'; list: PriceList };

export function usePrices(): Prices {
  const [prices, setPrices] = useState<Prices>({ status: 'loading', list: null });
  useEffect(() => {
    const controller = new AbortController();
    apiGet<PriceList>(API.PUBLIC.PLANS, undefined, controller.signal).then(
      (list) => setPrices({ status: 'ready', list }),
      () => {
        if (!controller.signal.aborted) setPrices({ status: 'failed', list: null });
      },
    );
    return () => controller.abort();
  }, []);
  return prices;
}

/** A whole price is written whole: `Rs 3,000`, not `Rs 3,000.00`. */
export function priceText(amount: string, currency: string): string {
  return formatMoney(
    amount,
    currencyFormatFor({
      currency,
      currencyDecimals: Number.isInteger(Number(amount)) ? 0 : 2,
      currencyDisplay: 'symbol',
      numberFormat: 'intl',
    }),
  );
}

/** What the least expensive plan costs a month, written as a price; null with no plans to compare. */
export function cheapest(list: PriceList): string | null {
  const amounts = list.plans.map((plan) => plan.monthlyPrice);
  if (amounts.length === 0) return null;
  return priceText(
    amounts.reduce((least, one) => (Number(one) < Number(least) ? one : least)),
    list.currency,
  );
}
