import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { useToast } from './toast';

afterEach(() => vi.restoreAllMocks());

function Page() {
  const toast = useToast();
  return (
    <>
      <button type="button" onClick={() => toast.error('Not saved.')}>
        Fail
      </button>
      <div data-action-bar>Save</div>
    </>
  );
}

it('stands above the buttons at the foot of the window, not on them', async () => {
  const top = window.innerHeight - 60;
  // jsdom lays nothing out: the bar's place and the messages' are said here.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.hasAttribute('data-action-bar') ? new DOMRect(0, top, 1000, 60) : new DOMRect(600, 0, 300, 50);
  });
  renderWithProviders(<Page />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Fail' }));
  const box = screen.getByText('Not saved.', { selector: 'span' }).closest('[data-toast]')?.parentElement;
  await waitFor(() => expect(box).toHaveStyle({ bottom: '68px' }));
});
