import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';

/** Copies one value, and says so on itself for a moment. Without a clipboard the value can still be selected. */
export function CopyButton({ value, name }: { value: string; /** What is copied, for a screen reader. */ name: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      /* Not allowed here (a page without HTTPS): the text beside it can be selected. */
    }
  };

  return (
    <Button size="sm" onClick={() => void copy()} aria-label={`${t('common.copy')}: ${name}`}>
      <span aria-live="polite">{t(copied ? 'common.copied' : 'common.copy')}</span>
    </Button>
  );
}
