import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/Button';
import { StatusMessage } from '@/components/ui/StatusMessage';
import { HomeLink } from '@/features/auth/HomeLink';
import { requirementList, type PermissionRequirement } from '@/types/permissions';

/**
 * A permission in the words an administrator ticks on the Roles page. The Roles page reads them from
 * the server, which tells only those who may see roles; these are the ones a page can ask for, and
 * any other is shown by its code.
 */
function usePermissionName(): (code: string) => string {
  const { t } = useTranslation();
  const areas: Record<string, Record<string, string>> = t('permissions', { returnObjects: true });
  return (code) => {
    const [area = '', action = ''] = code.split('.');
    return areas[area]?.[action] ?? code;
  };
}

export interface ForbiddenPageProps {
  /** The permission the page needed. Falls back to `?permission=` on the `/403` route. */
  permission?: PermissionRequirement;
}

/**
 * 403: rendered IN PLACE by a route guard (the address stays what was asked
 * for), never a silent redirect: the user learns what to ask an administrator
 * for, instead of wondering why a link "did nothing".
 */
export default function ForbiddenPage({ permission }: ForbiddenPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const nameOf = usePermissionName();
  const [params] = useSearchParams();
  const codes = permission
    ? requirementList(permission)
    : (params.get('permission') ?? '')
        .split(',')
        .map((code) => code.trim())
        .filter(Boolean);

  return (
    <main>
      <StatusMessage
        alert
        title={t('errors.forbiddenTitle')}
        actions={
          <>
            <HomeLink />
            <Button onClick={() => navigate(-1)}>{t('common.back')}</Button>
          </>
        }
      >
        <p>
          {codes.length === 0
            ? t('errors.forbiddenBodyGeneric')
            : codes.length === 1
              ? t('errors.forbiddenBodyOne')
              : t('errors.forbiddenBodyAny')}
        </p>
        {codes.length > 0 ? (
          <ul
            className={`mt-2 space-y-1 font-medium text-ink ${codes.length > 1 ? 'list-disc ps-5' : ''}`}
            aria-label={t('errors.requiredPermissions')}
          >
            {codes.map((code) => (
              <li key={code}>{nameOf(code)}</li>
            ))}
          </ul>
        ) : null}
      </StatusMessage>
    </main>
  );
}
