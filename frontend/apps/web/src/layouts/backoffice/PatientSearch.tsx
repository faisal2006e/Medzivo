import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Icon } from '@/components/ui/Icon';
import { SelectPanel } from '@/components/ui/select/SelectPanel';
import { useOptionSource } from '@/components/ui/select/useOptionSource';
import { PATIENT_LOOKUP } from '@/features/clinical/branches';
import { useAuth } from '@/hooks/useAuth';
import { routePath } from '@/routes/access';
import type { SelectOption } from '@/types/lookup';
import { P } from '@/types/permissions';

/** Typing in one of these is typing, not a shortcut. */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

/**
 * From anywhere: a name, a phone number or a record number, straight to the patient.
 * A field somebody types in, with what was found under it. Ctrl+K, or a slash when
 * nothing is being typed, puts the cursor here.
 */
export function PatientSearch({ startHere = false }: { startHere?: boolean }) {
  const { can } = useAuth();
  return can(P.Patient.View) ? <SearchField startHere={startHere} /> : null;
}

function SearchField({ startHere }: { startHere: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const listId = useId();
  const optionId = useCallback((index: number) => `${listId}-opt-${index}`, [listId]);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const source = useOptionSource({
    open,
    query,
    ...PATIENT_LOOKUP,
    minSearchLength: 0,
    debounceMs: 250,
    pageSize: 50,
    selectedValues: [],
  });
  const { items } = source;

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const find = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
      const slash = event.key === '/' && !isTyping(event.target);
      if (!find && !slash) return;
      // Hidden (a phone's closed drawer) or behind a dialog: the shortcut is not ours to take.
      if (!inputRef.current?.offsetParent || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      inputRef.current.focus();
      inputRef.current.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!boxRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Enter opens the first person found, so the cursor starts there with every new result.
  const firstKey = items[0]?.value ?? '';
  const [startedOn, setStartedOn] = useState(firstKey);
  if (startedOn !== firstKey) {
    setStartedOn(firstKey);
    setActive(firstKey ? 0 : -1);
  }

  const choose = (option: SelectOption) => {
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
    void navigate(routePath('patientView', { id: Number(option.value) }));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return setOpen(true);
      const next = active + (event.key === 'ArrowDown' ? 1 : -1);
      setActive(Math.max(0, Math.min(items.length - 1, next)));
      if (next >= items.length - 1 && source.hasMore) source.loadMore();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = items[active];
      // While the answer to the last letters is on its way, the list is still the old one.
      if (open && option && source.status !== 'loading') choose(option);
    } else if (event.key === 'Escape' && (open || query)) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery('');
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={boxRef} className="relative">
      <Icon
        name="search"
        className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-graphite-500"
      />
      <input
        ref={inputRef}
        // The drawer that opened to search puts the cursor here.
        data-autofocus={startHere ? '' : undefined}
        type="text"
        role="combobox"
        aria-label={t('topbar.search')}
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        aria-keyshortcuts="Control+K"
        autoComplete="off"
        spellCheck={false}
        placeholder={t('topbar.searchPlaceholder')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="peer h-8 w-full rounded-md border border-field bg-surface ps-8 pe-14 text-sm text-ink outline-none placeholder:text-graphite-500 hover:border-graphite-400 focus:border-pen-600 focus:ring-2 focus:ring-pen-200 pointer-coarse:h-11 pointer-coarse:pe-3 pointer-coarse:text-md"
      />
      <kbd
        aria-hidden
        className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 font-sans text-2xs text-graphite-500 peer-focus:hidden pointer-coarse:hidden"
      >
        {t('topbar.searchKey')}
      </kbd>
      {open ? (
        <SelectPanel
          anchorRef={boxRef}
          panelRef={panelRef}
          searchRef={inputRef}
          listRef={listRef}
          listId={listId}
          optionId={optionId}
          size="md"
          panelMinWidth={340}
          withSearch={false}
          keepFocus
          query={query}
          onQueryChange={setQuery}
          source={source}
          active={active}
          onActiveChange={setActive}
          isSelected={() => false}
          onChoose={choose}
          onKeyDown={onKeyDown}
          minSearchLength={0}
          label={t('topbar.search')}
        />
      ) : null}
    </div>
  );
}
