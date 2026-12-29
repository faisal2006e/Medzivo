import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { StatusMessage } from '@/components/ui/StatusMessage';
import { HomeLink } from '@/features/auth/HomeLink';

/** 404: a path no page answers. Says which, and offers the way home. */
export default function NotFoundPage() {
  const { t } = useTranslation();
  const { pathname } = useLocation();

  return (
    <main>
      <StatusMessage
        title={t('errors.notFoundTitle')}
        detail={t('errors.notFoundAddress', { path: pathname })}
        actions={<HomeLink />}
      >
        {t('errors.notFoundBody')}
      </StatusMessage>
    </main>
  );
}
