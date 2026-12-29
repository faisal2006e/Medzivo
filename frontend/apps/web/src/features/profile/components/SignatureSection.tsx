import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormSection } from '@/components/ui/Field';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useMyDoctor } from '@/features/clinical/useMyDoctor';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { DoctorDto } from '@/types/api';
import { P } from '@/types/permissions';

/** The server's own limit, in MB. */
const LARGEST = 1;

/**
 * A doctor's signature is theirs alone to add (the server refuses administrators too), so it is kept
 * where only they are: on their own profile. Nothing at all for anybody who does not sign.
 */
export function SignatureSection() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const report = useErrorReporter();
  const toast = useToast();
  const { can, user } = useAuth();
  const signs = user?.doctor != null && can([P.Encounter.Sign, P.Prescription.Sign]);
  const query = useMyDoctor(signs);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  if (!signs || query.data === null) return null;
  const doctor = query.data;

  const change = async (work: () => Promise<DoctorDto>, done: string) => {
    setBusy(true);
    try {
      client.setQueryData(queryKeys.doctors.mine(), await work());
      toast.success(done);
      void client.invalidateQueries({ queryKey: queryKeys.doctors.all });
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
      setRemoving(false);
    }
  };

  const upload = (picked: File) => {
    if (!doctor) return;
    if (picked.size > LARGEST * 1024 * 1024) {
      toast.error(t('profile.signature.tooLarge', { count: LARGEST }));
      return;
    }
    const body = new FormData();
    body.append('file', picked);
    void change(() => apiPost<DoctorDto>(API.DOCTORS.SIGNATURE(doctor.id), body), t('profile.signature.saved'));
  };

  return (
    <FormSection title={t('profile.signature.title')} hint={t('profile.signature.hint')} cols={1}>
      {query.isPending ? (
        <Skeleton className="h-32 max-w-sm" />
      ) : !doctor ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <>
          {/* White whatever the page is: it is seen as it will be on paper. */}
          <div className="grid h-32 max-w-sm place-items-center rounded-lg border border-rule bg-white p-4">
            {doctor.signatureUrl ? (
              <img src={doctor.signatureUrl} alt={t('profile.signature.picture')} className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-sm text-graphite-500">{t('profile.signature.none')}</span>
            )}
          </div>
          <p className="text-xs text-graphite-500">{t('profile.signature.about', { count: LARGEST })}</p>
          <div className="flex flex-wrap gap-2">
            <Button busy={busy && !removing} disabled={busy} onClick={() => file.current?.click()}>
              {t(doctor.signatureUrl ? 'profile.signature.replace' : 'profile.signature.upload')}
            </Button>
            {doctor.signatureUrl ? (
              <Button variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>
                {t('common.remove')}
              </Button>
            ) : null}
          </div>
          <input
            ref={file}
            type="file"
            hidden
            aria-label={t('profile.signature.title')}
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const picked = event.target.files?.[0];
              event.target.value = '';
              if (picked) upload(picked);
            }}
          />
          {removing ? (
            <ConfirmDialog
              title={t('profile.signature.removeTitle')}
              description={t('profile.signature.removeBody')}
              confirmLabel={t('common.remove')}
              pending={busy}
              onClose={() => setRemoving(false)}
              onConfirm={() =>
                void change(() => apiDelete<DoctorDto>(API.DOCTORS.SIGNATURE(doctor.id)), t('profile.signature.removed'))
              }
            />
          ) : null}
        </>
      )}
    </FormSection>
  );
}
