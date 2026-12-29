import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useNavigate } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { P } from '@/types/permissions';
import { TabsProvider, useTabs } from './TabsContext';
import { MenuButton, UnsavedScreens } from './UnsavedScreens';

/** A phone shows no tabs, so what is typed and not saved is kept in the menu. */
function Phone({ onOpen }: { onOpen: () => void }) {
  const { activeId, setDirty } = useTabs();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="active">{activeId}</output>
      <button type="button" onClick={() => setDirty(activeId, true)}>
        type
      </button>
      <button type="button" onClick={() => navigate('/appointments')}>
        go
      </button>
      <MenuButton onClick={() => {}} />
      <UnsavedScreens onOpen={onOpen} />
    </>
  );
}

function renderPhone() {
  const onOpen = vi.fn<() => void>();
  renderRoutes(
    [
      {
        path: '*',
        element: (
          <TabsProvider>
            <Phone onOpen={onOpen} />
          </TabsProvider>
        ),
      },
    ],
    {
      initialEntries: ['/patients/new'],
      auth: fakeAuth(
        makeUser({ permissions: [P.Patient.View, P.Patient.Create, P.Appointment.View] }),
      ),
    },
  );
  return { onOpen, actor: userEvent.setup() };
}

describe('what a phone keeps of a form left half typed', () => {
  it('says nothing while the form is on the screen', async () => {
    const { actor } = renderPhone();
    await actor.click(screen.getByText('type'));
    expect(screen.getByRole('button', { name: 'Open the menu' })).toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('marks the menu button once another screen is open, and leads back to the form', async () => {
    const { actor, onOpen } = renderPhone();
    await actor.click(screen.getByText('type'));
    await actor.click(screen.getByText('go'));

    expect(
      screen.getByRole('button', { name: 'Open the menu, 1 screen is not saved yet' }),
    ).toBeInTheDocument();
    const list = screen.getByRole('region');
    await actor.click(within(list).getAllByRole('button')[0]!);

    expect(onOpen).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('/patients/new'));
  });

  it('asks before it lets go of one', async () => {
    const { actor } = renderPhone();
    await actor.click(screen.getByText('type'));
    await actor.click(screen.getByText('go'));
    await actor.click(within(screen.getByRole('region')).getByRole('button', { name: /^Close/ }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByTestId('active')).toHaveTextContent('/appointments');
  });
});
