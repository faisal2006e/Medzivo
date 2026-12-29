import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';

/**
 * Escape, the X and a click outside close a dialog; none of them should throw away what
 * somebody typed. Once a form inside `panel` has been typed into, those three ask first,
 * in the dialog's own footer. The Cancel button does not ask: it says what it does.
 */
export function useDiscardGuard(
  panel: RefObject<HTMLElement | null>,
  onClose: () => void,
): { requestClose: () => void; question: ReactNode } {
  const { t } = useTranslation();
  const typed = useRef(false);
  const [asking, setAsking] = useState(false);
  const askedFrom = useRef<Element | null>(null);
  const keepButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const container = panel.current;
    if (!container) return;
    const onInput = (event: Event) => {
      const field = event.target;
      if (!(field instanceof HTMLElement) || !field.closest('form')) return;
      if (field instanceof HTMLInputElement && field.type === 'search') return;
      typed.current = true;
    };
    container.addEventListener('input', onInput);
    return () => container.removeEventListener('input', onInput);
  }, [panel]);

  // The safe answer has the focus: Enter keeps the text.
  useEffect(() => {
    if (asking) keepButton.current?.focus();
  }, [asking]);

  const keep = () => {
    setAsking(false);
    if (askedFrom.current instanceof HTMLElement) askedFrom.current.focus();
  };

  const requestClose = () => {
    if (asking) keep();
    else if (typed.current) {
      askedFrom.current = document.activeElement;
      setAsking(true);
    } else onClose();
  };

  const question = asking ? (
    <div role="alert" className="flex w-full flex-wrap items-center justify-end gap-2">
      <p className="w-full text-base font-medium text-ink sm:me-auto sm:w-auto">
        {t('dialog.discardTitle')}
      </p>
      <Button ref={keepButton} onClick={keep}>
        {t('dialog.keepEditing')}
      </Button>
      <Button variant="danger" onClick={onClose}>
        {t('dialog.discard')}
      </Button>
    </div>
  ) : null;

  return { requestClose, question };
}
