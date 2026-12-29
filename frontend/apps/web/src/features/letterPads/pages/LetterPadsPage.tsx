import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiPost, apiPut, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { mediaUrl } from '@/features/printing/pageHtml';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { LetterPadDto, SaveLetterPadRequest } from '@/types/api';
import { ErrorCode } from '@/types/envelope';
import { useLetterPads } from '../api';
import { PadCanvas } from '../components/PadCanvas';
import { PadDesigner } from '../components/PadDesigner';
import { startingPad, type PadDraft } from '../pad';

const draftOf = (pad: LetterPadDto): PadDraft => ({
  name: pad.name,
  widthMm: pad.widthMm,
  heightMm: pad.heightMm,
  body: pad.body,
  elements: pad.elements,
});

/** What the designer is open on: a pad, a copy of one, or a new one. */
type Editing = { id: number | null; rowVersion: string | null; draft: PadDraft } | null;

/**
 * `/setup/letter-pads` (Catalog.LetterPads) — the letter pads prescriptions, letters and reports are
 * printed on. Each is shown as the page it is; a doctor may have one of their own (on the doctors
 * list), and everyone else's work goes on the default.
 */
export default function LetterPadsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const client = useQueryClient();
  const { user } = useAuth();
  const pads = useLetterPads();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<LetterPadDto | null>(null);
  const [busy, setBusy] = useState(false);
  /** How often somebody else's version stood in the way of saving this one. */
  const [refusals, setRefusals] = useState(0);
  const logoPath = user?.settings.business.logoPath;
  const logo = logoPath ? mediaUrl(logoPath) : null;

  const act = async (work: () => Promise<unknown>, said: string) => {
    setBusy(true);
    try {
      await work();
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.letterPads.all }),
        client.invalidateQueries({ queryKey: queryKeys.print.all }),
      ]);
      toast.success(said);
      return true;
    } catch (error) {
      if (editing && toApiError(error).code === ErrorCode.ConcurrencyConflict) setRefusals((count) => count + 1);
      else report(error);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const design = (pad: LetterPadDto) => setEditing({ id: pad.id, rowVersion: pad.rowVersion, draft: draftOf(pad) });

  if (editing)
    return (
      <PadDesigner
        // The latest version of a pad is another drawing: the bench starts again on it.
        key={editing.rowVersion ?? 'new'}
        title={editing.id === null ? t('letterPads.new') : editing.draft.name}
        pad={editing.draft}
        logo={logo}
        saving={busy}
        refusals={refusals}
        onLoadLatest={
          refusals > 0
            ? async () => {
                const latest = await pads.refetch();
                if (!latest.isSuccess) return report(latest.error);
                setRefusals(0);
                const pad = latest.data.find((one) => one.id === editing.id);
                if (pad) design(pad);
                else setEditing(null);
              }
            : null
        }
        onCancel={() => {
          setRefusals(0);
          setEditing(null);
        }}
        onSave={(pad) => {
          const body: SaveLetterPadRequest = { ...pad, rowVersion: editing.rowVersion };
          void act(
            () =>
              editing.id === null
                ? apiPost(API.LETTER_PADS.LIST, body)
                : apiPut(API.LETTER_PADS.DETAIL(editing.id), body),
            t('letterPads.saved'),
          ).then((done) => (done ? setEditing(null) : undefined));
        }}
      />
    );

  const fresh = () =>
    setEditing({
      id: null,
      rowVersion: null,
      draft: startingPad({
        patient: t('letterPads.starting.patient'),
        date: t('letterPads.starting.date'),
        age: t('letterPads.starting.age'),
      }),
    });
  const duplicate = (pad: LetterPadDto) =>
    setEditing({
      id: null,
      rowVersion: null,
      draft: { ...draftOf(pad), name: t('letterPads.copyOf', { name: pad.name }).slice(0, 100) },
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('letterPads.title')}
        subtitle={t('letterPads.subtitle')}
        actions={
          <Button size="sm" variant="primary" icon="plus" onClick={fresh}>
            {t('letterPads.new')}
          </Button>
        }
      />
      {pads.isError ? (
        <ErrorState error={pads.error} onRetry={() => void pads.refetch()} retrying={pads.isFetching} />
      ) : !pads.data ? (
        <div className="flex flex-wrap gap-10" aria-hidden>
          <Skeleton className="h-85 w-60" />
          <Skeleton className="h-85 w-60" />
        </div>
      ) : pads.data.length === 0 ? (
        <EmptyState title={t('letterPads.empty')} body={t('letterPads.emptyBody')} />
      ) : (
        // Each pad as the sheet of paper it is, standing on one line, with its name under it.
        <ul className="flex flex-wrap gap-x-10 gap-y-8">
          {pads.data.map((pad) => (
            <li key={pad.id} className="group relative flex w-60 flex-col justify-end">
              <PadCanvas
                pad={pad}
                logo={logo}
                zoom={Math.min(63 / pad.widthMm, 89 / pad.heightMm)}
                className="ring-1 ring-rule-strong group-hover:ring-graphite-500"
              />
              <div className="mt-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {/* The whole sheet answers to the name: one button, as large as the page it opens. */}
                  <button
                    type="button"
                    onClick={() => design(pad)}
                    className="max-w-full cursor-pointer truncate text-start text-base font-medium text-ink before:absolute before:inset-0 group-hover:text-pen-700"
                  >
                    {pad.name}
                  </button>
                  <p className="text-xs text-graphite-500">
                    {t('letterPads.size', { width: pad.widthMm, height: pad.heightMm })}
                    {pad.isDefault ? ` · ${t('common.default')}` : ''}
                  </p>
                </div>
                <div className="relative -me-1.5 -mt-1">
                  <ActionMenu
                    label={t('patients.more', { name: pad.name })}
                    items={[
                      { key: 'design', label: t('letterPads.design'), onSelect: () => design(pad) },
                      { key: 'duplicate', label: t('letterPads.duplicate'), onSelect: () => duplicate(pad) },
                      ...(pad.isDefault
                        ? []
                        : [
                            {
                              key: 'default',
                              label: t('letterPads.makeDefault'),
                              disabled: busy,
                              onSelect: () => void act(() => apiPost(API.LETTER_PADS.DEFAULT(pad.id)), t('letterPads.madeDefault', { name: pad.name })),
                            },
                            { key: 'delete', label: t('common.delete'), danger: true, separated: true, onSelect: () => setDeleting(pad) },
                          ]),
                    ]}
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {deleting ? (
        <ConfirmDialog
          title={t('letterPads.deleteTitle', { name: deleting.name })}
          description={t('letterPads.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() =>
            void act(() => apiDelete(API.LETTER_PADS.DETAIL(deleting.id)), t('letterPads.deleted', { name: deleting.name })).then(() => setDeleting(null))
          }
        />
      ) : null}
    </div>
  );
}
