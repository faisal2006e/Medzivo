import { useQuery } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { apiGet } from '@/api/client';
import { renderWithProviders } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { useConflict } from './useConflict';

const KEY = ['things', 'detail', 1];

/** A page in small: one text, and a Save that is always refused. */
function Page() {
  useQuery({ queryKey: KEY, queryFn: () => apiGet<{ text: string }>('/things/1') });
  const [text, setText] = useState('Mine');
  const conflict = useConflict<{ text: string }>(KEY, (latest) => setText(latest.text));
  return (
    <div role="tabpanel" aria-label="Page" tabIndex={-1}>
      {conflict.notice}
      <input aria-label="Text" value={text} onChange={(event) => setText(event.target.value)} />
      <button type="button" onClick={conflict.refused}>
        Save
      </button>
    </div>
  );
}

it('says every refused save again, and lets go of what was typed only when the latest is here', async () => {
  const user = userEvent.setup();
  let answers = true;
  server.use(http.get(apiPath('/things/1'), () => (answers ? ok({ text: 'Theirs' }) : fail(500, 'SERVER_ERROR', 'No'))));
  renderWithProviders(<Page />);
  const save = screen.getByRole('button', { name: 'Save' });

  await user.click(save);
  expect(screen.getByRole('alert').parentElement).toHaveFocus();
  await user.click(save);
  expect(screen.getByRole('alert').parentElement).toHaveFocus();

  answers = false;
  await user.click(screen.getByRole('button', { name: 'Load the latest' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Load the latest' })).toBeEnabled());
  expect(screen.getByLabelText('Text')).toHaveValue('Mine');

  answers = true;
  await user.click(screen.getByRole('button', { name: 'Load the latest' }));
  await waitFor(() => expect(screen.getByLabelText('Text')).toHaveValue('Theirs'));
  expect(screen.queryByRole('button', { name: 'Load the latest' })).not.toBeInTheDocument();
  expect(screen.getByRole('tabpanel')).toHaveFocus();
});
