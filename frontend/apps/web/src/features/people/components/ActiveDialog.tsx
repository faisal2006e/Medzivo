import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export interface ActiveDialogProps {
  of: 'users' | 'employees';
  name: string;
  /** What they are now: somebody active is deactivated, and the other way round. */
  isActive: boolean;
  /** An employee's own sign-in, which goes on working when only the employee is deactivated. */
  username?: string | null;
  /** The page behind has unsaved typing: it reads the record again afterwards, and drops it. */
  typed?: boolean;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * The one question before somebody is deactivated or activated, from the list and from their page:
 * neutral, because either can be turned back, and saying what stops or starts working.
 */
export function ActiveDialog({
  of,
  name,
  isActive,
  username,
  typed = false,
  pending,
  onConfirm,
  onClose,
}: ActiveDialogProps) {
  const { t } = useTranslation();
  const act = isActive ? 'deactivate' : 'activate';
  const words = isActive ? 'confirmDeactivate' : 'confirmActivate';
  return (
    <ConfirmDialog
      title={t(`${of}.${words}.title`, { name })}
      description={
        <div className="space-y-2">
          <p>{t(`${of}.${words}.body`)}</p>
          {isActive && username ? (
            <p>{t('employees.confirmDeactivate.linked', { username })}</p>
          ) : null}
          {typed ? <p>{t('people.typedLost')}</p> : null}
        </div>
      }
      confirmLabel={t(`${of}.actions.${act}`)}
      destructive={false}
      pending={pending}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
