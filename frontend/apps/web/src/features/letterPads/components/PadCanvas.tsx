import {
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/ui/Icon';
import { elementHtml, FONTS } from '@/features/printing/pageHtml';
import { t } from '@/i18n';
import type { PadElementDto } from '@/types/api';
import { MM_TO_PX, round, SAMPLE, SIDE_MM, type PadDraft } from '../pad';

/** What is picked: a thing on the pad by its place, or the area the document is written in. */
export type Picked = number | 'body' | null;

export interface PadCanvasProps {
  pad: PadDraft;
  logo: string | null;
  /** 1 shows the page at its real size on an ordinary screen. */
  zoom: number;
  picked?: Picked;
  onPick?: (picked: Picked) => void;
  onBox?: (picked: number | 'body', box: { xMm?: number; yMm?: number; widthMm?: number; heightMm?: number }) => void;
  className?: string;
}

/**
 * A letter pad, drawn with the very code that prints it (`elementHtml`), at any size. With `onPick`
 * it is the designer's canvas: things are picked up and moved, pulled larger by their corner, or
 * nudged with the arrow keys — in millimetres, because that is what the paper is.
 */
export function PadCanvas({ pad, logo, zoom, picked = null, onPick, onBox, className = '' }: PadCanvasProps) {
  const { t } = useTranslation();
  const editable = onPick !== undefined && onBox !== undefined;
  const scale = zoom * MM_TO_PX;
  const drag = useRef<{
    what: number | 'body';
    resize: boolean;
    clientX: number;
    clientY: number;
    box: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  } | null>(null);

  const boxOf = (what: number | 'body') => (what === 'body' ? pad.body : pad.elements[what]!);

  const start = (event: ReactPointerEvent, what: number | 'body', resize: boolean) => {
    if (!editable || event.button !== 0) return;
    // A finger scrolls the paper too: the first tap picks a thing, and only what is picked is moved.
    if (event.pointerType === 'touch' && picked !== what) return;
    event.stopPropagation();
    onPick(what);
    drag.current = { what, resize, clientX: event.clientX, clientY: event.clientY, box: { ...boxOf(what) } };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent) => {
    const held = drag.current;
    if (!held || !editable) return;
    const dx = (event.clientX - held.clientX) / scale;
    const dy = (event.clientY - held.clientY) / scale;
    onBox(
      held.what,
      held.resize
        ? { widthMm: round(held.box.widthMm + dx), heightMm: round(held.box.heightMm + dy) }
        : { xMm: round(held.box.xMm + dx), yMm: round(held.box.yMm + dy) },
    );
  };
  const end = () => {
    drag.current = null;
  };
  const nudge = (event: ReactKeyboardEvent, what: number | 'body') => {
    if (!editable) return;
    const step = event.shiftKey ? 5 : 0.5;
    const by = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key];
    if (!by) return;
    event.preventDefault();
    const box = boxOf(what);
    onBox(what, { xMm: round(box.xMm + by[0]!), yMm: round(box.yMm + by[1]!) });
  };
  const hold = (what: number | 'body', label: string) =>
    editable
      ? {
          role: 'button' as const,
          tabIndex: 0,
          'aria-label': label,
          'aria-pressed': picked === what,
          onPointerDown: (event: ReactPointerEvent) => start(event, what, false),
          onPointerMove: move,
          onPointerUp: end,
          onPointerCancel: end,
          onClick: () => onPick(what),
          onFocus: () => onPick(what),
          onKeyDown: (event: ReactKeyboardEvent) => nudge(event, what),
        }
      : {};
  const corner = (what: number | 'body') =>
    editable && picked === what ? (
      <span
        aria-hidden
        className="absolute -end-1.5 -bottom-1.5 size-3 cursor-nwse-resize touch-none rounded-sm border border-white bg-pen-600 pointer-coarse:before:absolute pointer-coarse:before:-inset-3.5 pointer-coarse:before:content-['']"
        onPointerDown={(event) => start(event, what, true)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
    ) : null;
  const place = (box: { xMm: number; yMm: number; widthMm: number; heightMm: number }) => ({
    left: box.xMm * scale,
    top: box.yMm * scale,
    width: box.widthMm * scale,
    height: box.heightMm * scale,
  });
  const ring = (what: number | 'body') =>
    editable
      ? `cursor-move outline-none ${
          picked === what
            ? 'touch-none ring-2 ring-pen-500'
            : 'touch-manipulation hover:ring-1 hover:ring-pen-300'
        }`
      : '';

  return (
    <div
      dir="ltr"
      className={`relative shrink-0 overflow-hidden bg-white select-none ${className}`}
      style={{ width: pad.widthMm * scale, height: pad.heightMm * scale, fontFamily: FONTS[pad.body.font] ?? FONTS.sans }}
    >
      {editable ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={t('letterPads.form.clearPicked')}
          className="absolute inset-0 cursor-default"
          onClick={() => onPick(null)}
        />
      ) : null}
      <div
        {...hold('body', t('letterPads.form.body'))}
        className={`absolute rounded-sm border border-dashed border-graphite-300 ${ring('body')}`}
        style={place(pad.body)}
      >
        <SampleBody pad={pad} zoom={zoom} />
        {corner('body')}
      </div>
      {pad.elements.map((element, index) => (
        <div
          // Things on a pad have no identity of their own: their place in the drawing is who they are.
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          {...hold(index, elementName(element))}
          // A line is a hair high: what takes hold of it is higher than what is drawn.
          className={`absolute ${ring(index)} ${
            editable && element.kind === 'line'
              ? "before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] pointer-coarse:before:-inset-y-3"
              : ''
          }`}
          style={place(element)}
        >
          <Drawn element={element} logo={logo} zoom={zoom} />
          {corner(index)}
        </div>
      ))}
    </div>
  );
}

export function elementName(element: PadElementDto): string {
  if (element.kind === 'text')
    return element.field === 'text'
      ? element.text || t('letterPads.fields.text')
      : t(`letterPads.fields.${element.field as 'date'}`);
  if (element.kind === 'image') return t(`letterPads.images.${element.field as 'logo'}`);
  if (element.kind === 'barcode') return t('letterPads.kinds.barcode');
  return t(`letterPads.kinds.${element.kind as 'line'}`);
}

/** Drawn at the size it prints, then scaled: type and lines keep their proportions at any zoom. */
function Drawn({ element, logo, zoom }: { element: PadElementDto; logo: string | null; zoom: number }) {
  const { t } = useTranslation();
  const missing =
    element.kind === 'image' &&
    (element.field === 'signature' || (element.field === 'logo' && !logo) || (element.field === 'picture' && !element.text));
  if (missing)
    return (
      <div className="flex size-full items-center justify-center gap-1 overflow-hidden border border-dashed border-graphite-300 bg-graphite-50 text-2xs text-graphite-500">
        <Icon name={element.field === 'signature' ? 'signature' : 'image'} size={12} />
        {/* In the small picture on the list there is no room for words. */}
        {zoom >= 0.5 ? t(`letterPads.images.${element.field as 'logo'}`) : null}
      </div>
    );
  return (
    <div
      className="pointer-events-none absolute start-0 top-0 origin-top-left"
      style={{ transform: `scale(${zoom})`, width: element.widthMm * MM_TO_PX, height: element.heightMm * MM_TO_PX }}
      // Every value in it is escaped or checked by elementHtml.
      dangerouslySetInnerHTML={{
        __html: elementHtml({ ...element, xMm: 0, yMm: 0 }, SAMPLE, { logo, signature: null }, true),
      }}
    />
  );
}

/** A few lines in the pad's own type, so its size can be judged. */
function SampleBody({ pad, zoom }: { pad: PadDraft; zoom: number }) {
  const { t } = useTranslation();
  const side = pad.body.layout === 'columns' ? (pad.body.sideMm ?? SIDE_MM) * MM_TO_PX : null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute start-0 top-0 origin-top-left overflow-hidden whitespace-pre-line text-graphite-400"
      style={{
        transform: `scale(${zoom})`,
        width: pad.body.widthMm * MM_TO_PX,
        height: pad.body.heightMm * MM_TO_PX,
        fontSize: `${pad.body.fontPt}pt`,
        lineHeight: 1.45,
        fontFamily: FONTS[pad.body.font] ?? FONTS.sans,
      }}
    >
      {side === null ? null : <span className="absolute inset-y-0 border-l border-graphite-300" style={{ left: side }} />}
      <span className="block" style={side === null ? undefined : { marginLeft: side + 16 }}>
        {t('letterPads.sampleBody')}
      </span>
    </div>
  );
}
