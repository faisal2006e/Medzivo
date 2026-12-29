import { createContext, useContext, useEffect } from 'react';
import { useOptionalTabs } from './TabsContext';

/** The id of the tab a component renders in, or null outside the tab host. */
export const CurrentTabContext = createContext<string | null>(null);

export function useCurrentTab(): string | null {
  return useContext(CurrentTabContext);
}

/**
 * Names the page's tab once it knows what it shows. "Edit product" is all the
 * address says; three such tabs are three tabs to click through — "Cola 1.5L"
 * is not. A no-op outside the tab host.
 */
export function useTabTitle(title: string | null | undefined): void {
  const tabs = useOptionalTabs();
  const id = useCurrentTab();
  const setLabel = tabs?.setLabel;

  useEffect(() => {
    if (id && setLabel && title) setLabel(id, title);
  }, [id, title, setLabel]);
}

/**
 * Tells the tab strip this page has unsaved edits: the tab shows a dot, and
 * closing it asks before discarding. Every editable form should call it with
 * its dirty state. A no-op outside the tab host.
 *
 * @example useUnsavedChanges(form.formState.isDirty);
 */
export function useUnsavedChanges(dirty: boolean): void {
  const tabs = useOptionalTabs();
  const id = useCurrentTab();
  const setDirty = tabs?.setDirty;

  useEffect(() => {
    if (id && setDirty) setDirty(id, dirty);
  }, [id, dirty, setDirty]);

  // Cleared on unmount, separately: a closed tab must not leave a phantom "unsaved" behind.
  useEffect(
    () => () => {
      if (id && setDirty) setDirty(id, false);
    },
    [id, setDirty],
  );
}
