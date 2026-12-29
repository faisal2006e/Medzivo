import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { IconButton } from './Button';
import { useFocusOnMount, useFocusTrap, useModalLayer } from './overlay';
import { useDiscardGuard } from './useDiscardGuard';

export interface DialogProps {
  title: string;
  description?: React.ReactNode;
  onClose: () => void;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  /** `true` for a two-column form; `'xl'` for wide content shown at its size. */
  wide?: boolean | 'xl';
  /**
   * A click on the scrim closes the dialog (default). Turn off for a form with
   * typed data, where a stray click outside should not throw the work away.
   */
  dismissOnBackdrop?: boolean;
  /** `alertdialog` for a confirmation that interrupts to ask something. */
  role?: 'dialog' | 'alertdialog';
}

/**
 * A modal dialog.
 *
 * Exists because the alternative is `window.confirm`, which blocks the thread,
 * cannot be styled and cannot say anything useful. Beyond a styled box it adds
 * the parts hand-rolled dialogs skip: Escape closes it (the topmost one only),
 * Tab cycles inside it, focus moves in on open and returns to the opener on
 * close, and the scrim is a real button so click-to-dismiss is reachable from
 * the keyboard too. A form somebody has typed into asks before it is closed
 * ({@link useDiscardGuard}).
 */
export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  wide,
  dismissOnBackdrop = true,
  role = 'dialog',
}: DialogProps) {
  const { t } = useTranslation();
  const asks = role === 'alertdialog';
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  const { requestClose, question } = useDiscardGuard(panel, onClose);
  useModalLayer(requestClose);
  useFocusTrap(panel);
  useFocusOnMount(panel);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('common.close')}
        onClick={dismissOnBackdrop ? requestClose : undefined}
        className={`animate-fade-in absolute inset-0 bg-graphite-950/45 ${dismissOnBackdrop ? '' : 'cursor-default'}`}
      />

      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        {...(description ? { 'aria-describedby': descriptionId } : {})}
        tabIndex={-1}
        className={`animate-rise relative flex max-h-[88vh] w-full flex-col overflow-hidden rounded-xl bg-surface shadow-xl outline-none ${
          wide === 'xl' ? 'max-w-6xl' : wide ? 'max-w-3xl' : 'max-w-lg'
        }`}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 px-6 pt-5">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-md font-semibold text-ink"
            >
              {title}
            </h2>
            {description && !asks ? (
              <div id={descriptionId} className="mt-1 text-sm text-graphite-500">
                {description}
              </div>
            ) : null}
          </div>
          <IconButton
            icon="close"
            size="sm"
            label={t('common.close')}
            onClick={requestClose}
            className="-me-1.5 -mt-0.5 shrink-0 pointer-coarse:-mt-2"
          />
        </header>

        <div
          className={`min-h-0 flex-1 overflow-y-auto px-6 pb-6 text-base ${asks ? 'pt-2' : 'pt-4'}`}
        >
          {/* What a question is about is read before it is answered: in ink, and it scrolls when long. */}
          {description && asks ? (
            <div
              id={descriptionId}
              className={`text-graphite-700 ${children ? 'mb-4' : ''}`}
            >
              {description}
            </div>
          ) : null}
          {children}
        </div>

        {footer || question ? (
          <footer data-action-bar className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-rule px-6 py-3.5">
            {question ?? footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
