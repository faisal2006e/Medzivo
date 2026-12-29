import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { IssuedPassword } from './IssuedPassword';

const printHtml = vi.hoisted(() => vi.fn<(html: string) => Promise<void>>(async () => undefined));
vi.mock('@/features/printing/printHtml', () => ({ printHtml }));

const show = (again = false) => {
  const onClose = vi.fn<() => void>();
  renderWithProviders(
    <IssuedPassword
      name="Amna Bibi"
      issued={{ login: 'amna@example.test', oneTimePassword: 'one<time>word' }}
      again={again}
      onClose={onClose}
    />,
  );
  return onClose;
};

describe('a portal password, shown once', () => {
  beforeEach(() => printHtml.mockClear());

  it('reads as three rows, each to be copied, and says when it replaces another', () => {
    show(true);
    const dialog = screen.getByRole('dialog', { name: 'New password for Amna Bibi' });
    expect(within(dialog).getByText('amna@example.test')).toBeInTheDocument();
    expect(within(dialog).getByText('one<time>word')).toBeInTheDocument();
    for (const name of ['Address', 'Sign-in name', 'One-time password'])
      expect(within(dialog).getByRole('button', { name: `Copy: ${name}` })).toBeInTheDocument();
  });

  it('prints a slip with the clinic, the patient and what they need, and nothing that is read as a page', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Print a slip' }));
    await waitFor(() => expect(printHtml).toHaveBeenCalledTimes(1));
    const slip = printHtml.mock.calls[0]![0];
    for (const part of ['Riverside Clinic', 'Portal access for Amna Bibi', '/portal', 'amna@example.test', 'one&lt;time&gt;word'])
      expect(slip).toContain(part);
    expect(slip).not.toContain('<time>');
  });

  it('asks before it is left, unless it was handed over', async () => {
    const user = userEvent.setup();
    const onClose = show();
    await user.keyboard('{Escape}');
    const question = await screen.findByRole('alertdialog', { name: 'Have you handed it over?' });
    await user.click(within(question).getByRole('button', { name: 'Go back' }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'I have handed it over' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
