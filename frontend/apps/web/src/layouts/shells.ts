import { lazy } from 'react';

/** The signed-in shell, its own chunk: the sign-in page never waits for it. */
export const BackOfficeLayout = lazy(() => import('./BackOfficeLayout'));
