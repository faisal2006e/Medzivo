import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/client';
import { formatBytes } from '@/api/files';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { CopyButton } from '@/components/ui/CopyButton';
import { DateField } from '@/components/ui/DateField';
import { DetailItem } from '@/components/ui/DetailItem';
import { Dialog } from '@/components/ui/Dialog';
import { Field, FormSection, type FieldControlProps } from '@/components/ui/Field';
import { Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Spinner } from '@/components/ui/Spinner';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useFormat } from '@/utils/format';
import { formatWholeMoney, type CurrencyFormat } from '@/utils/money';
import { fetchTransferSlip, useClaimTransfer } from '../api';
import type { BankAccountDto, PaymentClaimDto, PlanOfferDto, PaymentClaimStatus } from '../types';

const STATUS_TONES: Record<PaymentClaimStatus, Tone> = {
  waiting: 'flag',
  accepted: 'mark',
  refused: 'neutral',
};

const STATUS_LABELS = {
  waiting: 'settings.subscription.transfer.status.waiting',
  accepted: 'settings.subscription.transfer.status.accepted',
  refused: 'settings.subscription.transfer.status.refused',
} as const;

/** What a picture or a PDF may weigh, the same as a receipt on an expense. */
const MAX_SLIP_BYTES = 5 * 1024 * 1024;

/** A transfer pays for one month at least and a year at most. */
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

/**
 * Paying Medzivo by bank transfer: where to send the money, and telling Medzivo you
 * have. Nothing here charges anything: Medzivo checks its own statement, and what it finds is what
 * moves the plan and the dates.
 */
export function BankTransfer({
  account,
  plans,
  currentPlanId,
  billing,
  mayChange,
}: {
  account: BankAccountDto;
  plans: PlanOfferDto[];
  currentPlanId: number;
  billing: CurrencyFormat;
  mayChange: boolean;
}) {
  const { t } = useTranslation();
  const [saying, setSaying] = useState(false);

  return (
    <FormSection
      title={t('settings.subscription.transfer.title')}
      hint={t('settings.subscription.transfer.subtitle')}
      cols={1}
    >
      <dl className="grid gap-x-5 gap-y-5 @lg:grid-cols-2">
        <DetailItem label={t('settings.subscription.transfer.accountName')}>
          {account.accountName}
        </DetailItem>
        <DetailItem label={t('settings.subscription.transfer.bankName')}>
          {account.bankName}
        </DetailItem>
        <DetailItem label={t('settings.subscription.transfer.accountNumber')} wide>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="font-medium break-all tabular-nums">{account.accountNumber}</span>
            <CopyButton
              value={account.accountNumber}
              name={t('settings.subscription.transfer.accountNumber')}
            />
          </span>
        </DetailItem>
        {account.instructions ? (
          <DetailItem label={t('settings.subscription.transfer.instructions')} wide>
            <span className="whitespace-pre-line">{account.instructions}</span>
          </DetailItem>
        ) : null}
      </dl>
      {mayChange ? (
        <Button variant="primary" onClick={() => setSaying(true)}>
          {t('settings.subscription.transfer.iHavePaid')}
        </Button>
      ) : null}
      {saying ? (
        <ClaimDialog
          account={account}
          plans={plans}
          currentPlanId={currentPlanId}
          billing={billing}
          onClose={() => setSaying(false)}
        />
      ) : null}
    </FormSection>
  );
}

/** What the clinic has said it sent, newest first, and what Medzivo found. */
export function Transfers({
  transfers,
  billing,
}: {
  transfers: PaymentClaimDto[];
  billing: CurrencyFormat;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [showing, setShowing] = useState<PaymentClaimDto | null>(null);
  const waiting = transfers.filter((claim) => claim.status === 'waiting').length;

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t('settings.subscription.transfer.listTitle')}
        hint={
          waiting > 0
            ? t('settings.subscription.transfer.waitingNote', { count: waiting })
            : undefined
        }
        divided
      />
      <Table label={t('settings.subscription.transfer.listTitle')}>
        <thead>
          <tr>
            <Th>{t('settings.subscription.transfer.paidOn')}</Th>
            <Th className="hidden sm:table-cell">{t('settings.subscription.transfer.paysFor')}</Th>
            <Th end className="hidden sm:table-cell">
              {t('settings.subscription.transfer.amount')}
            </Th>
            <Th className="hidden sm:table-cell">{t('common.status')}</Th>
            <Th className="hidden md:table-cell">{t('settings.subscription.answer')}</Th>
            <Th>
              <span className="sr-only">{t('settings.subscription.transfer.viewSlip')}</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {transfers.map((claim) => {
            const paysFor = t('settings.subscription.transfer.forPlan', {
              plan: claim.planName,
              count: claim.months,
            });
            const amount = formatWholeMoney(claim.amount, billing);
            const status = (
              <StatusDot tone={STATUS_TONES[claim.status]}>
                {t(STATUS_LABELS[claim.status])}
              </StatusDot>
            );
            return (
              <tr key={claim.id} className="last:[&_td]:border-b-0">
                <Td className="tabular-nums">
                  {format.date(claim.paidOn)}
                  {/* On a phone the row says the rest of itself here. */}
                  <span className="block sm:hidden">
                    {amount}
                    <span className="block text-graphite-600">{paysFor}</span>
                    {status}
                  </span>
                  {claim.decision ? (
                    <span className="block text-graphite-600 md:hidden">{claim.decision}</span>
                  ) : null}
                </Td>
                <Td className="hidden whitespace-nowrap sm:table-cell">{paysFor}</Td>
                <Td end className="hidden whitespace-nowrap sm:table-cell">
                  {amount}
                </Td>
                <Td className="hidden sm:table-cell">{status}</Td>
                <Td className="hidden text-graphite-600 md:table-cell">{claim.decision}</Td>
                <Td end>
                  <Button
                    size="sm"
                    variant="quiet"
                    className="-my-1.5 -me-3 pointer-coarse:-my-2.5"
                    onClick={() => setShowing(claim)}
                  >
                    {t('settings.subscription.transfer.viewSlip')}
                  </Button>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {showing ? <SlipPreview claim={showing} onClose={() => setShowing(null)} /> : null}
    </Card>
  );
}

/** The fields of a claim the server may say something about. */
type ClaimField = 'planId' | 'paidOn' | 'reference' | 'file';
const CLAIM_FIELDS: ReadonlySet<string> = new Set<ClaimField>([
  'planId',
  'paidOn',
  'reference',
  'file',
]);

/** Saying what was sent, with the slip. Plain fields: the clinic is copying off its own bank app. */
function ClaimDialog({
  account,
  plans,
  currentPlanId,
  billing,
  onClose,
}: {
  account: BankAccountDto;
  plans: PlanOfferDto[];
  currentPlanId: number;
  billing: CurrencyFormat;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const claim = useClaimTransfer();
  const formId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const today = format.today();
  const [planId, setPlanId] = useState(currentPlanId);
  const [months, setMonths] = useState(1);
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Partial<Record<ClaimField, string>>>({});
  const settled = (field: ClaimField) => setErrors((all) => ({ ...all, [field]: undefined }));
  // What is missing or was refused takes the focus, as on every other form.
  const form = useRef<HTMLFormElement>(null);
  const refused = useRef(false);
  useEffect(() => {
    if (!refused.current) return;
    refused.current = false;
    form.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')
      ?.focus();
  });

  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const due = useMemo(
    () => (plan ? formatWholeMoney((Number(plan.monthlyPrice) * months).toFixed(2), billing) : ''),
    [plan, months, billing],
  );

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (claim.isPending) return;
    const missing: Partial<Record<ClaimField, string>> = {};
    if (paidOn === '') missing.paidOn = t('validation.required');
    if (!file) missing.file = t('settings.subscription.transfer.slipRequired');
    else if (file.size > MAX_SLIP_BYTES)
      missing.file = t('settings.subscription.transfer.slipTooBig');
    refused.current = Object.keys(missing).length > 0;
    setErrors(missing);
    if (!file || Object.keys(missing).length > 0) return;

    try {
      await claim.mutateAsync({
        planId: plan?.id ?? planId,
        amount: (Number(plan?.monthlyPrice ?? 0) * months).toFixed(2),
        paidOn,
        months,
        reference: reference.trim() === '' ? null : reference.trim(),
        note: note.trim() === '' ? null : note.trim(),
        file,
      });
      toast.success(t('settings.subscription.transfer.told'));
      onClose();
    } catch (caught) {
      // What the server says about a field goes under it; anything else is said as a whole.
      report(caught, (error) => {
        const said = Object.entries(toApiError(error).fields ?? {});
        if (said.length === 0 || !said.every(([field]) => CLAIM_FIELDS.has(field))) return false;
        refused.current = true;
        setErrors(Object.fromEntries(said.map(([field, messages]) => [field, messages.join(' ')])));
        return true;
      });
    }
  };

  return (
    <Dialog
      title={t('settings.subscription.transfer.tellTitle')}
      description={t('settings.subscription.transfer.tellBody', {
        account: account.accountName,
        bank: account.bankName,
      })}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose} disabled={claim.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={claim.isPending}>
            {t('settings.subscription.transfer.tell')}
          </Button>
        </>
      }
    >
      <form
        ref={form}
        id={formId}
        noValidate
        onSubmit={(event) => void send(event)}
        className="grid gap-x-5 gap-y-4 sm:grid-cols-2"
      >
        <Field
          label={t('settings.subscription.plan')}
          required
          errors={errors.planId ? [errors.planId] : undefined}
        >
          <Select
            searchable={false}
            value={String(plan?.id ?? planId)}
            onChange={(value) => {
              setPlanId(Number(value));
              settled('planId');
            }}
            options={plans.map((offer) => ({
              value: String(offer.id),
              label: offer.name,
              hint: t('settings.subscription.perMonth', {
                amount: formatWholeMoney(offer.monthlyPrice, billing),
              }),
            }))}
          />
        </Field>
        <Field
          label={t('settings.subscription.transfer.months')}
          required
          hint={t('settings.subscription.transfer.due', { amount: due })}
        >
          <Select
            searchable={false}
            value={String(months)}
            onChange={(value) => setMonths(Number(value))}
            options={MONTHS.map((count) => ({
              value: String(count),
              label: t('settings.subscription.transfer.monthCount', { count }),
            }))}
          />
        </Field>
        <Field
          label={t('settings.subscription.transfer.paidOn')}
          required
          errors={errors.paidOn ? [errors.paidOn] : undefined}
        >
          <DateField
            value={paidOn}
            max={today}
            onChange={(value) => {
              setPaidOn(value);
              settled('paidOn');
            }}
          />
        </Field>
        <Field
          label={t('settings.subscription.transfer.reference')}
          errors={errors.reference ? [errors.reference] : undefined}
        >
          <Input value={reference} onChange={setReference} maxLength={100} autoComplete="off" />
        </Field>
        <input
          ref={picker}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label={t('settings.subscription.transfer.slip')}
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(event) => {
            const chosen = event.target.files?.[0] ?? null;
            setFile(chosen);
            setErrors((all) => ({
              ...all,
              file:
                chosen && chosen.size > MAX_SLIP_BYTES
                  ? t('settings.subscription.transfer.slipTooBig')
                  : undefined,
            }));
          }}
        />
        <Field
          label={t('settings.subscription.transfer.slip')}
          required
          wide
          hint={t('settings.subscription.transfer.slipHint')}
          errors={errors.file ? [errors.file] : undefined}
        >
          <ChosenSlip file={file} onChoose={() => picker.current?.click()} />
        </Field>
        <Field label={t('settings.subscription.noteLabel')} wide>
          <Textarea rows={2} maxLength={500} value={note} onChange={setNote} />
        </Field>
      </form>
    </Dialog>
  );
}

/** The button that asks for the slip, and beside it the one that was chosen. */
function ChosenSlip({
  file,
  onChoose,
  id,
  ...said
}: FieldControlProps & { file: File | null; onChoose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3">
      <Button
        id={id}
        onClick={onChoose}
        data-invalid={said['aria-invalid']}
        aria-describedby={said['aria-describedby']}
      >
        {t(
          file
            ? 'settings.subscription.transfer.changeFile'
            : 'settings.subscription.transfer.chooseFile',
        )}
      </Button>
      {file ? (
        <span className="min-w-0 text-sm text-graphite-600">
          <span className="font-medium break-all text-ink">{file.name}</span>{' '}
          {formatBytes(file.size)}
        </span>
      ) : null}
    </div>
  );
}

/** The clinic's own slip, read back through the API; it is not at a public address. */
function SlipPreview({ claim, onClose }: { claim: PaymentClaimDto; onClose: () => void }) {
  const { t } = useTranslation();
  const report = useErrorReporter();
  const [url, setUrl] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    let objectUrl: string | null = null;
    fetchTransferSlip(claim.id).then(
      (blob) => {
        if (gone) return;
        objectUrl = URL.createObjectURL(blob);
        setType(blob.type);
        setUrl(objectUrl);
      },
      (error: unknown) => {
        report(error);
        onClose();
      },
    );
    return () => {
      gone = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // Once per opening.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [claim.id]);

  return (
    <Dialog title={t('settings.subscription.transfer.slipTitle')} onClose={onClose} wide="xl">
      {url === null ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : type === 'application/pdf' ? (
        // Only real PDFs and images are ever stored, and the browser's viewer needs no sandbox.
        // oxlint-disable-next-line react/iframe-missing-sandbox
        <iframe
          title={t('settings.subscription.transfer.slipTitle')}
          src={url}
          className="h-[70vh] w-full rounded-md ring-1 ring-rule"
        />
      ) : (
        <img
          src={url}
          alt={t('settings.subscription.transfer.slipTitle')}
          className="mx-auto max-h-[70vh] rounded-md ring-1 ring-rule"
        />
      )}
    </Dialog>
  );
}
