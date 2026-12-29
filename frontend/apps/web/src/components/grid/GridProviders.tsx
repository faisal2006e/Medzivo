import React, { useMemo } from 'react';
import { GridAdapterProvider } from '@medicore/data-grid';
// The subpath, not the barrel: the barrel puts jsPDF and SheetJS in the eager graph.
import { ExportNotificationProvider } from '@medicore/data-export/notification';
import { translateKey } from '@/i18n';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useFormat } from '@/utils/format';
import { createGridAdapters } from './adapters';

/**
 * Supplies the ported grid and export packages with everything app-specific.
 * Inside the toast provider, because the adapters report through it, and
 * inside the session, because it is remounted per signed-in user.
 */
export function GridProviders({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  const { user } = useAuth();
  // New adapters when the business changes how it writes things (Settings →
  // Language & region): every grid — the ones in background tabs too —
  // re-renders its cells with the new formats. The session's routine
  // refreshes keep the same formatter, so they re-render nothing.
  const format = useFormat();
  const adapters = useMemo(
    () => createGridAdapters({ toast: toast.show, t: translateKey, format: () => format }),
    [toast, format],
  );

  // The grid's column-access cache lives in its provider, and a remount is
  // what empties it (packages/PORTING.md §1). Keyed on the user, so one
  // person's column rules — and export notices — never reach the next person
  // to sign in on a shared computer. A refreshed session or a password change
  // keeps the same user, so it keeps the cache.
  const sessionKey = user ? `user:${user.id}` : 'anonymous';

  return (
    <React.Fragment key={sessionKey}>
      <ExportNotificationProvider>
        <GridAdapterProvider adapters={adapters}>{children}</GridAdapterProvider>
      </ExportNotificationProvider>
    </React.Fragment>
  );
}
