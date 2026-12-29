import { useLocation } from 'react-router';
import ForbiddenPage from '@/pages/Forbidden';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES } from './access';
import { screenForPath } from './screens';

/**
 * A path that opened no screen: the 403 page when it names a screen this user
 * may not open (naming the permission), the 404 page when nothing answers it.
 */
export function MissingPage() {
  const { pathname } = useLocation();
  const screen = screenForPath(pathname);
  return screen ? <ForbiddenPage permission={ROUTES[screen.key].permission} /> : <NotFoundPage />;
}
