import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost, errorMessage } from '@/api/client';
import { API } from '@/api/endpoints';
import { ConflictNotice, FormActions } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Input, Textarea } from '@/components/ui/Input';
import { PageHeader } from '@/components/ui/PageHeader';
import { Segmented } from '@/components/ui/Segmented';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/toast';
import { pageHtml } from '@/features/printing/pageHtml';
import { printHtml } from '@/features/printing/printHtml';
import { ROUTES } from '@/routes/access';
import { currentLanguage } from '@/features/printing/language';
import { useUnsavedChanges } from '@/tabs/hooks';
import type { PadElementDto, PadPictureDto } from '@/types/api';
import { same } from '@/utils/same';
import {
  ALIGNS,
  BARCODE_FIELDS,
  element as newElement,
  fitBody,
  fitElement,
  FONTS,
  LAYOUTS,
  MAX_ELEMENTS,
  MAX_SIDE,
  MM_TO_PX,
  MIN_SIDE,
  PAPERS,
  round,
  SAMPLE,
  SAMPLE_RX,
  SIDE_MM,
  TEXT_FIELDS,
  type PadDraft,
} from '../pad';
import { elementName, PadCanvas, type Picked } from './PadCanvas';

/** `fit`: as wide as the place there is, on a phone or a tablet. */
const ZOOMS = ['fit', '0.6', '0.8', '1', '1.5'] as const;
const PAPER_CUSTOM = 'custom';

/**
 * A doctor's letter pad, drawn by hand: the letterhead, the patient's line, the signature, and the
 * area everything the doctor writes goes in. Things already printed on the paper can be marked as
 * such — shown here and on screen, left out when a page is printed.
 *
 * One bench that fills the screen: what can be added above the paper, the paper, and beside it the
 * settings of what is picked — or of the pad itself, when nothing is.
 */
export function PadDesigner({
  title,
  pad,
  logo,
  saving,
  refusals,
  onLoadLatest,
  onSave,
  onCancel,
}: {
  title: string;
  pad: PadDraft;
  logo: string | null;
  saving: boolean;
  /** Each time saving is refused, the notice says so again and takes the focus. */
  refusals: number;
  /** Set when somebody else saved this pad first: lets go of what was drawn and reads it again. */
  onLoadLatest: (() => unknown) | null;
  onSave: (pad: PadDraft) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [draft, setDraft] = useState(pad);
  const [picked, setPicked] = useState<Picked>(null);
  const [chosenZoom, setZoom] = useState<(typeof ZOOMS)[number] | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const box = frame.current;
    if (!box || typeof ResizeObserver === 'undefined') return undefined;
    // The outer width: a scroll bar that comes and goes must not change the size of the paper.
    const observer = new ResizeObserver(() => setRoom(box.offsetWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  // Less its margins and a scroll bar. Never larger than life: that is what the other steps are for.
  const fit = room > 0 ? Math.min(1, Math.max(0.2, (room - 40) / (draft.widthMm * MM_TO_PX))) : 0.8;
  const zoom = chosenZoom ?? (fit >= 0.8 ? '0.8' : 'fit');
  const [uploading, setUploading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [leaving, setLeaving] = useState(false);
  const changed = !same(draft, pad);
  const nameless = draft.name.trim() === '';
  useUnsavedChanges(changed);
  const chosen = typeof picked === 'number' ? (draft.elements[picked] ?? null) : null;

  const change = (index: number, over: Partial<PadElementDto>) =>
    setDraft((all) => ({
      ...all,
      elements: all.elements.map((one, at) => (at === index ? fitElement({ ...one, ...over }, all) : one)),
    }));
  const changeBody = (over: Partial<PadDraft['body']>) =>
    setDraft((all) => ({ ...all, body: fitBody({ ...all.body, ...over }, all) }));

  const add = (over: Partial<PadElementDto>) => {
    if (draft.elements.length >= MAX_ELEMENTS) {
      toast.warning(t('letterPads.form.full', { count: MAX_ELEMENTS }));
      return;
    }
    setPicked(draft.elements.length);
    setDraft((all) => ({ ...all, elements: [...all.elements, fitElement(newElement(over), all)] }));
  };

  const removePicked = () => {
    if (typeof picked !== 'number') return;
    setDraft((all) => ({ ...all, elements: all.elements.filter((_, at) => at !== picked) }));
    setPicked(null);
  };

  /** The paper's own size: everything is kept on whatever it becomes. */
  const resize = (size: { widthMm?: number; heightMm?: number }) =>
    setDraft((all) => {
      const sized = { ...all, ...size };
      return {
        ...sized,
        body: fitBody(sized.body, sized),
        elements: sized.elements.map((one) => fitElement(one, sized)),
      };
    });

  const upload = async (picture: File) => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', picture);
      const { reference } = await apiPost<PadPictureDto>(API.LETTER_PADS.PICTURES, form);
      if (chosen?.kind === 'image' && chosen.field === 'picture' && typeof picked === 'number')
        change(picked, { text: reference });
      else add({ kind: 'image', field: 'picture', text: reference, widthMm: 40, heightMm: 25 });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  const paper =
    PAPERS.find((one) => one.widthMm === draft.widthMm && one.heightMm === draft.heightMm)?.name ??
    PAPER_CUSTOM;

  const tryIt = () => {
    void printHtml(
      pageHtml(
        {
          kind: 'letter',
          title: SAMPLE.documentTitle!,
          watermark: null,
          pad: { ...draft, id: 0, isDefault: false, isActive: true, rowVersion: '' },
          tokens: SAMPLE,
          logoPath: logo ? logo.replace(/^\/media\//, '') : null,
          signatureUrl: null,
          sections: [{ heading: null, text: t('letterPads.sampleBody') }],
          rx: draft.body.layout === 'columns' ? SAMPLE_RX : null,
        },
        currentLanguage(),
      ),
    ).catch((error: unknown) => toast.error(errorMessage(error)));
  };

  /** A drawing takes long to make: it is not let go of on one click. */
  const leave = () => (changed ? setLeaving(true) : onCancel());
  const tool = (label: string, over: Partial<PadElementDto>) => (
    <Button size="sm" variant="ghost" onClick={() => add(over)}>
      {label}
    </Button>
  );

  return (
    <div className="flex flex-col gap-5 lg:h-full lg:min-h-128">
      <PageHeader
        // The list is this same page, so the way back is asked for as Cancel is.
        parent={{
          to: ROUTES.letterPads.path,
          label: t('nav.letterPads'),
          onClick: (event) => {
            event.preventDefault();
            leave();
          },
        }}
        title={title}
        subtitle={t('letterPads.designerSubtitle')}
        actions={
          <Button size="sm" onClick={tryIt}>
            {t('letterPads.form.tryIt')}
          </Button>
        }
      />
      {onLoadLatest ? <ConflictNotice key={refusals} onLoad={() => void onLoadLatest()} /> : null}
      <div className="overflow-hidden rounded-lg border border-rule bg-surface lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="flex min-w-0 flex-col lg:min-h-0">
          <fieldset aria-label={t('letterPads.form.add')} className="flex flex-wrap items-center gap-x-0.5 gap-y-1 border-b border-rule px-2 py-1.5 pointer-coarse:flex-nowrap pointer-coarse:overflow-x-auto pointer-coarse:[&>button]:shrink-0">
            <span aria-hidden className="ps-2 pe-1 text-sm text-graphite-500">
              {t('letterPads.form.add')}
            </span>
            {tool(t('letterPads.kinds.text'), { field: 'text', text: t('letterPads.form.newWords') })}
            {tool(t('letterPads.form.addField'), { field: 'patientName' })}
            {tool(t('letterPads.images.logo'), { kind: 'image', field: 'logo', widthMm: 35, heightMm: 20 })}
            {tool(t('letterPads.images.signature'), { kind: 'image', field: 'signature', widthMm: 50, heightMm: 15, align: 'center' })}
            <Button size="sm" variant="ghost" busy={uploading} onClick={() => file.current?.click()}>
              {t('letterPads.images.picture')}
            </Button>
            {tool(t('letterPads.kinds.line'), { kind: 'line', field: '', widthMm: 100, heightMm: 0.5 })}
            {tool(t('letterPads.kinds.box'), { kind: 'box', field: '', widthMm: 80, heightMm: 30 })}
            {tool(t('letterPads.kinds.barcode'), { kind: 'barcode', field: 'patientCode', widthMm: 45, heightMm: 10 })}
            <input
              ref={file}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-label={t('letterPads.images.picture')}
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const picture = event.target.files?.[0];
                event.target.value = '';
                if (picture) void upload(picture);
              }}
            />
          </fieldset>
          <div
            ref={frame}
            className="max-h-[45dvh] flex-1 overflow-auto bg-graphite-200 lg:max-h-none lg:min-h-0"
          >
            <div className="flex w-max min-w-full justify-center px-3 py-6">
              <PadCanvas
                pad={draft}
                logo={logo}
                zoom={zoom === 'fit' ? fit : Number(zoom)}
                picked={picked}
                onPick={setPicked}
                onBox={(what, box) => (what === 'body' ? changeBody(box) : change(what, box))}
                className="ring-1 ring-graphite-300"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-rule px-4 py-2">
            <p className="text-xs text-graphite-500 pointer-coarse:hidden">
              {t('letterPads.form.canvasHint')}
            </p>
            <Segmented
              label={t('letterPads.form.zoom')}
              options={ZOOMS.map((step) => ({
                value: step,
                label: step === 'fit' ? t('letterPads.form.fit') : `${Number(step) * 100}%`,
              }))}
              value={zoom}
              onChange={setZoom}
            />
          </div>
        </div>

        <div className="space-y-4 border-t border-rule p-5 lg:min-h-0 lg:overflow-y-auto lg:border-s lg:border-t-0">
          {picked === null ? null : (
            <button
              type="button"
              onClick={() => setPicked(null)}
              className="-ms-1 mb-2 inline-flex cursor-pointer items-center gap-1 text-sm text-graphite-600 hover:text-ink"
            >
              <Icon name="chevronLeft" size={14} className="rtl:rotate-180" />
              {t('letterPads.form.toPad')}
            </button>
          )}
          {picked === 'body' ? (
            <>
              <div>
                <h2 className="text-base font-semibold text-ink">{t('letterPads.form.body')}</h2>
                <p className="mt-1 text-sm text-graphite-500">{t('letterPads.form.bodyHint')}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {size(t('letterPads.form.xMm'), draft.body.xMm, (xMm) => changeBody({ xMm }))}
                {size(t('letterPads.form.yMm'), draft.body.yMm, (yMm) => changeBody({ yMm }))}
                {size(t('letterPads.form.wMm'), draft.body.widthMm, (widthMm) => changeBody({ widthMm }))}
                {size(t('letterPads.form.hMm'), draft.body.heightMm, (heightMm) => changeBody({ heightMm }))}
                {size(t('letterPads.form.fontPt'), draft.body.fontPt, (fontPt) => changeBody({ fontPt: Math.min(24, Math.max(6, fontPt)) }))}
                <Field label={t('letterPads.form.font')}>
                  <Select
                    value={draft.body.font}
                    options={FONTS.map((font) => ({ value: font, label: t(`letterPads.fonts.${font}`) }))}
                    onChange={(font) => changeBody({ font })}
                    searchable={false}
                  />
                </Field>
              </div>
              <Field label={t('letterPads.form.layout')}>
                <Select
                  value={draft.body.layout ?? 'table'}
                  options={LAYOUTS.map((layout) => ({ value: layout, label: t(`letterPads.layouts.${layout}`) }))}
                  onChange={(layout) => changeBody({ layout })}
                  searchable={false}
                />
              </Field>
              {draft.body.layout === 'columns' ? size(t('letterPads.form.sideMm'), draft.body.sideMm ?? SIDE_MM, (sideMm) => changeBody({ sideMm })) : null}
              <Checkbox checked={draft.body.urdu ?? false} label={t('letterPads.form.urdu')} hint={t('letterPads.form.urduHint')} onChange={(urdu) => changeBody({ urdu })} />
            </>
          ) : chosen === null || typeof picked !== 'number' ? (
            <>
              <div>
                <h2 className="text-base font-semibold text-ink">{t('letterPads.form.pad')}</h2>
                <p className="mt-1 text-sm text-graphite-500">{t('letterPads.form.padHint')}</p>
              </div>
              <Field label={t('letterPads.form.name')} required>
                <Input value={draft.name} maxLength={100} onChange={(name) => setDraft((all) => ({ ...all, name }))} />
              </Field>
              <Field label={t('letterPads.form.paper')}>
                <Select
                  value={paper}
                  options={[
                    ...PAPERS.map((one) => ({ value: one.name, label: one.name })),
                    { value: PAPER_CUSTOM, label: t('letterPads.form.custom') },
                  ]}
                  searchable={false}
                  onChange={(name) => {
                    const one = PAPERS.find((entry) => entry.name === name);
                    if (one) resize({ widthMm: one.widthMm, heightMm: one.heightMm });
                  }}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                {(['widthMm', 'heightMm'] as const).map((side) => (
                  <PaperSide key={side} label={t(`letterPads.form.${side}`)} value={draft[side]} onValue={(value) => resize({ [side]: value })} />
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="truncate text-base font-semibold text-ink">{elementName(chosen)}</h2>
                <Button size="sm" variant="ghost" onClick={removePicked}>
                  {t('common.remove')}
                </Button>
              </div>
              {chosen.kind === 'text' ? (
                <>
                  <Field label={t('letterPads.form.shows')}>
                    <Select
                      value={chosen.field}
                      options={TEXT_FIELDS.map((field) => ({ value: field, label: t(`letterPads.fields.${field}`) }))}
                      onChange={(field) => change(picked, { field })}
                    />
                  </Field>
                  <Field
                    label={chosen.field === 'text' ? t('letterPads.form.words') : t('letterPads.form.prefix')}
                    hint={chosen.field === 'text' ? undefined : t('letterPads.form.prefixHint')}
                  >
                    <Textarea rows={3} maxLength={1000} value={chosen.text ?? ''} onChange={(text) => change(picked, { text: text || null })} />
                  </Field>
                </>
              ) : null}
              {chosen.kind === 'barcode' ? (
                <Field label={t('letterPads.form.shows')}>
                  <Select
                    value={chosen.field}
                    options={BARCODE_FIELDS.map((field) => ({ value: field, label: t(`letterPads.fields.${field}`) }))}
                    onChange={(field) => change(picked, { field })}
                    searchable={false}
                  />
                </Field>
              ) : null}
              {chosen.kind === 'image' && chosen.field === 'picture' ? (
                <Button size="sm" busy={uploading} onClick={() => file.current?.click()}>
                  {t('letterPads.form.replacePicture')}
                </Button>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                {size(t('letterPads.form.xMm'), chosen.xMm, (xMm) => change(picked, { xMm }))}
                {size(t('letterPads.form.yMm'), chosen.yMm, (yMm) => change(picked, { yMm }))}
                {size(t('letterPads.form.wMm'), chosen.widthMm, (widthMm) => change(picked, { widthMm }))}
                {size(t('letterPads.form.hMm'), chosen.heightMm, (heightMm) => change(picked, { heightMm }), 0.1)}
                {chosen.kind === 'text'
                  ? size(t('letterPads.form.fontPt'), chosen.fontPt, (fontPt) => change(picked, { fontPt: Math.min(96, Math.max(4, fontPt)) }))
                  : null}
                {chosen.kind === 'text' || chosen.kind === 'image' ? (
                  <Field label={t('letterPads.form.align')}>
                    <Select
                      value={chosen.align}
                      options={ALIGNS.map((align) => ({ value: align, label: t(`letterPads.aligns.${align}`) }))}
                      onChange={(align) => change(picked, { align })}
                      searchable={false}
                    />
                  </Field>
                ) : null}
                {chosen.kind === 'text' || chosen.kind === 'line' || chosen.kind === 'box' ? (
                  <Field label={t('letterPads.form.color')}>
                    <Input type="color" value={chosen.color} onChange={(color) => change(picked, { color })} className="p-1" />
                  </Field>
                ) : null}
              </div>
              {chosen.kind === 'text' ? (
                <div className="flex gap-4">
                  <Checkbox label={t('letterPads.form.bold')} checked={chosen.bold} onChange={(bold) => change(picked, { bold })} />
                  <Checkbox label={t('letterPads.form.italic')} checked={chosen.italic} onChange={(italic) => change(picked, { italic })} />
                </div>
              ) : null}
              <Checkbox
                label={t('letterPads.form.preprinted')}
                hint={t('letterPads.form.preprintedHint')}
                checked={chosen.preprinted ?? false}
                onChange={(preprinted) => change(picked, { preprinted })}
              />
            </>
          )}
        </div>
      </div>
      <FormActions
        state={saving ? 'saving' : changed ? 'unsaved' : null}
        note={nameless ? t('letterPads.form.nameHint') : undefined}
      >
        <Button onClick={leave}>{t('common.cancel')}</Button>
        <Button
          data-save
          variant="primary"
          busy={saving}
          disabled={nameless}
          onClick={() => onSave({ ...draft, name: draft.name.trim() })}
        >
          {t('common.save')}
        </Button>
      </FormActions>
      {leaving ? (
        <ConfirmDialog
          title={t('letterPads.discardTitle')}
          description={t('letterPads.discardBody')}
          confirmLabel={t('tabs.discard')}
          dismissLabel={t('dialog.keepEditing')}
          onConfirm={onCancel}
          onClose={() => setLeaving(false)}
        />
      ) : null}
    </div>
  );
}

/** The paper's width or height. Applied when it is finished, so typing "210" never squeezes the pad to 2 mm. */
function PaperSide({ label, value, onValue }: { label: string; value: number; onValue: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const done = () => {
    if (typed === null) return;
    const number = round(Number(typed));
    if (Number.isFinite(number) && number > 0) onValue(Math.min(MAX_SIDE, Math.max(MIN_SIDE, number)));
    setTyped(null);
  };
  return (
    <Field label={label}>
      <Input
        type="number"
        inputMode="decimal"
        min={MIN_SIDE}
        max={MAX_SIDE}
        step={0.1}
        value={typed ?? String(value)}
        onChange={setTyped}
        onBlur={done}
        onKeyDown={(event) => {
          // Ctrl+S saves without leaving the field, and what is typed in it is to be saved too.
          if (event.key === 'Enter' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')) done();
        }}
      />
    </Field>
  );
}

/** A measure on the pad, in the unit its label says. */
const size = (label: string, value: number, onValue: (value: number) => void, step = 0.5) => (
  <Field label={label}>
    <Input
      type="number"
      inputMode="decimal"
      min={0}
      step={step}
      value={String(value)}
      onChange={(text) => onValue(round(Number(text) || 0))}
    />
  </Field>
);
