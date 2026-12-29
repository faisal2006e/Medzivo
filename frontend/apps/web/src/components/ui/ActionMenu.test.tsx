import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ActionMenu } from './ActionMenu';

function device(touch: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: touch && query.includes('pointer: coarse'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function setup() {
  const opened = vi.fn<() => void>();
  const chosen = vi.fn<() => void>();
  renderWithProviders(
    <div role="presentation" onClick={opened}>
      <ActionMenu label="More" items={[{ key: 'one', label: 'Rename', onSelect: chosen }]} />
      <p>A record</p>
    </div>,
  );
  return { opened, chosen, sheet: () => document.querySelector('[data-menu-sheet]') };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ActionMenu', () => {
  it('takes the tap that closes it, so that it opens nothing underneath', async () => {
    device(true);
    const user = userEvent.setup();
    const { opened, sheet } = setup();
    await user.click(screen.getByRole('button', { name: 'More' }));
    opened.mockClear();

    await user.click(sheet()!);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(sheet()).toBeNull();
    expect(opened).not.toHaveBeenCalled();
  });

  it('still chooses with a tap', async () => {
    device(true);
    const user = userEvent.setup();
    const { chosen } = setup();
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(chosen).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes on a click elsewhere with a mouse, which goes where it was meant', async () => {
    device(false);
    const user = userEvent.setup();
    const { opened, sheet } = setup();
    await user.click(screen.getByRole('button', { name: 'More' }));
    opened.mockClear();
    expect(sheet()).toBeNull();

    await user.click(screen.getByText('A record'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(opened).toHaveBeenCalledOnce();
  });
});
