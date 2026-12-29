import React, { useEffect, useState } from 'react';
import { render, screen } from '@testing-library/react';
import { useColumnAccessFilter } from '@medicore/data-grid';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import type { AuthContextValue } from '@/hooks/useAuth';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, TestProviders } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { GridProviders } from './GridProviders';

const COLUMNS = [{ field: 'username', headerName: 'Username' }];

/**
 * A consumer of the users grid's column rules. It logs whether its FIRST render
 * found the rules already in the session's cache ("warm") or had to wait for
 * them ("cold").
 */
function AccessProbe({ log }: { log: string[] }) {
  const { loading } = useColumnAccessFilter('users', COLUMNS);
  const [coldStart] = useState(loading);
  useEffect(() => {
    log.push(coldStart ? 'cold' : 'warm');
  }, [coldStart, log]);
  return <p>{loading ? 'rules loading' : 'rules ready'}</p>;
}

function app(auth: AuthContextValue, log: string[], probe = true) {
  return (
    <TestProviders auth={auth}>
      <GridProviders>{probe ? <AccessProbe log={log} /> : null}</GridProviders>
    </TestProviders>
  );
}

describe('GridProviders', () => {
  it("keeps the grid's column-access cache for one user, and drops it when the user changes", async () => {
    server.use(
      mswHttp.get(apiPath('/grid-column-access/me/users'), () =>
        ok({
          gridId: 'users',
          columns: [
            {
              field: 'username',
              allowedToView: true,
              displayName: null,
              sortOrder: null,
              width: null,
              aggregateType: null,
              isPinned: null,
            },
          ],
          lastModified: null,
        }),
      ),
    );
    const log: string[] = [];
    const first = makeUser({ id: 1, fullName: 'Super Admin' });

    const { rerender } = render(app(fakeAuth(first), log));
    expect(await screen.findByText('rules ready')).toBeInTheDocument();

    // The grid leaves and comes back under the same user — here as a new user
    // object, the way a refreshed session delivers it: the rules are cached.
    rerender(app(fakeAuth(first), log, false));
    rerender(app(fakeAuth({ ...first, fullName: 'Renamed Admin' }), log));
    expect(await screen.findByText('rules ready')).toBeInTheDocument();
    expect(log).toEqual(['cold', 'warm']);

    // Someone else signs in on the same computer: nothing of the last person's is reused.
    rerender(app(fakeAuth(makeUser({ id: 2, fullName: 'Ayesha Khan' })), log));
    expect(await screen.findByText('rules ready')).toBeInTheDocument();
    expect(log).toEqual(['cold', 'warm', 'cold']);

    // Signed out: the cache goes too.
    rerender(app(fakeAuth(null), log));
    expect(await screen.findByText('rules ready')).toBeInTheDocument();
    expect(log).toEqual(['cold', 'warm', 'cold', 'cold']);
  });
});
