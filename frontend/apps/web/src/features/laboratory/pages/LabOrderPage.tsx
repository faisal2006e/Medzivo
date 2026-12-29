import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { apiGet, apiPost, apiPut, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { blankToNull, FormActions } from '@/components/form';
import type { ActionMenuItem } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog } from '@/features/clinical/FieldsDialog';
import { GiveToPatient } from '@/features/clinical/GiveToPatient';
import { PatientPageHeader } from '@/features/clinical/PatientPageHeader';
import { About, FinalDialog } from '@/features/clinical/RecordQuestion';
import { Sheet, SheetPart, SheetSignature } from '@/features/clinical/Sheet';
import { StatusBadge } from '@/features/clinical/StatusBadge';
import { TextBlock } from '@/features/clinical/TextBlock';
import { useConflict } from '@/features/clinical/useConflict';
import { useRecordDraft } from '@/features/clinical/useRecordDraft';
import { DocumentDialog } from '@/features/documents/DocumentDialog';
import { usePrint } from '@/features/printing/usePrint';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES, routePath } from '@/routes/access';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import type { EnterResultsRequest, LabItemDto, LabOrderDto } from '@/types/api';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { flagOf, ResultsTable, type ResultLine } from '../components/ResultsTable';
import { TrendDialog } from '../components/TrendDialog';

/** `/laboratory/:id` (Lab.View): one request, from the sample to the report the patient gets (spec §8). */
export default function LabOrderPage() {
  const { t } = useTranslation();
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const query = useQuery({
    queryKey: queryKeys.labOrders.detail(valid ? id : 0),
    queryFn: ({ signal }) => apiGet<LabOrderDto>(API.LAB_ORDERS.DETAIL(id), undefined, signal),
    enabled: valid,
  });
  if (!valid) return <NotFoundPage />;
  if (query.isPending) return <Loading />;
  // A later reading that fails takes nothing from the page: the results being typed would go with it.
  if (!query.data)
    return (
      <>
        {/* The way back stays, whatever went wrong. */}
        <PageHeader parent={{ to: ROUTES.labOrders.path, label: t('nav.labOrders') }} title={t('labOrders.one')} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </>
    );
  return <Order key={query.data.id} order={query.data} />;
}

/** The page's own shape while it loads: the patient, the sheet with the tests, the column beside it. */
function Loading() {
  return (
    <div aria-hidden>
      <div className="mt-6 flex gap-4">
        <Skeleton className="size-14 rounded-full" />
        <div className="space-y-2.5 pt-1">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
      <div className="mt-8 grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_14rem]">
        <Skeleton className="h-80" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}

const resultsOf = (order: LabOrderDto): { lines: Record<number, ResultLine> } => ({
  lines: Object.fromEntries(order.items.map((item) => [item.id, { result: item.result ?? '', notes: item.resultNotes ?? '' }])),
});

function Order({ order }: { order: LabOrderDto }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const { can } = useAuth();
  const invalidate = useInvalidateClinical();
  const { print, printing } = usePrint();
  const { draft, dirty, version, change, settle, take } = useRecordDraft(order, resultsOf, () => resultsOf(order));
  const { refused, notice: conflict } = useConflict(queryKeys.labOrders.detail(order.id), take);
  const [busy, setBusy] = useState(false);
  const [doing, setDoing] = useState<'collect' | 'cancel' | 'document' | 'verify' | null>(null);
  const [trend, setTrend] = useState<LabItemDto | null>(null);
  const noteId = useId();
  useTabTitle(`${order.number} · ${order.patientName}`);

  const process = can(P.Lab.Process);
  const collecting = process && (order.status === 'requested' || order.status === 'scheduled');
  const entering = process && ['sampleCollected', 'inProgress', 'resultEntered'].includes(order.status);
  const verifier = order.status === 'resultEntered' && can(P.Lab.Verify);
  const releasing = order.status === 'verified' && can(P.Lab.Release);
  const done = order.status === 'verified' || order.status === 'released';
  const open = !done && order.status !== 'cancelled';
  const cancellable = open && can(P.Lab.Request);
  useUnsavedChanges(entering && dirty);

  const set = (next: LabOrderDto) => {
    client.setQueryData(queryKeys.labOrders.detail(order.id), next);
    void invalidate();
  };
  const work = async (call: () => Promise<LabOrderDto>, said: string) => {
    setBusy(true);
    try {
      set(await call());
      toast.success(said);
      setDoing(null);
    } catch (error) {
      if (toApiError(error).code === ErrorCode.ConcurrencyConflict) {
        refused();
        setDoing(null);
      } else report(error);
    } finally {
      setBusy(false);
    }
  };
  const act = (action: string, said: string, body?: unknown) =>
    work(() => apiPost<LabOrderDto>(API.LAB_ORDERS.ACTION(order.id, action), body), said);
  const enter = () =>
    work(async () => {
      const sent = draft;
      const body: EnterResultsRequest = {
        results: order.items.map((item) => ({
          itemId: item.id,
          result: blankToNull(sent.lines[item.id]?.result ?? ''),
          notes: blankToNull(sent.lines[item.id]?.notes ?? ''),
        })),
        rowVersion: version!,
      };
      const next = await apiPut<LabOrderDto>(API.LAB_ORDERS.RESULTS(order.id), body);
      settle(sent, next.rowVersion);
      return next;
    }, t('labOrders.resultsSaved'));
  const write = (item: LabItemDto, over: Partial<ResultLine>) =>
    change({ lines: { ...draft.lines, [item.id]: { ...draft.lines[item.id]!, ...over } } });

  const more: ActionMenuItem[] = [
    ...(can(P.Document.Upload) && order.status !== 'cancelled'
      ? [{ key: 'attach', label: t('labOrders.attach'), onSelect: () => setDoing('document') }]
      : []),
    ...(cancellable
      ? [{ key: 'cancel', label: t('labOrders.cancel'), danger: true, separated: true, onSelect: () => setDoing('cancel') }]
      : []),
  ];

  const outOfRange = order.items.filter((item) => flagOf(item, draft.lines[item.id], entering)).length;
  // Why a button is off, or what saving does, said beside the buttons. Whoever saves results is who
  // entered them, to the server, and may not verify them: better said before than found out after.
  const note = verifier
    ? order.enteredByMe
      ? t(dirty ? 'labOrders.saveBeforeSendBack' : 'labOrders.secondPerson')
      : dirty
        ? t('labOrders.saveFirst')
        : null
    : entering && !dirty && order.enteredAt === null
      ? t('labOrders.resultsHint')
      : null;

  return (
    <div className="space-y-5">
      <PatientPageHeader
        parent={{ to: ROUTES.labOrders.path, label: t('nav.labOrders') }}
        patientId={order.patientId}
        name={order.patientName}
        badge={<StatusBadge of="labOrders" status={order.status} />}
        menu={{ of: order.number, items: more }}
        actions={
          <>
            <Button size="sm" busy={printing} onClick={() => void print(done ? 'labReport' : 'labRequest', order.id)}>
              {t(done ? 'labOrders.printReport' : 'labOrders.printRequest')}
            </Button>
            {/* Results once given stay given: the badge says so, and there is nothing to take back. */}
            {releasing ? (
              <GiveToPatient of="results" patient={order.patientName} record={order.number} given={false} primary onAct={act} />
            ) : null}
          </>
        }
      />
      {conflict}
      {order.cancelReason ? (
        <Notice tone="strike" title={t('labOrders.statuses.cancelled')}>
          {order.cancelReason}
        </Notice>
      ) : null}

      <div className="grid gap-x-8 gap-y-8 xl:grid-cols-[minmax(0,1fr)_14rem] xl:items-start">
        <div className="min-w-0 space-y-4" data-results>
          <Sheet
            heading={
              <>
                {order.isUrgent ? (
                  // Said strongly while somebody is waiting for it, a plain fact once it is done.
                  <>
                    <span className={open ? 'font-semibold text-ink' : ''}>{t('labOrders.urgent')}</span>
                    {' · '}
                  </>
                ) : null}
                {[order.number, order.doctorName, order.laboratory].filter(Boolean).join(' · ')}
                {order.encounterId !== null && can(P.Clinical.View) ? (
                  <>
                    {' · '}
                    <Link className="text-pen-700 underline-offset-2 hover:underline pointer-coarse:-my-2.5 pointer-coarse:inline-block pointer-coarse:py-2.5" to={routePath('encounterView', { id: order.encounterId })}>
                      {t('prescriptions.openVisit')}
                    </Link>
                  </>
                ) : null}
              </>
            }
            actions={
              outOfRange > 0 ? (
                <p className="text-sm font-semibold text-strike-700">{t('labOrders.countOutOfRange', { count: outOfRange })}</p>
              ) : null
            }
          >
            {order.notes ? (
              <SheetPart label={t('labOrders.notesFrom', { name: order.doctorName })}>
                <TextBlock>{order.notes}</TextBlock>
              </SheetPart>
            ) : null}
            <section aria-label={t('labOrders.results')} className="border-t border-rule">
              <ResultsTable items={order.items} lines={draft.lines} entering={entering} onWrite={write} onTrend={setTrend} />
            </section>
            {order.verifiedAt ? (
              <SheetSignature>
                <p className="font-medium text-ink">
                  {t('labOrders.verifiedBy', { name: order.verifiedBy ?? '', when: format.dateTime(order.verifiedAt) })}
                </p>
                {order.releasedAt ? <p>{t('encounters.givenOn', { when: format.dateTime(order.releasedAt) })}</p> : null}
              </SheetSignature>
            ) : null}
          </Sheet>
          {collecting || entering || verifier ? (
            <FormActions
              state={entering ? (busy ? 'saving' : dirty ? 'unsaved' : 'saved') : null}
              note={note && !busy ? <span id={noteId}>{note}</span> : undefined}
            >
              {process && order.status === 'sampleCollected' ? (
                <Button busy={busy} onClick={() => void act('start', t('labOrders.started'))}>
                  {t('labOrders.start')}
                </Button>
              ) : null}
              {verifier ? (
                <Button
                  disabled={busy || dirty}
                  aria-describedby={dirty ? noteId : undefined}
                  onClick={() => void act('reject', t('labOrders.rejected'))}
                >
                  {t('labOrders.reject')}
                </Button>
              ) : null}
              {entering ? (
                <Button
                  data-save
                  variant={verifier && !dirty ? 'secondary' : 'primary'}
                  busy={busy}
                  disabled={!dirty}
                  onClick={() => void enter()}
                >
                  {t('labOrders.saveResults')}
                </Button>
              ) : null}
              {verifier ? (
                <Button
                  variant={dirty || order.enteredByMe ? 'secondary' : 'primary'}
                  disabled={busy || dirty || order.enteredByMe}
                  aria-describedby={note ? noteId : undefined}
                  onClick={() => setDoing('verify')}
                >
                  {t('labOrders.verify')}
                </Button>
              ) : null}
              {collecting ? (
                <Button variant="primary" onClick={() => setDoing('collect')}>
                  {t('labOrders.collect')}
                </Button>
              ) : null}
            </FormActions>
          ) : null}
        </div>
        <Progress order={order} />
      </div>

      {doing === 'document' ? <DocumentDialog patientId={order.patientId} encounterId={order.encounterId} labOrderId={order.id} onClose={() => setDoing(null)} /> : null}
      {doing === 'collect' ? (
        <FieldsDialog
          title={t('labOrders.collect')}
          submitLabel={t('labOrders.statuses.sampleCollected')}
          fields={[{ name: 'sampleInfo', label: t('labOrders.sampleInfo'), hint: t('labOrders.sampleHint'), kind: 'long', max: 500 }]}
          values={{ sampleInfo: '' }}
          onClose={() => setDoing(null)}
          onSubmit={async (values) => {
            set(await apiPost<LabOrderDto>(API.LAB_ORDERS.ACTION(order.id, 'collect'), { sampleInfo: blankToNull(values.sampleInfo) }));
            setDoing(null);
          }}
        />
      ) : null}
      {doing === 'verify' ? (
        <FinalDialog
          of="results"
          patient={order.patientName}
          record={[order.number, outOfRange > 0 ? t('labOrders.countOutOfRange', { count: outOfRange }) : null].filter(Boolean).join(' · ')}
          pending={busy}
          onClose={() => setDoing(null)}
          onConfirm={() => void act('verify', t('labOrders.verified'))}
        />
      ) : null}
      {doing === 'cancel' ? (
        <ReasonDialog
          title={t('labOrders.cancelTitle')}
          description={<About patient={order.patientName} record={order.number} />}
          label={t('fields.reason')}
          confirmLabel={t('labOrders.cancel')}
          dismissLabel={t('labOrders.keep')}
          destructive
          pending={busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => setDoing(null)}
          onConfirm={(reason) => void act('cancel', t('labOrders.cancelled'), { reason })}
        />
      ) : null}
      {trend ? <TrendDialog patientId={order.patientId} item={trend} onClose={() => setTrend(null)} /> : null}
    </div>
  );
}

/** What has happened to the request so far, the latest in ink. For looking up, so it stays quiet. */
function Progress({ order }: { order: LabOrderDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can } = useAuth();
  const titleId = useId();
  const steps = (
    [
      [t('labOrders.requestedAt'), order.requestedAt, null],
      [t('labOrders.scheduledFor'), order.scheduledFor, null],
      [t('labOrders.collectedAt'), order.collectedAt, order.sampleInfo],
      [t('labOrders.enteredAt'), order.enteredAt, order.enteredBy],
      [t('labOrders.verifiedAt'), order.verifiedAt, order.verifiedBy],
      [t('labOrders.releasedAt'), order.releasedAt, null],
    ] as [string, string | null, string | null][]
  ).filter(([, at]) => at !== null);
  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="text-base font-semibold text-ink xl:pt-3">
        {t('labOrders.progress')}
      </h2>
      <ol className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-3 xl:grid-cols-1">
        {steps.map(([label, at, detail], index) => (
          <li key={label} className="text-sm">
            <p className={index === steps.length - 1 ? 'font-medium text-ink' : 'text-graphite-700'}>{label}</p>
            <p className="text-xs text-graphite-500">{format.dateTime(at)}</p>
            {detail ? <p className="text-xs break-words text-graphite-500">{detail}</p> : null}
          </li>
        ))}
      </ol>
      {can(P.Document.View) ? (
        <Link
          className="mt-4 inline-block text-sm text-pen-700 hover:underline pointer-coarse:mt-1.5 pointer-coarse:-mb-2.5 pointer-coarse:py-2.5"
          to={`${ROUTES.documents.path}?patientId=${order.patientId}`}
        >
          {t('labOrders.openDocuments')}
        </Link>
      ) : null}
    </section>
  );
}
