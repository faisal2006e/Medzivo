import { useState } from 'react';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { readTime, TimeField, writeTime } from './TimeField';

function setup(start = '') {
  const changed = vi.fn<(value: string) => void>();
  function Host() {
    const [value, setValue] = useState(start);
    return (
      <TimeField
        aria-label="Time"
        value={value}
        onChange={(next) => {
          changed(next);
          setValue(next);
        }}
      />
    );
  }
  renderWithProviders(<Host />);
  return { changed, field: screen.getByRole('combobox', { name: 'Time' }) };
}

describe('TimeField', () => {
  it.each([
    ['9', '09:00'],
    ['930', '09:30'],
    ['9.30', '09:30'],
    ['14:05', '14:05'],
    ['2pm', '14:00'],
    ['12:15 AM', '00:15'],
    ['12 pm', '12:00'],
    ['25', null],
    ['9:75', null],
    ['13pm', null],
    ['noon', null],
  ])('reads %s as %s', (typed, time) => {
    expect(readTime(typed)).toBe(time);
  });

  it('writes a time on the clinic’s clock', () => {
    expect(writeTime('14:05', '24h')).toBe('14:05');
    expect(writeTime('14:05', '12h')).toBe('2:05 pm');
    expect(writeTime('00:30', '12h')).toBe('12:30 am');
    expect(writeTime('', '24h')).toBe('');
  });

  it('takes what was typed when the field is left, and puts back the last time when it is not one', async () => {
    const user = userEvent.setup();
    const { changed, field } = setup('08:00');
    await user.clear(field);
    await user.type(field, '1015');
    await user.tab();
    expect(changed).toHaveBeenLastCalledWith('10:15');
    expect(field).toHaveValue('10:15');

    await user.clear(field);
    await user.type(field, 'soon');
    await user.tab();
    expect(field).toHaveValue('10:15');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('offers the quarters of an hour', async () => {
    const user = userEvent.setup();
    const { changed, field } = setup('09:00');
    await user.click(field);
    await user.click(screen.getByRole('option', { name: '09:15' }));
    expect(changed).toHaveBeenCalledWith('09:15');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('hands over a time written out in full before the field is left', async () => {
    const user = userEvent.setup();
    const { changed, field } = setup('08:00');
    await user.clear(field);
    await user.type(field, '10:1');
    expect(changed).not.toHaveBeenCalled();
    await user.type(field, '5');
    expect(changed).toHaveBeenCalledExactlyOnceWith('10:15');
    expect(field).toHaveFocus();
  });

  it('lets the list be scrolled', async () => {
    const user = userEvent.setup();
    const { field } = setup('21:00');
    await user.click(field);
    const list = screen.getByRole('listbox');
    // jsdom lays nothing out: every time stands at 0, so a list put back would leave this place.
    list.scrollTop = 640;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(640);
    fireEvent.scroll(document.body);
    expect(list.scrollTop).not.toBe(640);

    // A press on its scroll bar lands on the list itself.
    await user.pointer({ keys: '[MouseLeft>]', target: list });
    expect(list).toBeInTheDocument();
    expect(field).toHaveFocus();
  });
});
