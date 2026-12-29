import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button, buttonClass } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useAuth } from '@/hooks/useAuth';
import { useHost } from '@/app/host';
import { ROUTES } from '@/routes/access';

/**
 * What the Medzivo Support account is (docs/27), in place of editing it: nobody in the clinic changes,
 * switches off, resets or deletes it, and its visits are listed under Settings.
 */
export function SupportAccountDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const host = useHost();
  const mayList = host.mode === 'multi' && can(ROUTES.supportAccess.permission);

  return (
    <Dialog
      title={t('users.support.title')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} data-autofocus="">
            {t('common.close')}
          </Button>
          {mayList ? (
            <Link
              to={ROUTES.supportAccess.path}
              onClick={onClose}
              className={buttonClass('primary')}
            >
              {t('users.support.seeVisits')}
            </Link>
          ) : null}
        </>
      }
    >
      <div className="space-y-3 text-base text-graphite-700">
        <p>{t('users.support.body')}</p>
        <p>{t('users.support.kept')}</p>
      </div>
    </Dialog>
  );
}
