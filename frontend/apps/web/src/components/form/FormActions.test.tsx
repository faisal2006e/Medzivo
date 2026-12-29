import { useState } from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/Button';
import { DateField } from '@/components/ui/DateField';
import { renderWithProviders } from '@/test/render';
import { FormActions } from './FormActions';

const save = vi.fn<(date: string) => void>();

beforeEach(() => save.mockClear());

function Form() {
  const [date, setDate] = useState('');
  return (
    <>
      <DateField aria-label="Follow-up" value={date} onChange={setDate} />
      <FormActions state={date ? 'unsaved' : 'saved'}>
        <Button data-save disabled={!date} onClick={() => save(date)}>
          Save
        </Button>
      </FormActions>
    </>
  );
}

it('saves with Ctrl+S what is still being typed, and leaves the keyboard where it was', async () => {
  const user = userEvent.setup();
  renderWithProviders(<Form />);
  const field = screen.getByLabelText('Follow-up');
  await user.type(field, '15/01/2027');
  expect(save).not.toHaveBeenCalled();
  await user.keyboard('{Control>}s{/Control}');
  await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith('2027-01-15'));
  expect(field).toHaveFocus();
});

it('counts a date as typed once it is written out, without rewriting it on the way', async () => {
  const user = userEvent.setup();
  renderWithProviders(<Form />);
  const field = screen.getByLabelText('Follow-up');
  // A date with a year of two figures could be meant; the year is still being written.
  await user.type(field, '14/03/20');
  expect(field).toHaveValue('14/03/20');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  await user.type(field, '27');
  expect(field).toHaveValue('14/03/2027');
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
});

it('passes on the press that switched Save on by leaving the field', async () => {
  const user = userEvent.setup();
  renderWithProviders(<Form />);
  const button = screen.getByRole('button', { name: 'Save' });
  const bar = button.closest('[data-action-bar]')!;
  button.getBoundingClientRect = () => new DOMRect(100, 10, 80, 36);
  await user.type(screen.getByLabelText('Follow-up'), '1.2.27');
  expect(button).toBeDisabled();

  // What a browser does with a press on a button that is off when it begins and on when it ends.
  const press = (clientX: number) => {
    fireEvent.pointerDown(bar, { clientX, clientY: 20 });
    fireEvent.blur(screen.getByLabelText('Follow-up'));
    fireEvent.click(bar, { clientX, clientY: 20 });
  };
  press(120);
  expect(button).toBeEnabled();
  expect(save).toHaveBeenCalledExactlyOnceWith('2027-02-01');

  // Beside the button, and on one that was on all along, the bar has nothing to add.
  press(20);
  press(120);
  expect(save).toHaveBeenCalledTimes(1);
});
