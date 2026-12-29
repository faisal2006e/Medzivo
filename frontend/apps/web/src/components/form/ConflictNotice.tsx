import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';

/**
 * Somebody else saved the same record first: the same words and the same way on, on every page. It
 * takes the focus, because the Save button that was just pressed may be a screen further down.
 */
export function ConflictNotice({ onLoad }: { /** Lets go of what was typed and reads the record again. */ onLoad: () => void }) {
  const { t } = useTranslation();
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => notice.current?.focus(), []);
  return (
    <div ref={notice} tabIndex={-1} className="outline-none">
      <Notice
        tone="flag"
        live="alert"
        title={t('conflict.title')}
        actions={
          <Button size="sm" onClick={onLoad}>
            {t('conflict.load')}
          </Button>
        }
      >
        {t('conflict.body')}
      </Notice>
    </div>
  );
}
