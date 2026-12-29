import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { buttonClass } from '@/components/ui/Button';
import { findActiveNavItem, NAVIGATION } from '@/routes/navigation';
import { useHomePath } from './useHomePath';

/** The way out of a page that cannot be shown: to the page this person starts on, by its name in the menu. */
export function HomeLink() {
  const { t } = useTranslation();
  const home = useHomePath();
  const item = findActiveNavItem(NAVIGATION, home.split('?')[0]!)?.item;
  return (
    <Link to={home} className={buttonClass('primary')}>
      {item ? t(item.label) : t('topbar.profile')}
    </Link>
  );
}
