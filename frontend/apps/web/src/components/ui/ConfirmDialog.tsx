import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { Dialog } from './Dialog';

export interface ConfirmDialogProps {
  title: string;
  description: React.ReactNode;
  /** Says what will happen ("Delete the user"), never "OK" — a user who has stopped reading dialogs still reads the button. */
  confirmLabel: string;
  /** The way out, where "Cancel" would be read as the action ("Keep appointment" beside "Cancel appointment"). */
  dismissLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * A question before something happens: red for what cannot be undone, `destructive={false}` for a
 * switch that can be turned back and for signing. Never `window.confirm`.
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  dismissLabel,
  destructive = true,
  pending,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      title={title}
      description={description}
      role="alertdialog"
      onClose={pending ? () => undefined : onClose}
      footer={
        <>
          {/* Cancel takes the initial focus: Enter on a destructive dialog must not destroy. */}
          <Button onClick={onClose} disabled={pending} data-autofocus="">
            {dismissLabel ?? t('common.cancel')}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            onClick={onConfirm}
            busy={pending}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
