import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

/**
 * Asks before a page with something typed into it and not saved is left: by a link, by Back, or by
 * closing the browser's tab. The clinic app's tabs ask by themselves; the portal is one page at a time.
 *
 * Signing out is never held up: the sign-in page is always reached, whatever was typed.
 */
export function LeaveGuard({
  when,
  question,
}: {
  when: boolean;
  /** In place of "Discard what you typed?", where leaving loses something else. */
  question?: { title: string; body: string } | undefined;
}) {
  const { t } = useTranslation();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when &&
      nextLocation.pathname !== currentLocation.pathname &&
      nextLocation.pathname !== '/login',
  );

  useEffect(() => {
    if (!when) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [when]);

  if (blocker.state !== 'blocked') return null;
  return (
    <ConfirmDialog
      title={question?.title ?? t('dialog.discardTitle')}
      description={question?.body ?? t('platform.leave.body')}
      confirmLabel={question ? t('platform.leave.leave') : t('dialog.discard')}
      dismissLabel={question ? t('platform.leave.stay') : t('dialog.keepEditing')}
      destructive={!question}
      onConfirm={() => blocker.proceed()}
      onClose={() => blocker.reset()}
    />
  );
}
