import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { DEFAULT_REGIONAL } from '@/utils/format';

/**
 * One MSW server for the whole suite; each test adds the handlers it needs with
 * `server.use`. The few below answer every test that does not: the sign-in page
 * asks who the business is before anyone signs in.
 */
export const server = setupServer(
  http.get(apiPath('/public/regional'), () =>
    ok({ businessName: 'Riverside Clinic', regional: DEFAULT_REGIONAL }),
  ),
  // One clinic per installation, unless a test says the address is something else.
  http.get(apiPath('/public/host'), () =>
    ok({ mode: 'single', kind: 'clinic', baseDomain: null, clinic: null, authenticator: true }),
  ),
);

/** A path under the API, matched on any origin (jsdom's is http://localhost:3000). */
export function apiPath(path: string): string {
  return `*/api${path.startsWith('/') ? path : `/${path}`}`;
}

/** A success envelope. */
export function ok<T>(response: T, status = 200) {
  return HttpResponse.json(
    { isSuccess: true, statusCode: status, message: '', response, errors: null },
    { status },
  );
}

/** A failure envelope. */
export function fail(
  status: number,
  code: string,
  message: string,
  extra: {
    fields?: Record<string, string[]>;
    traceId?: string;
    meta?: Record<string, unknown>;
  } = {},
) {
  return HttpResponse.json(
    {
      isSuccess: false,
      statusCode: status,
      message,
      response: null,
      errors: { code, ...extra },
    },
    { status },
  );
}
