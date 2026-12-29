import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderOptions } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { HostContext, SINGLE_CLINIC_HOST, type HostDto } from '@/app/host';
import { ToastProvider } from '@/components/ui/toast';
import { AuthContext, type AuthContextValue } from '@/hooks/useAuth';
import type { MeDto } from '@/types/auth';
import { meetsRequirement } from '@/types/permissions';
import { makeUser } from './fixtures';

/** A fixed session for component tests — no bootstrap, no network. */
export function fakeAuth(
  user: MeDto | null = makeUser(),
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  const granted = new Set(user?.permissions ?? []);
  return {
    user,
    status: user ? 'authenticated' : 'anonymous',
    login: async () => user ?? makeUser(),
    enterSupport: async () => user ?? makeUser(),
    logout: async () => undefined,
    can: (permission) => user !== null && meetsRequirement(granted, permission),
    refreshMe: async () => user ?? makeUser(),
    applySession: () => undefined,
    changePassword: async () => user ?? makeUser(),
    ...overrides,
  };
}

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
}

interface ProviderOptions {
  auth?: AuthContextValue;
  /** What the server says about itself, where a test needs it to differ from one plain clinic. */
  host?: Partial<HostDto>;
  queryClient?: QueryClient;
}

export function TestProviders({
  children,
  auth = fakeAuth(),
  host,
  queryClient,
}: ProviderOptions & { children: React.ReactNode }) {
  const [client] = React.useState(() => queryClient ?? createTestQueryClient());
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <HostContext.Provider value={{ ...SINGLE_CLINIC_HOST, ...host }}>
          <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
        </HostContext.Provider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

/** Renders `ui` inside the app's providers (fake session) — no router. */
export function renderWithProviders(
  ui: React.ReactElement,
  options: ProviderOptions & Omit<RenderOptions, 'wrapper'> = {},
) {
  const { auth, host, queryClient, ...rest } = options;
  return render(ui, {
    wrapper: ({ children }) => (
      <TestProviders
        {...(auth ? { auth } : {})}
        {...(host ? { host } : {})}
        {...(queryClient ? { queryClient } : {})}
      >
        {children}
      </TestProviders>
    ),
    ...rest,
  });
}

/** Renders a route tree in a memory data router, inside the providers. */
export function renderRoutes(
  routes: RouteObject[],
  { initialEntries = ['/'], ...options }: ProviderOptions & { initialEntries?: string[] } = {},
) {
  const router = createMemoryRouter(routes, { initialEntries });
  const utils = render(
    <TestProviders
      {...(options.auth ? { auth: options.auth } : {})}
      {...(options.host ? { host: options.host } : {})}
      {...(options.queryClient ? { queryClient: options.queryClient } : {})}
    >
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return { router, ...utils };
}
