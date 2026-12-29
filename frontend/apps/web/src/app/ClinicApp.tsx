import { RouterProvider } from 'react-router/dom';
import { createAppRouter } from '@/routes/router';
import { Providers } from './providers';

// One router for the page's life, made when the clinic app first renders — it owns the history
// listener, so it must not be made twice (StrictMode runs state initialisers twice).
let router: ReturnType<typeof createAppRouter> | null = null;

/** The clinic's staff app. Patients have their own, at `/portal` (`features/portal`). */
export function ClinicApp() {
  router ??= createAppRouter();
  return (
    <Providers>
      <RouterProvider router={router} />
    </Providers>
  );
}
