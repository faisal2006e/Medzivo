import { useTranslation } from 'react-i18next';
import { IconButton } from '@/components/ui/Button';
import { useTabs } from './TabsContext';

/** The screens with something typed and not saved, but for the one on the screen now. */
function useUnsaved() {
  const { tabs, activeId, dirtyIds } = useTabs();
  return tabs.filter((tab) => dirtyIds.has(tab.id) && tab.id !== activeId);
}

/** The phone's menu button. A dot on it says that something left open is waiting to be saved. */
export function MenuButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const count = useUnsaved().length;
  return (
    <span className="relative">
      <IconButton
        icon="menu"
        label={count > 0 ? t('nav.openMenuUnsaved', { count }) : t('nav.openMenu')}
        onClick={onClick}
      />
      {count > 0 ? (
        <span
          aria-hidden
          className="pointer-events-none absolute end-1.5 top-1.5 size-2 rounded-full bg-flag-500 ring-2 ring-frame md:hidden"
        />
      ) : null}
    </span>
  );
}

/**
 * A phone has no row of tabs, where a dot shows what is not saved yet. What was left with something
 * typed in it is listed over the menu: to go back to, or to let go of (which asks first).
 */
export function UnsavedScreens({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const { open, requestClose } = useTabs();
  const unsaved = useUnsaved();
  if (unsaved.length === 0) return null;
  return (
    <section aria-label={t('tabs.notSaved')} className="mb-3 border-b border-rule pb-2 md:hidden">
      <h2 className="px-3 py-1 text-xs font-medium text-flag-800">{t('tabs.notSaved')}</h2>
      <ul>
        {unsaved.map((tab) => {
          const name = tab.label ?? t(tab.title);
          return (
            <li key={tab.id} className="flex items-center">
              <button
                type="button"
                onClick={() => {
                  open(tab.id);
                  onOpen();
                }}
                className="min-h-10 min-w-0 flex-1 truncate rounded-md px-3 text-start text-sm text-ink hover:bg-graphite-100"
              >
                {name}
              </button>
              <IconButton
                icon="close"
                size="sm"
                label={t('tabs.closeTab', { title: name })}
                onClick={() => requestClose(tab.id)}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
