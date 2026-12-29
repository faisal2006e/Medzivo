import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { IconButton } from './Button';
import { useFocusOnMount, useFocusTrap, useModalLayer } from './overlay';
import { useDiscardGuard } from './useDiscardGuard';

export interface DrawerProps {
  title: string;
  description?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Which edge it slides from. `end` is the right in English and the left in Urdu. */
  side?: 'start' | 'end';
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

const SIZES: Record<NonNullable<DrawerProps['size']>, string> = {
  xs: 'max-w-[19rem]',
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-2xl',
};

/**
 * A panel over the edge of the page — for a record's details or a filter set
 * that should not take the reader away from the list behind it. Modal, with the
 * same keyboard contract as {@link Dialog}.
 */
export function Drawer({
  title,
  description,
  onClose,
  children,
  footer,
  side = 'end',
  size = 'md',
}: DrawerProps) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  const { requestClose, question } = useDiscardGuard(panel, onClose);
  useModalLayer(requestClose);
  useFocusTrap(panel);
  useFocusOnMount(panel);

  return createPortal(
    <div className="fixed inset-0 z-50 flex">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('common.close')}
        onClick={requestClose}
        className="animate-fade-in absolute inset-0 bg-graphite-950/45"
      />
      {/*
       * A <dialog open>, not showModal(): the scrim, the focus trap, Escape and
       * focus restore are this component's (shared with Dialog), and a native
       * modal would move the drawer to the top layer, above the toasts.
       */}
      <dialog
        open
        ref={panel}
        aria-modal="true"
        aria-labelledby={titleId}
        {...(description ? { 'aria-describedby': descriptionId } : {})}
        tabIndex={-1}
        className={`relative m-0 flex h-full max-h-none w-full flex-col border-rule bg-surface p-0 text-ink shadow-xl outline-none ${SIZES[size]} ${
          side === 'end'
            ? 'animate-slide-in-end ms-auto border-s'
            : 'animate-slide-in-start me-auto border-e'
        }`}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-rule px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-md font-semibold text-ink"
            >
              {title}
            </h2>
            {description ? (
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
            className="-me-1.5"
          />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-base">{children}</div>
        {footer || question ? (
          <footer data-action-bar className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-rule px-5 py-3">
            {question ?? footer}
          </footer>
        ) : null}
      </dialog>
    </div>,
    document.body,
  );
}
