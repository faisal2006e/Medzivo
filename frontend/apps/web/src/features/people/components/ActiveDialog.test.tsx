import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ActiveDialog } from './ActiveDialog';

function ask(props: Partial<React.ComponentProps<typeof ActiveDialog>>) {
  const onConfirm = vi.fn<() => void>();
  render(
    <ActiveDialog
      of="employees"
      name="Rabia Anwar"
      isActive
      pending={false}
      onConfirm={onConfirm}
      onClose={() => {}}
      {...props}
    />,
  );
  return onConfirm;
}

describe('the question before somebody is deactivated or activated', () => {
  it("says that an employee's user goes on signing in", async () => {
    const onConfirm = ask({ username: 'rabia' });
    expect(screen.getByRole('alertdialog', { name: 'Deactivate Rabia Anwar?' })).toHaveTextContent(
      /Their user rabia is separate/,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('asks the other way round as well, without a word about the user', () => {
    ask({ isActive: false, username: 'rabia' });
    const question = screen.getByRole('alertdialog', { name: 'Activate Rabia Anwar?' });
    expect(question).toHaveTextContent('They are offered in lists to choose from again.');
    expect(question).not.toHaveTextContent('rabia is separate');
  });
});
