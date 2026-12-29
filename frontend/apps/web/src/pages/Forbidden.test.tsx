import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import { ROUTES, type RouteAccess } from '@/routes/access';
import { fakeAuth, renderRoutes } from '@/test/render';
import { requirementList } from '@/types/permissions';
import ForbiddenPage from './Forbidden';

function open(address: string) {
  renderRoutes([{ path: '/403', element: <ForbiddenPage /> }], {
    initialEntries: [address],
    auth: fakeAuth(),
  });
}

describe('the no-access page', () => {
  it('has words for every permission a page can ask for', () => {
    const words: Record<string, Record<string, string>> = en.permissions;
    const wordless = Object.values<RouteAccess>(ROUTES)
      .flatMap((route) => requirementList(route.permission))
      .filter((code) => {
        const [area = '', action = ''] = code.split('.');
        return !words[area]?.[action];
      });
    expect(wordless).toEqual([]);
  });

  it('names what is missing in the words of the Roles page', () => {
    open('/403?permission=Lab.View');
    expect(screen.getByText('View laboratory orders and results')).toBeInTheDocument();
    expect(screen.queryByText('Lab.View')).not.toBeInTheDocument();
  });

  it('falls back to the code of a permission it has no words for', () => {
    open('/403?permission=Lab.View,Theatre.Book');
    expect(screen.getByText('Theatre.Book')).toBeInTheDocument();
    expect(screen.getByText(/one of the permissions below/)).toBeInTheDocument();
  });
});
