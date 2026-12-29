import { useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { Dialog } from './Dialog';
import { Drawer } from './Drawer';

/** Signing: the question's own opener is gone from the page once it is answered. */
function Signing() {
  const [asking, setAsking] = useState(false);
  const [signed, setSigned] = useState(false);
  return (
    <section role="tabpanel" aria-label="Consultation" tabIndex={-1}>
      {signed ? <p>Signed</p> : <button type="button" onClick={() => setAsking(true)}>Sign</button>}
      {asking ? (
        <Dialog
          title="Sign it?"
          onClose={() => setAsking(false)}
          footer={
            <button
              type="button"
              onClick={() => {
                setAsking(false);
                // The record is read again a moment after the question has closed.
                window.setTimeout(() => setSigned(true), 50);
              }}
            >
              Yes
            </button>
          }
        >
          {null}
        </Dialog>
      ) : null}
    </section>
  );
}

it('leaves the keyboard on the page when what opened a dialog goes away with its answer', async () => {
  const user = userEvent.setup();
  renderWithProviders(<Signing />);
  await user.click(screen.getByRole('button', { name: 'Sign' }));
  await user.click(await screen.findByRole('button', { name: 'Yes' }));
  expect(await screen.findByText('Signed')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('tabpanel')).toHaveFocus());
});

const onClose = vi.fn<() => void>();
beforeEach(() => onClose.mockClear());

describe.each([
  ['Dialog', Dialog],
  ['Drawer', Drawer],
])('%s with a form in it', (_name, Surface) => {
  const show = () =>
    renderWithProviders(
      <Surface title="Allergy" onClose={onClose} footer={<button type="button">Save</button>}>
        <form>
          <input aria-label="Substance" />
        </form>
      </Surface>,
    );

  it('closes on Escape while nothing has been typed', async () => {
    const user = userEvent.setup();
    show();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('asks before it throws away what was typed', async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText('Substance'), 'Penicillin');
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Substance')).toHaveFocus();
    expect(screen.getByLabelText('Substance')).toHaveValue('Penicillin');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
