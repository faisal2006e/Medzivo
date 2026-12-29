import { http as mswHttp, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession } from '@/test/fixtures';
import type { SessionDto } from '@/types/auth';
import { apiPath, fail, ok, server } from '@/test/server';
import {
  ApiError,
  apiDelete,
  apiGet,
  apiPost,
  getAccessToken,
  REFRESH_LOCK_NAME,
  refreshSession,
  setAccessToken,
  setPasswordChangeRequiredHandler,
  setSessionHandler,
  setUnauthenticatedHandler,
} from './client';

/** A promise and the function that settles it. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** The slice of `LockManager.request` the client uses. */
type LockRequest = (
  name: string,
  options: unknown,
  callback: () => Promise<unknown>,
) => Promise<unknown>;

/** Counts calls to POST /api/auth/refresh and answers with a new session. */
function refreshHandler(options: { token?: string; fail?: boolean; delayMs?: number } = {}) {
  const calls = { count: 0 };
  server.use(
    mswHttp.post(apiPath('/auth/refresh'), async () => {
      calls.count += 1;
      if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      if (options.fail) return fail(401, 'SESSION_EXPIRED', 'Your session has expired.');
      return ok(makeSession({ accessToken: options.token ?? 'fresh-token' }));
    }),
  );
  return calls;
}

/** A protected endpoint that accepts only `Bearer fresh-token`, recording what it saw. */
function protectedEndpoint(path = '/users/7') {
  const seen: Array<string | null> = [];
  server.use(
    mswHttp.get(apiPath(path), ({ request }) => {
      const header = request.headers.get('Authorization');
      seen.push(header);
      if (header !== 'Bearer fresh-token') return fail(401, 'UNAUTHORIZED', 'Not signed in.');
      return ok({ id: 7, username: 'ayesha' });
    }),
  );
  return seen;
}

describe('api client', () => {
  beforeEach(() => {
    setAccessToken('stale-token');
  });

  afterEach(() => {
    setAccessToken(null);
    setUnauthenticatedHandler(null);
    setSessionHandler(null);
    setPasswordChangeRequiredHandler(null);
    vi.unstubAllGlobals();
  });

  describe('envelope', () => {
    it('unwraps the response payload and sends the bearer token', async () => {
      let authorization: string | null = null;
      server.use(
        mswHttp.get(apiPath('/roles/4'), ({ request }) => {
          authorization = request.headers.get('Authorization');
          return ok({ id: 4, name: 'Cashier' });
        }),
      );

      await expect(apiGet<{ id: number; name: string }>('/roles/4')).resolves.toEqual({
        id: 4,
        name: 'Cashier',
      });
      expect(authorization).toBe('Bearer stale-token');
    });

    it('resolves undefined for a 204 with no body', async () => {
      server.use(
        mswHttp.delete(apiPath('/users/7'), () => new HttpResponse(null, { status: 204 })),
      );
      await expect(apiDelete('/users/7')).resolves.toBeUndefined();
    });

    it('maps a failure envelope to an ApiError with code, fields, traceId and meta', async () => {
      server.use(
        mswHttp.post(apiPath('/users'), () =>
          fail(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', {
            fields: {
              username: ['Username is required.'],
              'permissionCodes[2]': ['Unknown permission.'],
            },
            traceId: '0HN6-TRACE',
            meta: { minLength: 8 },
          }),
        ),
      );

      const error = await apiPost('/users', {}).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        code: 'VALIDATION_ERROR',
        statusCode: 400,
        message: 'One or more fields are invalid.',
        fields: {
          username: ['Username is required.'],
          'permissionCodes[2]': ['Unknown permission.'],
        },
        traceId: '0HN6-TRACE',
        meta: { minLength: 8 },
      });
    });

    it('reports NETWORK when something other than the API answers', async () => {
      server.use(
        mswHttp.get(
          apiPath('/users/1'),
          () => new HttpResponse('<html>Not here</html>', { status: 404 }),
        ),
      );
      const error = (await apiGet('/users/1').catch((caught: unknown) => caught)) as ApiError;
      expect(error).toBeInstanceOf(ApiError);
      expect(error.code).toBe('NETWORK');
      expect(error.statusCode).toBe(404);
      expect(error.message).toMatch(/unexpected response \(HTTP 404\)/i);
    });

    it('reports NETWORK when the server cannot be reached — no answer, or a gateway 502', async () => {
      server.use(
        mswHttp.get(apiPath('/users/2'), () => HttpResponse.error()),
        mswHttp.get(apiPath('/users/3'), () => new HttpResponse('Bad gateway', { status: 502 })),
      );
      const offline = (await apiGet('/users/2').catch((caught: unknown) => caught)) as ApiError;
      expect(offline.code).toBe('NETWORK');
      expect(offline.statusCode).toBe(0);
      expect(offline.message).toMatch(/cannot be reached/i);

      const gateway = (await apiGet('/users/3').catch((caught: unknown) => caught)) as ApiError;
      expect(gateway.code).toBe('NETWORK');
      expect(gateway.statusCode).toBe(502);
      expect(gateway.message).toMatch(/cannot be reached/i);
    });
  });

  describe('refresh on 401', () => {
    it('refreshes once and retries the request with the new token', async () => {
      const refreshes = refreshHandler();
      const seen = protectedEndpoint();
      const onSession = vi.fn<(session: SessionDto) => void>();
      setSessionHandler(onSession);

      await expect(apiGet('/users/7')).resolves.toEqual({ id: 7, username: 'ayesha' });
      expect(refreshes.count).toBe(1);
      expect(seen).toEqual(['Bearer stale-token', 'Bearer fresh-token']);
      expect(getAccessToken()).toBe('fresh-token');
      expect(onSession).toHaveBeenCalledWith(
        expect.objectContaining({ accessToken: 'fresh-token' }),
      );
    });

    it('makes exactly ONE refresh call for two concurrent 401s', async () => {
      const refreshes = refreshHandler({ delayMs: 30 });
      protectedEndpoint('/users/7');
      server.use(
        mswHttp.get(apiPath('/roles/lookup'), ({ request }) =>
          request.headers.get('Authorization') === 'Bearer fresh-token'
            ? ok({ items: [], hasMore: false })
            : fail(401, 'UNAUTHORIZED', 'Not signed in.'),
        ),
      );

      const [user, roles] = await Promise.all([apiGet('/users/7'), apiGet('/roles/lookup')]);
      expect(user).toEqual({ id: 7, username: 'ayesha' });
      expect(roles).toEqual({ items: [], hasMore: false });
      expect(refreshes.count).toBe(1);
    });

    it('calls onUnauthenticated and rethrows the 401 when the refresh fails', async () => {
      const refreshes = refreshHandler({ fail: true });
      protectedEndpoint();
      const onUnauthenticated = vi.fn<() => void>();
      setUnauthenticatedHandler(onUnauthenticated);

      const error = (await apiGet('/users/7').catch((caught: unknown) => caught)) as ApiError;
      expect(refreshes.count).toBe(1);
      expect(onUnauthenticated).toHaveBeenCalledTimes(1);
      expect(error.code).toBe('UNAUTHORIZED');
      expect(error.statusCode).toBe(401);
    });

    it('does not retry a 401 from /auth/* (a wrong password is not an expired token)', async () => {
      const refreshes = refreshHandler();
      server.use(
        mswHttp.post(apiPath('/auth/login'), () =>
          fail(401, 'INVALID_CREDENTIALS', 'The username or password is incorrect.'),
        ),
        mswHttp.post(apiPath('/auth/change-password'), () =>
          fail(401, 'UNAUTHORIZED', 'Not signed in.'),
        ),
      );
      const onUnauthenticated = vi.fn<() => void>();
      setUnauthenticatedHandler(onUnauthenticated);

      await expect(apiPost('/auth/login', { username: 'x', password: 'y' })).rejects.toMatchObject({
        code: 'INVALID_CREDENTIALS',
        statusCode: 401,
      });
      await expect(apiPost('/auth/change-password', {})).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
      expect(refreshes.count).toBe(0);
      expect(onUnauthenticated).not.toHaveBeenCalled();
    });

    it('does not refresh for a 401 whose code is not UNAUTHORIZED', async () => {
      const refreshes = refreshHandler();
      server.use(
        mswHttp.get(apiPath('/users/9'), () =>
          fail(401, 'SESSION_REVOKED', 'Signed out elsewhere.'),
        ),
      );
      await expect(apiGet('/users/9')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
      expect(refreshes.count).toBe(0);
    });

    it('serialises the refresh on a Web Lock when the browser has one', async () => {
      const refreshes = refreshHandler();
      const request = vi.fn<LockRequest>((name, _options, callback) => {
        expect(name).toBe(REFRESH_LOCK_NAME);
        return callback();
      });
      vi.stubGlobal('navigator', { ...navigator, locks: { request } });

      const session = await refreshSession();
      expect(session?.accessToken).toBe('fresh-token');
      expect(request).toHaveBeenCalledTimes(1);
      expect(refreshes.count).toBe(1);
    });

    it('still refreshes after waiting on the lock — the cookie another tab rotated is valid', async () => {
      const order: string[] = [];
      const lock = deferred();
      const held = lock.promise;
      const release = lock.resolve;
      server.use(
        mswHttp.post(apiPath('/auth/refresh'), () => {
          order.push('refresh');
          return ok(makeSession({ accessToken: 'fresh-token' }));
        }),
      );
      // Another tab holds the lock; this tab's callback runs only once it is released.
      const request = vi.fn<LockRequest>(async (_name, _options, callback) => {
        await held;
        order.push('acquired');
        return callback();
      });
      vi.stubGlobal('navigator', { ...navigator, locks: { request } });

      const pending = refreshSession();
      order.push('waiting');
      release();
      await expect(pending).resolves.toMatchObject({ accessToken: 'fresh-token' });
      expect(order).toEqual(['waiting', 'acquired', 'refresh']);
    });
  });

  it('reports 403 PASSWORD_CHANGE_REQUIRED to the session', async () => {
    server.use(
      mswHttp.get(apiPath('/users'), () =>
        fail(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your password first.'),
      ),
    );
    const onPasswordChange = vi.fn<() => void>();
    setPasswordChangeRequiredHandler(onPasswordChange);

    await expect(apiGet('/users')).rejects.toMatchObject({
      code: 'PASSWORD_CHANGE_REQUIRED',
      statusCode: 403,
    });
    expect(onPasswordChange).toHaveBeenCalledTimes(1);
  });
});
