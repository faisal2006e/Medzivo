import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';

/**
 * Beside a user's name when they cannot sign in: Inactive, or Locked while a lockout runs. An
 * account that works says nothing.
 */
export function UserStatusBadges({
  isActive,
  isLockedOut,
}: {
  isActive: boolean;
  isLockedOut: boolean;
}) {
  const { t } = useTranslation();
  if (!isActive) return <Badge>{t('common.inactive')}</Badge>;
  if (!isLockedOut) return null;
  return <Badge tone="strike">{t('users.status.locked')}</Badge>;
}
