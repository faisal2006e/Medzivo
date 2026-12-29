import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { buttonClass } from '@/components/ui/Button';
import { StatusMessage } from '@/components/ui/StatusMessage';

/** A path the portal has no page for. */
export default function PlatformNotFound() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <StatusMessage
      title={t('errors.notFoundTitle')}
      detail={t('errors.notFoundAddress', { path: pathname })}
      actions={
        <Link to="/" className={buttonClass('primary')}>
          {t('platform.nav.dashboard')}
        </Link>
      }
    />
  );
}
