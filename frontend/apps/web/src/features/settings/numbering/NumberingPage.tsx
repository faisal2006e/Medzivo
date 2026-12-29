import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Code } from '@/components/ui/Code';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { useDocumentSequences, useUpdateDocumentSequence } from '../api';
import type { DocumentSequenceDto } from '../types';

/** The server's own limits (UpdateDocumentSequenceRequestValidator). */
export const PREFIX_MAX_LENGTH = 20;
export const MAX_PADDING = 12;
export const YEAR_TOKEN = '{YYYY}';
const PREFIX_PATTERN = /^[A-Za-z0-9/._-]*$/;

/** A number as it will be printed: the server's `DocumentSequence.Format`. */
export function formatDocumentNumber(
  prefix: string,
  padding: number,
  next: number,
  year: number,
): string {
  return (
    prefix.replaceAll(YEAR_TOKEN, String(year).padStart(4, '0')) +
    String(next).padStart(padding, '0')
  );
}

/**
 * `/settings/numbering` (Settings.View; changes with Settings.Update): how each kind of
 * document is numbered (docs/16 §5): its prefix, its digits and the next number. A change
 * applies to the next document only, and the next number only moves forward.
 */
export default function NumberingPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const sequences = useDocumentSequences();
  const [editing, setEditing] = useState<DocumentSequenceDto | null>(null);
  const editable = can(P.Settings.Update);

  const header = (
    <PageHeader title={t('settings.numbering.title')} subtitle={t('settings.numbering.subtitle')} />
  );

  if (sequences.isLoadingError) {
    return (
      <div className="space-y-4">
        {header}
        <ErrorState
          error={sequences.error}
          title={t('settings.form.loadFailed')}
          onRetry={() => void sequences.refetch()}
          retrying={sequences.isFetching}
        />
      </div>
    );
  }
  if (!sequences.data) {
    return (
      <div className="space-y-4" aria-busy="true">
        {header}
        <Skeleton className="h-72 max-w-4xl" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {header}
      <div className="max-w-4xl space-y-4">
        {!editable ? <Notice tone="neutral">{t('settings.form.readOnly')}</Notice> : null}
        <Card className="overflow-hidden">
          <Table label={t('settings.numbering.caption')}>
            <thead>
              <tr>
                <Th>{t('settings.numbering.columns.document')}</Th>
                <Th>{t('settings.numbering.columns.next')}</Th>
                <Th className="hidden sm:table-cell">{t('settings.numbering.columns.format')}</Th>
                {editable ? (
                  <Th>
                    <span className="sr-only">{t('settings.numbering.edit')}</span>
                  </Th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {sequences.data.map((sequence) => (
                <tr
                  key={sequence.documentType}
                  className="[&_td]:align-middle last:[&_td]:border-b-0"
                >
                  <Td className="font-medium">
                    {t(`settings.numbering.types.${sequence.documentType}`)}
                  </Td>
                  <Td className="whitespace-nowrap">
                    <Code>{sequence.example}</Code>
                  </Td>
                  <Td className="hidden text-graphite-600 sm:table-cell">
                    {t(
                      sequence.prefix ? 'settings.numbering.format' : 'settings.numbering.digits',
                      {
                        prefix: sequence.prefix,
                        count: sequence.padding,
                      },
                    )}
                  </Td>
                  {editable ? (
                    <Td end>
                      <Button
                        size="sm"
                        variant="quiet"
                        className="-my-1.5 -me-3"
                        onClick={() => setEditing(sequence)}
                        aria-label={t('settings.numbering.editOf', {
                          document: t(`settings.numbering.types.${sequence.documentType}`),
                        })}
                      >
                        {t('settings.numbering.edit')}
                      </Button>
                    </Td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
      {editing ? <SequenceDialog sequence={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function SequenceDialog({
  sequence,
  onClose,
}: {
  sequence: DocumentSequenceDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const format = useFormat();
  const toast = useToast();
  const update = useUpdateDocumentSequence();
  const [prefix, setPrefix] = useState(sequence.prefix);
  const [padding, setPadding] = useState(String(sequence.padding));
  const [next, setNext] = useState(String(sequence.nextNumber));
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const year = Number(format.today().slice(0, 4));
  const document = t(`settings.numbering.types.${sequence.documentType}`);

  const prefixProblem =
    prefix.length > PREFIX_MAX_LENGTH
      ? t('validation.maxLength', { count: PREFIX_MAX_LENGTH })
      : PREFIX_PATTERN.test(prefix.replaceAll(YEAR_TOKEN, ''))
        ? null
        : t('settings.numbering.prefixInvalid');
  const digits = /^\d{1,2}$/.test(padding.trim()) ? Number(padding) : NaN;
  const paddingProblem =
    Number.isInteger(digits) && digits >= 1 && digits <= MAX_PADDING
      ? null
      : t('validation.wholeBetween', { min: 1, max: MAX_PADDING });
  const nextNumber = /^\d{1,12}$/.test(next.trim()) ? Number(next) : NaN;
  const nextProblem =
    !Number.isInteger(nextNumber) || nextNumber < 1
      ? t('validation.greaterThanZero')
      : nextNumber < sequence.nextNumber
        ? t('settings.numbering.nextBackwards', { number: sequence.nextNumber })
        : null;
  const valid = !prefixProblem && !paddingProblem && !nextProblem;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    setErrors({});
    setProblem(null);
    try {
      const saved = await update.mutateAsync({
        documentType: sequence.documentType,
        body: {
          prefix: prefix.trim(),
          padding: digits,
          nextNumber: nextNumber === sequence.nextNumber ? null : nextNumber,
        },
      });
      toast.success(t('settings.numbering.saved', { document, example: saved.example }));
      onClose();
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.cancelled) return;
      if (apiError.fields) setErrors(apiError.fields);
      setProblem(apiError.message);
    }
  };

  return (
    <Dialog
      title={t('settings.numbering.dialogTitle', { document })}
      description={t('settings.numbering.dialogBody')}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={update.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            busy={update.isPending}
            disabled={!valid}
          >
            {t('settings.form.save')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="space-y-4">
        {problem ? (
          <Notice tone="strike" live="alert">
            {problem}
          </Notice>
        ) : null}
        <Field
          label={t('settings.numbering.columns.prefix')}
          hint={t('settings.numbering.prefixHint', { token: YEAR_TOKEN })}
          errors={prefixProblem ? [prefixProblem] : errors.prefix}
        >
          <Input
            value={prefix}
            onChange={setPrefix}
            maxLength={PREFIX_MAX_LENGTH + 10}
            autoComplete="off"
            className="sm:max-w-56"
          />
        </Field>
        <div className="grid grid-cols-2 gap-x-5">
          <Field
            label={t('settings.numbering.columns.digits')}
            hint={t('settings.numbering.digitsHint')}
            errors={paddingProblem ? [paddingProblem] : errors.padding}
          >
            <Input value={padding} onChange={setPadding} inputMode="numeric" autoComplete="off" />
          </Field>
          <Field
            label={t('settings.numbering.nextNumber')}
            hint={t('settings.numbering.nextHint', { number: sequence.nextNumber })}
            errors={nextProblem ? [nextProblem] : errors.nextNumber}
          >
            <Input value={next} onChange={setNext} inputMode="numeric" autoComplete="off" />
          </Field>
        </div>
        <p
          className="border-t border-rule-subtle pt-4 text-sm text-graphite-600"
          aria-live="polite"
        >
          {valid ? (
            <>
              {t('settings.numbering.preview')}{' '}
              <span className="font-medium text-ink tabular-nums">
                {formatDocumentNumber(prefix.trim(), digits, nextNumber, year)}
              </span>
            </>
          ) : (
            t('settings.numbering.previewPending')
          )}
        </p>
      </form>
    </Dialog>
  );
}
