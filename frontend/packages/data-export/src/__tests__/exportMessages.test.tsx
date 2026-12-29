import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { ExportNotificationProvider, useExportNotification } from '../ExportNotification';
import { FETCHING } from '../words';

/** An export says how it goes in the corner of the app's own messages, on top of them. */

function Host({ appSays }: { appSays: string[] }) {
  const { startExport } = useExportNotification();
  return (
    <>
      <button type="button" onClick={() => startExport('excel')}>
        Export
      </button>
      <div data-testid="app-messages">
        {appSays.map((text) => (
          <div key={text} data-toast="success">
            {text}
          </div>
        ))}
      </div>
    </>
  );
}

const foot = (text: string) =>
  screen.getByText(text).closest<HTMLElement>('[aria-live]')!.style.getPropertyValue('--host-messages');

describe('the messages of an export', () => {
  it('stand_above_the_apps_own_messages_and_come_down_again', async () => {
    const view = (appSays: string[]) => (
      <ExportNotificationProvider>
        <Host appSays={appSays} />
      </ExportNotificationProvider>
    );
    const { rerender } = render(view([]));
    const box = screen.getByTestId('app-messages');
    vi.spyOn(box, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, window.innerHeight - 16 - 50 * box.childElementCount, 352, 50 * box.childElementCount),
    );

    act(() => screen.getByRole('button', { name: 'Export' }).click());
    const message = FETCHING;
    expect(foot(message)).toBe('0px');

    rerender(view(['Patient saved']));
    await waitFor(() => expect(foot(message)).toBe('74px'));
    rerender(view(['Patient saved', 'Visit booked']));
    await waitFor(() => expect(foot(message)).toBe('124px'));
    rerender(view([]));
    await waitFor(() => expect(foot(message)).toBe('0px'));
  });
});
