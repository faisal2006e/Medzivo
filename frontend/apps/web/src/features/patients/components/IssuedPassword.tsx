import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CopyButton } from '@/components/ui/CopyButton';
import { Dialog } from '@/components/ui/Dialog';
import { currentLanguage } from '@/features/printing/language';
import { printHtml } from '@/features/printing/printHtml';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { PortalPasswordDto } from '@/types/api';
import { portalSlipHtml } from '../portalSlip';

/**
 * What a patient needs to sign in, shown this once: to read out, to copy or to hand over on paper.
 * Leaving by any way but "handed over" asks first, because the password cannot be shown again.
 */
export function IssuedPassword({
  name,
  issued,
  again,
  onClose,
}: {
  name: string;
  issued: PortalPasswordDto;
  /** It replaces the password of an account that was already there. */
  again: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const report = useErrorReporter();
  const { user } = useAuth();
  const [leaving, setLeaving] = useState(false);
  const title = t(again ? 'portalAccess.issuedAgainTitle' : 'portalAccess.issuedTitle', { name });
  const rows = [
    { label: t('portalAccess.address'), value: `${window.location.origin}/portal` },
    { label: t('portalAccess.login'), value: issued.login },
    { label: t('portalAccess.oneTime'), value: issued.oneTimePassword },
  ];
  const slip = () =>
    void printHtml(
      portalSlipHtml({
        clinic: user?.settings.business.name ?? '',
        title: t('portalAccess.issuedTitle', { name }),
        rows,
        hint: t('portalAccess.slipHint'),
        ...currentLanguage(),
      }),
    ).catch(report);

  return (
    <Dialog
      title={title}
      description={t(again ? 'portalAccess.issuedAgainBody' : 'portalAccess.issuedBody')}
      onClose={() => setLeaving(true)}
      footer={
        <>
          <Button onClick={slip}>{t('portalAccess.printSlip')}</Button>
          <Button variant="primary" onClick={onClose}>
            {t('portalAccess.handedOver')}
          </Button>
        </>
      }
    >
      <dl className="divide-y divide-rule-subtle border-y border-rule-subtle">
        {rows.map(({ label, value }) => (
          <div key={label} className="flex items-center justify-between gap-4 py-3">
            <div className="min-w-0">
              <dt className="text-sm text-graphite-500">{label}</dt>
              <dd className="mt-0.5 font-mono text-md break-all text-ink select-all">{value}</dd>
            </div>
            <CopyButton value={value} name={label} />
          </div>
        ))}
      </dl>
      {leaving ? (
        <ConfirmDialog
          title={t('portalAccess.leaveTitle')}
          description={t('portalAccess.leaveBody')}
          confirmLabel={t('portalAccess.leave')}
          dismissLabel={t('portalAccess.goBack')}
          destructive={false}
          onClose={() => setLeaving(false)}
          onConfirm={onClose}
        />
      ) : null}
    </Dialog>
  );
}
