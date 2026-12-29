import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/api/queryKeys';
import { useAuth } from '@/hooks/useAuth';
import { setLocale } from '@/i18n';
import { applyFormatSettings, formatSettingsFromRegional } from '@/utils/format';
import { fetchPublicRegional } from './api';
import { rememberBusinessName, rememberedBusinessName } from './businessName';

/**
 * The sign-in page's view of the business: its name, its language and how it
 * writes dates — before anyone has signed in, so "Locked until 13/09/2026,
 * 10:30" reads the way the clinic does.
 *
 * Applied only while nobody is signed in: once a session exists, `/me` is the
 * source (and says the same thing). A failed request changes nothing — the page
 * keeps the remembered name and the defaults, and signing in still works.
 *
 * @returns the business name to show, or null when neither the server nor this
 * browser knows it yet.
 */
export function usePublicRegional(): string | null {
  const { status } = useAuth();
  const { data } = useQuery({
    queryKey: queryKeys.auth.publicRegional(),
    queryFn: ({ signal }) => fetchPublicRegional(signal),
    enabled: status === 'anonymous',
    staleTime: 5 * 60_000,
    retry: false,
  });

  useEffect(() => {
    if (!data || status !== 'anonymous') return;
    applyFormatSettings(formatSettingsFromRegional(data.regional));
    setLocale(data.regional.locale);
    rememberBusinessName(data.businessName);
  }, [data, status]);

  return data?.businessName || rememberedBusinessName();
}
