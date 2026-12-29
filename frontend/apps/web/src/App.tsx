import React, { Component, lazy, Suspense, useEffect, useState } from 'react';
import { toApiError } from '@/api/client';
import {
  fetchHost,
  HostContext,
  isClosed,
  SINGLE_CLINIC_HOST,
  type HostDto,
} from '@/app/host';
import { ClosedClinicPage, FinderPage, HostErrorPage, UnknownHostPage } from '@/app/HostPages';
import { ClinicApp } from '@/app/ClinicApp';
import { FullPageSpinner } from '@/layouts/FullPageStatus';
import { CrashPage } from '@/routes/RouteErrorPage';

// The admin portal is its own chunk: a clinic's browser never downloads it.
const PlatformApp = lazy(() => import('@/features/platform/PlatformApp'));
// And the patients' portal: a patient never downloads the staff app, nor the staff the portal.
const PortalApp = lazy(() => import('@/features/portal/PortalApp'));

// The public website, for whoever opens the bare domain.
const PublicSite = lazy(() => import('@/features/public/PublicSite'));

type HostState = { status: 'loading' } | { status: 'ready'; host: HostDto } | { status: 'error' };

/**
 * The address decides the app (docs/20 §1): a clinic's address runs the clinic's app, `admin.` the
 * admin portal, `app.` the clinic finder, the bare domain the public website, `/portal` on a clinic's address its patients' pages; an address no
 * clinic has, or a closed clinic, says so. With one clinic per installation the answer is always "the clinic".
 */
export function App() {
  // A retry is a fresh start: a new gate, which asks again.
  const [attempt, setAttempt] = useState(0);
  return <HostGate key={attempt} onRetry={() => setAttempt((count) => count + 1)} />;
}

function HostGate({ onRetry }: { onRetry: () => void }) {
  const [state, setState] = useState<HostState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetchHost(controller.signal).then(
      (host) => {
        setState({ status: 'ready', host });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const apiError = toApiError(error);
        // An API from before there were many clinics does not know the question: it is one clinic.
        if (apiError.statusCode === 404) {
          setState({ status: 'ready', host: SINGLE_CLINIC_HOST });
          return;
        }
        setState({ status: 'error' });
      },
    );
    return () => controller.abort();
  }, []);

  if (state.status === 'loading') return <FullPageSpinner />;
  if (state.status === 'error') return <HostErrorPage onRetry={onRetry} />;

  const { host } = state;
  switch (host.kind) {
    case 'platform':
      return (
        <HostContext.Provider value={host}>
          <AppErrorBoundary>
            <Suspense fallback={<FullPageSpinner />}>
              <PlatformApp />
            </Suspense>
          </AppErrorBoundary>
        </HostContext.Provider>
      );
    case 'public':
      return (
        <HostContext.Provider value={host}>
          <AppErrorBoundary>
            <Suspense fallback={<FullPageSpinner />}>
              <PublicSite />
            </Suspense>
          </AppErrorBoundary>
        </HostContext.Provider>
      );
    case 'finder':
      return <FinderPage baseDomain={host.baseDomain ?? window.location.hostname} />;
    case 'unknown':
      return <UnknownHostPage baseDomain={host.baseDomain} />;
    default:
      return isClosed(host.clinic) ? (
        <ClosedClinicPage clinic={host.clinic!} baseDomain={host.baseDomain} />
      ) : (
        <HostContext.Provider value={host}>
          {/^\/portal(\/|$)/.test(window.location.pathname) ? (
            <AppErrorBoundary>
              <Suspense fallback={<FullPageSpinner />}>
                <PortalApp />
              </Suspense>
            </AppErrorBoundary>
          ) : (
            <ClinicApp />
          )}
        </HostContext.Provider>
      );
  }
}

/** Catches what no route tree can: the portal's chunk failing to load after a deployment. */
class AppErrorBoundary extends Component<{ children: React.ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Unknown error') };
  }

  override render() {
    return this.state.error ? <CrashPage error={this.state.error} /> : this.props.children;
  }
}
