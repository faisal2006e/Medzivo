import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Icon } from '@/components/ui/Icon';
import type { EmailBlock } from '../types';

/**
 * One block of the email on a line: what it is, the start of what it says, and behind it what can be
 * set. It is dragged by its line, never by its settings, so the text in them can still be selected.
 * Without a mouse it moves from its menu, or with Alt and an arrow key on its line.
 */
export function BlockRow({
  id,
  block,
  open,
  first,
  last,
  mayChange,
  target,
  onToggle,
  onMove,
  onRemove,
  onGrab,
  onOver,
  onDrop,
  children,
}: {
  /** The id of its line, so the page can put the focus on it. */
  id: string;
  block: EmailBlock;
  open: boolean;
  first: boolean;
  last: boolean;
  mayChange: boolean;
  /** Something is held over it, and would land above it. */
  target: boolean;
  onToggle: () => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onGrab: () => void;
  onOver: () => void;
  onDrop: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const settingsId = useId();
  const name = t(`email.designer.names.${block.kind}`);
  const says = block.text ?? '';

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <li
      className="relative"
      onDragOver={(event) => {
        event.preventDefault();
        onOver();
      }}
      onDrop={onDrop}
    >
      {target ? <DropLine /> : null}
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div draggable={mayChange} onDragStart={onGrab} className="flex items-center gap-x-3 py-1.5">
        <button
          type="button"
          id={id}
          aria-expanded={open}
          aria-controls={open ? settingsId : undefined}
          aria-keyshortcuts={mayChange ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
          onClick={onToggle}
          onKeyDown={(event) => {
            if (!mayChange || !event.altKey) return;
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            if (event.key === 'ArrowUp' ? !first : !last) onMove(event.key === 'ArrowUp' ? -1 : 1);
          }}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 text-start text-sm hover:text-pen-700 pointer-coarse:min-h-10"
        >
          <Icon
            name={open ? 'chevronDown' : 'chevronRight'}
            size={16}
            className="shrink-0 text-graphite-500"
          />
          {/* The space is for whoever hears the two read as one name. */}
          <span className="shrink-0 font-medium">{name}</span>{' '}
          {says === '' ? null : <span className="truncate text-graphite-600">{says}</span>}
        </button>
        {mayChange ? (
          <ActionMenu
            label={t('email.designer.blockActions', { name })}
            items={[
              {
                key: 'up',
                label: t('email.designer.moveUp'),
                disabled: first,
                onSelect: () => onMove(-1),
              },
              {
                key: 'down',
                label: t('email.designer.moveDown'),
                disabled: last,
                onSelect: () => onMove(1),
              },
              {
                key: 'remove',
                label: t('email.designer.removeBlock'),
                danger: true,
                separated: true,
                onSelect: onRemove,
              },
            ]}
          />
        ) : null}
      </div>
      {open ? (
        <div id={settingsId} className="ps-5.5 pt-1 pb-4">
          {children}
        </div>
      ) : null}
    </li>
  );
}

/** Where a held block would land. */
export function DropLine() {
  return <span aria-hidden="true" className="absolute inset-x-0 -top-px h-0.5 bg-pen-600" />;
}
