import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ReasonDialog } from './ReasonDialog';

function renderDialog(onConfirm = vi.fn<(reason: string) => void>()) {
  renderWithProviders(
    <ReasonDialog
      title="Void PAY-000005?"
      label="Reason"
      confirmLabel="Void the payment"
      destructive
      onConfirm={onConfirm}
      onClose={() => undefined}
    />,
  );
  return onConfirm;
}

describe('ReasonDialog', () => {
  it('holds a reason shorter than the dialog asks for, and says why', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn<(reason: string) => void>();
    renderWithProviders(
      <ReasonDialog
        title="Sign in as support?"
        label="Why"
        confirmLabel="Make the link"
        minLength={{ length: 10, message: 'Say why in at least 10 characters.' }}
        onConfirm={onConfirm}
        onClose={() => undefined}
      />,
    );

    await user.keyboard('Help  {Enter}');
    expect(await screen.findByText('Say why in at least 10 characters.')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();

    await user.keyboard(' with the computer{Enter}');
    expect(onConfirm).toHaveBeenCalledWith('Help   with the computer');
  });

  it('starts in the reason field, and Enter sends the trimmed reason', async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    const reason = screen.getByRole('textbox', { name: /Reason/ });
    expect(reason).toHaveFocus();
    await user.keyboard('  Entered twice by mistake {Enter}');

    expect(onConfirm).toHaveBeenCalledWith('Entered twice by mistake');
  });

  it('won’t confirm without a reason, and says so', async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Void the payment' }));
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: /Reason/ }), '   ');
    await user.click(screen.getByRole('button', { name: 'Void the payment' }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('sends a long reason with Enter too, and starts a new line with Shift+Enter', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn<(reason: string) => void>();
    renderWithProviders(
      <ReasonDialog
        title="Cancel this appointment?"
        label="Reason"
        confirmLabel="Cancel appointment"
        maxLength={500}
        onConfirm={onConfirm}
        onClose={() => undefined}
      />,
    );

    await user.keyboard('{Enter}');
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Reason/ })).toHaveValue('');

    await user.keyboard('Travelling{Shift>}{Enter}{/Shift}Will call{Enter}');
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('Travelling\nWill call');
  });
});
