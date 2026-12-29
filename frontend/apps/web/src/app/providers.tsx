import React, { lazy, Suspense, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { GridProviders } from '@/components/grid/GridProviders';
import { ToastProvider } from '@/components/ui/toast';
import { AuthProvider } from '@/hooks/useAuth';
import { createQueryClient } from './queryClient';

const ReactQueryDevtools = import.meta.env.DEV
  ? lazy(() =>
      import('@tanstack/react-query-devtools').then((module) => ({
        default: module.ReactQueryDevtools,
      })),
    )
  : null;

/**
 * The providers, outermost first: server state, toasts, the session (which
 * clears the query cache on sign-out), then the grid adapters (which report
 * through the toasts). The router sits inside all of them.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <GridProviders>{children}</GridProviders>
        </AuthProvider>
      </ToastProvider>
      {ReactQueryDevtools ? (
        <Suspense fallback={null}>
          <ReactQueryDevtools initialIsOpen={false} buttonPosition="top-right" />
        </Suspense>
      ) : null}
    </QueryClientProvider>
  );
}
