import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Field } from './Field';
import { Icon, type IconName } from './Icon';
import { Input, Textarea } from './Input';

export interface ReasonDialogProps {
  title: string;
  description?: ReactNode;
  label: string;
  /** An example of a good reason, under the field. */
  hint?: string;
  /** A line under the field: what happens next. */
  note?: ReactNode;
  confirmLabel: string;
  /** The way out, where "Cancel" would be read as the action. */
  dismissLabel?: string;
  confirmIcon?: IconName;
  /** Red for something that undoes money (a void); the default is the primary button. */
  destructive?: boolean;
  pending?: boolean;
  /** The fewest characters the reason may have, with what to say when it has fewer. */
  minLength?: { length: number; message: string };
  maxLength?: number;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

/**
 * A confirmation that needs a reason — voiding a payment, cancelling or
 * closing an order. The reason is required (the server keeps it with the
 * record), so the button explains itself instead of doing nothing.
 */
export function ReasonDialog({
  title,
  description,
  label,
  hint,
  note,
  confirmLabel,
  dismissLabel,
  confirmIcon,
  destructive = false,
  pending = false,
  minLength,
  maxLength = 200,
  onConfirm,
  onClose,
}: ReasonDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const formId = useId();
  const missing = reason.trim() === '';
  const tooShort = !missing && minLength !== undefined && reason.trim().length < minLength.length;
  return (
    <Dialog
      title={title}
      description={description}
      onClose={pending ? () => undefined : onClose}
      role="alertdialog"
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {dismissLabel ?? t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={destructive ? 'danger' : 'primary'}
            {...(confirmIcon ? { icon: confirmIcon } : {})}
            busy={pending}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // React events bubble through the portal: a dialog opened from a
          // form page must not submit that page's form as well.
          event.stopPropagation();
          setTouched(true);
          if (!missing && !tooShort) onConfirm(reason.trim());
        }}
      >
        <Field
          label={label}
          required
          {...(hint ? { hint } : {})}
          errors={
            touched && missing
              ? [t('validation.required')]
              : touched && tooShort
                ? [minLength.message]
                : undefined
          }
        >
          {/* A reason that may be long is read again later: all of it is in sight while it is written. */}
          {maxLength > 200 ? (
            <Textarea
              value={reason}
              onChange={setReason}
              maxLength={maxLength}
              rows={2}
              // Enter sends it, as in the short field; Shift+Enter starts a new line.
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (!pending) event.currentTarget.form?.requestSubmit();
              }}
            />
          ) : (
            <Input value={reason} onChange={setReason} maxLength={maxLength} />
          )}
        </Field>
        {note ? (
          <div className="mt-3 flex items-start gap-1.5 text-sm text-graphite-500">
            <Icon name="info" size={13} className="mt-px" />
            <div>{note}</div>
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
