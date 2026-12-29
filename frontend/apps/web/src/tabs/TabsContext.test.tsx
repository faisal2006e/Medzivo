import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { P } from '@/types/permissions';
import { useTabs, TabsProvider } from './TabsContext';

/** Shows the provider's state and drives it the way pages do: by navigating. */
function Probe() {
  const { tabs, activeId, open, requestClose, closeOthers, setDirty, setLabel } = useTabs();
  const navigate = useNavigate();
  return (
    <div>
      <output data-testid="tabs">{tabs.map((tab) => tab.id).join(' ')}</output>
      <output data-testid="active">{activeId}</output>
      <output data-testid="starts">{tabs.map((tab) => tab.generation).join(' ')}</output>
      <output data-testid="labels">{tabs.map((tab) => tab.label ?? '-').join(' ')}</output>
      <button type="button" onClick={() => setLabel(activeId, 'PO-000007')}>
        name tab
      </button>
      <button type="button" onClick={() => navigate('/patients')}>
        go patients
      </button>
      <button type="button" onClick={() => navigate('/patients/new')}>
        go new patient
      </button>
      <button type="button" onClick={() => navigate('/appointments')}>
        go appointments
      </button>
      <button type="button" onClick={() => navigate('/appointments?lowStock=true')}>
        go low stock
      </button>
      <button type="button" onClick={() => open('/appointments')}>
        tab appointments
      </button>
      <button type="button" onClick={() => navigate('/people/users')}>
        go users
      </button>
      <button type="button" onClick={() => navigate('/patients/5', { replace: true })}>
        save patient
      </button>
      <button type="button" onClick={() => navigate('/patients', { replace: true })}>
        back to list
      </button>
      <button type="button" onClick={() => setDirty(activeId, true)}>
        make dirty
      </button>
      <button type="button" onClick={() => requestClose(activeId)}>
        close active
      </button>
      <button type="button" onClick={() => closeOthers(activeId)}>
        close others
      </button>
    </div>
  );
}

/** A record page whose record is already cached: it names its tab in its very first effect. */
function NamesItself() {
  const { setLabel } = useTabs();
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname === '/patients/5') setLabel('/patients/5', 'Sara Khan');
  }, [pathname, setLabel]);
  return null;
}

const PERMISSIONS = [P.Dashboard.View, P.Patient.View, P.Patient.Create, P.Appointment.View];

function renderTabs(
  path = '/patients',
  permissions: string[] = PERMISSIONS,
  userId = 1,
  page: ReactNode = null,
) {
  return renderRoutes(
    [
      {
        path: '*',
        element: (
          <TabsProvider>
            <Probe />
            {page}
          </TabsProvider>
        ),
      },
    ],
    {
      initialEntries: [path],
      auth: fakeAuth(makeUser({ id: userId, permissions })),
    },
  );
}

const tabIds = () => screen.getByTestId('tabs').textContent;
const active = () => screen.getByTestId('active').textContent;

describe('workspace tabs', () => {
  it('opens one tab per screen, the dashboard first, and follows the address bar', async () => {
    renderTabs('/patients');
    const actor = userEvent.setup();

    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients'));
    await actor.click(screen.getByText('go appointments'));
    await actor.click(screen.getByText('go patients'));

    expect(tabIds()).toBe('/dashboard /patients /appointments');
    expect(active()).toBe('/patients');
  });

  it('turns a saved "new" form into its record instead of leaving the form open', async () => {
    renderTabs('/patients/new');
    const actor = userEvent.setup();
    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients/new'));

    await actor.click(screen.getByText('save patient'));

    expect(tabIds()).toBe('/dashboard /patients/5');
    expect(active()).toBe('/patients/5');
  });

  it('keeps the name a page gives its tab before the tab has registered', async () => {
    renderTabs('/patients/new', PERMISSIONS, 1, <NamesItself />);
    const actor = userEvent.setup();
    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients/new'));

    await actor.click(screen.getByText('save patient'));

    expect(tabIds()).toBe('/dashboard /patients/5');
    expect(screen.getByTestId('labels').textContent).toBe('- Sara Khan');
  });

  it('closes a finished form that returns to a list already open', async () => {
    renderTabs('/patients');
    const actor = userEvent.setup();
    await actor.click(screen.getByText('go new patient'));
    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients /patients/new'));

    await actor.click(screen.getByText('back to list'));

    expect(tabIds()).toBe('/dashboard /patients');
    expect(active()).toBe('/patients');
  });

  it('closing the active tab lands on its left-hand neighbour; the dashboard stays', async () => {
    renderTabs('/patients');
    const actor = userEvent.setup();
    await actor.click(screen.getByText('go appointments'));
    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients /appointments'));

    await actor.click(screen.getByText('close active'));
    await waitFor(() => expect(active()).toBe('/patients'));
    expect(tabIds()).toBe('/dashboard /patients');

    await actor.click(screen.getByText('close others'));
    await actor.click(screen.getByText('close active'));
    await waitFor(() => expect(active()).toBe('/dashboard'));
    expect(tabIds()).toBe('/dashboard');
  });

  it('asks before closing a tab with unsaved changes', async () => {
    renderTabs('/patients/new');
    const actor = userEvent.setup();
    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients/new'));

    await actor.click(screen.getByText('make dirty'));
    await actor.click(screen.getByText('close active'));
    expect(await screen.findByText('This screen has unsaved changes')).toBeInTheDocument();
    expect(tabIds()).toBe('/dashboard /patients/new');

    await actor.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(tabIds()).toBe('/dashboard'));
  });

  it('opens no tab for a screen the user may not open', async () => {
    renderTabs('/patients');
    const actor = userEvent.setup();
    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients'));

    await actor.click(screen.getByText('go users'));

    expect(active()).toBe('/people/users');
    expect(tabIds()).toBe('/dashboard /patients');
  });

  it('remembers the query a link asks for', async () => {
    renderTabs('/appointments');
    const actor = userEvent.setup();
    await actor.click(screen.getByText('go low stock'));
    await waitFor(() => expect(tabIds()).toBe('/dashboard /appointments'));
    expect(JSON.parse(localStorage.getItem('medicore.tabs') ?? '{}')).toEqual({
      userId: 1,
      tabs: [{ id: '/appointments', search: '?lowStock=true' }],
    });
  });

  it('starts a list again for the same link pressed later, not for its tab', async () => {
    renderTabs('/patients');
    const actor = userEvent.setup();
    const starts = () => screen.getByTestId('starts').textContent;
    await actor.click(screen.getByText('go low stock'));
    expect(starts()).toBe('0 0 0');

    // Its filters may have been cleared since: the link asks for them once more.
    await actor.click(screen.getByText('go patients'));
    await actor.click(screen.getByText('go low stock'));
    expect(starts()).toBe('0 0 1');

    // Coming back by its tab finds it as it was left, and so does unsaved work.
    await actor.click(screen.getByText('go patients'));
    await actor.click(screen.getByText('tab appointments'));
    expect(starts()).toBe('0 0 1');
    await actor.click(screen.getByText('make dirty'));
    await actor.click(screen.getByText('go patients'));
    await actor.click(screen.getByText('go low stock'));
    expect(starts()).toBe('0 0 1');
  });

  it('keeps a record tab’s name across a reload, until its page names it again', async () => {
    const first = renderTabs('/appointments');
    const actor = userEvent.setup();
    await actor.click(screen.getByText('name tab'));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem('medicore.tabs') ?? '{}')).toEqual({
        userId: 1,
        tabs: [{ id: '/appointments', search: '', label: 'PO-000007' }],
      }),
    );
    first.unmount();

    renderTabs('/patients');
    await waitFor(() => expect(tabIds()).toBe('/dashboard /appointments /patients'));
    expect(screen.getByTestId('labels').textContent).toBe('- PO-000007 -');
  });

  it("restores a person's own tabs on this browser, and nobody else's", async () => {
    localStorage.setItem(
      'medicore.tabs',
      JSON.stringify({
        userId: 1,
        tabs: [{ id: '/appointments', search: '' }, { id: '/people/users' }],
      }),
    );

    const first = renderTabs('/patients', PERMISSIONS, 1);
    // Users is not restored: this person may not open it.
    await waitFor(() => expect(tabIds()).toBe('/dashboard /appointments /patients'));
    first.unmount();

    act(() =>
      localStorage.setItem(
        'medicore.tabs',
        JSON.stringify({ userId: 1, tabs: [{ id: '/appointments' }] }),
      ),
    );
    renderTabs('/patients', PERMISSIONS, 2);
    await waitFor(() => expect(tabIds()).toBe('/dashboard /patients'));
  });
});
