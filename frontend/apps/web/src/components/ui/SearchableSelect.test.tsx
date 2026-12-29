import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { LoadOptions, LookupPage, ResolveOptions, SelectOption } from '@/types/lookup';
import { MultiSearchableSelect } from './MultiSearchableSelect';
import { SearchableSelect } from './SearchableSelect';

const ROLES: SelectOption[] = [
  { value: '1', label: 'Admin' },
  { value: '2', label: 'Manager' },
  { value: '3', label: 'Cashier', hint: '5 users' },
  { value: '4', label: 'Accountant', disabled: true },
  { value: '5', label: 'Inventory Manager' },
];

function page(prefix: string, count: number, start = 1): SelectOption[] {
  return Array.from({ length: count }, (_, index) => ({
    value: String(start + index),
    label: `${prefix} ${start + index}`,
  }));
}

function Controlled(props: {
  initial?: string;
  onChange?: (value: string) => void;
  options?: SelectOption[];
  loadOptions?: LoadOptions;
  resolveOptions?: (values: string[]) => Promise<SelectOption[]>;
  debounceMs?: number;
}) {
  const [value, setValue] = useState(props.initial ?? '');
  return (
    <SearchableSelect
      aria-label="Role"
      value={value}
      onChange={(next) => {
        setValue(next);
        props.onChange?.(next);
      }}
      options={props.options}
      loadOptions={props.loadOptions}
      resolveOptions={props.resolveOptions}
      debounceMs={props.debounceMs}
    />
  );
}

describe('SearchableSelect — static', () => {
  it('selects with the keyboard: open, arrow past a disabled option, Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    render(<Controlled options={ROLES} onChange={onChange} />);

    const trigger = screen.getByRole('combobox', { name: 'Role' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    // Starts on Admin; three steps down skip the disabled Accountant.
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('5');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger).toHaveTextContent('Inventory Manager');
    expect(trigger).toHaveFocus();
  });

  it('closes on Escape without choosing and keeps the Escape from reaching the page', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    const outer = vi.fn<(event: KeyboardEvent) => void>();
    document.addEventListener('keydown', outer);
    render(<Controlled options={ROLES} onChange={onChange} />);

    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    document.removeEventListener('keydown', outer);
  });
});

describe('SearchableSelect — async', () => {
  it('focuses the search box on open, and Enter never chooses from a stale list', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    const loadOptions = vi.fn<LoadOptions>(async (search) => ({
      items: ROLES.filter((option) => option.label.toLowerCase().includes(search.toLowerCase())),
      hasMore: false,
    }));
    render(<Controlled loadOptions={loadOptions} onChange={onChange} />);

    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    const search = await screen.findByRole('searchbox');
    await waitFor(() => expect(search).toHaveFocus());
    // Regression: the panel waits off-screen, never `visibility: hidden` — under
    // reduced motion that is a transition, still hidden when focus moves in.
    expect(search.closest('[style]')?.getAttribute('style') ?? '').not.toContain('visibility');
    expect(await screen.findByRole('option', { name: 'Admin' })).toBeInTheDocument();

    // Typed, and Enter pressed, before the search has run: the rows on screen
    // were for the empty search, so Admin is withdrawn rather than chosen.
    await user.keyboard('cash{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('option', { name: 'Admin' })).not.toBeInTheDocument();

    await screen.findByRole('option', { name: /Cashier/ });
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('3');
  });

  it('debounces the search: one loadOptions call per pause in typing', async () => {
    const user = userEvent.setup();
    const loadOptions = vi.fn<LoadOptions>(async (search) => ({
      items: search ? [{ value: '9', label: `Match for ${search}` }] : page('Role', 3),
      hasMore: false,
    }));
    render(<Controlled loadOptions={loadOptions} debounceMs={250} />);

    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    // The first page is asked for at once on open.
    await waitFor(() => expect(loadOptions).toHaveBeenCalledWith('', 1, expect.any(AbortSignal)));
    expect(await screen.findByRole('option', { name: 'Role 1' })).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox'), 'ali');
    await screen.findByRole('option', { name: 'Match for ali' });

    const searches = loadOptions.mock.calls.map(([search]) => search);
    expect(searches.filter((search) => search === 'ali')).toHaveLength(1);
    expect(searches).not.toContain('a');
    expect(searches).not.toContain('al');

    // A second pause, a second search.
    await user.type(screen.getByRole('searchbox'), 'x');
    await screen.findByRole('option', { name: 'Match for alix' });
    expect(loadOptions.mock.calls.map(([search]) => search)).toEqual(['', 'ali', 'alix']);
  });

  it('shows the label of the chosen value, resolved through resolveOptions', async () => {
    const loadOptions = vi.fn<LoadOptions>(async () => ({ items: [], hasMore: false }));
    const resolveOptions = vi.fn<ResolveOptions>(async (values) =>
      values.includes('3') ? [{ value: '3', label: 'Cashier', hint: '5 users' }] : [],
    );
    render(<Controlled initial="3" loadOptions={loadOptions} resolveOptions={resolveOptions} />);

    const trigger = screen.getByRole('combobox', { name: 'Role' });
    await waitFor(() => expect(trigger).toHaveTextContent('Cashier'));
    expect(resolveOptions).toHaveBeenCalledWith(['3'], expect.any(AbortSignal));
    // Nothing had to be searched to draw the label.
    expect(loadOptions).not.toHaveBeenCalled();
  });

  it('loads the next page when the list is scrolled to the bottom', async () => {
    const user = userEvent.setup();
    const loadOptions = vi.fn<LoadOptions>(async (_search, pageNumber): Promise<LookupPage> =>
      pageNumber === 1
        ? { items: page('Employee', 20), hasMore: true }
        : { items: page('Employee', 5, 21), hasMore: false },
    );
    render(<Controlled loadOptions={loadOptions} />);

    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    await screen.findByRole('option', { name: 'Employee 20' });
    expect(screen.queryByRole('option', { name: 'Employee 21' })).not.toBeInTheDocument();

    fireEvent.scroll(screen.getByRole('listbox'));
    expect(await screen.findByRole('option', { name: 'Employee 25' })).toBeInTheDocument();
    expect(loadOptions).toHaveBeenLastCalledWith('', 2, expect.any(AbortSignal));
    expect(screen.getAllByRole('option')).toHaveLength(25);

    // The last page said there is no more: scrolling again asks for nothing.
    fireEvent.scroll(screen.getByRole('listbox'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(loadOptions).toHaveBeenCalledTimes(2);
  });

  it('chooses an async option with the keyboard and remembers its label', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    const loadOptions = vi.fn<LoadOptions>(async () => ({
      items: page('Location', 3),
      hasMore: false,
    }));
    render(<Controlled loadOptions={loadOptions} onChange={onChange} />);

    const trigger = screen.getByRole('combobox', { name: 'Role' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('option', { name: 'Location 1' });
    await user.keyboard('{ArrowDown}{Enter}');

    expect(onChange).toHaveBeenCalledWith('2');
    expect(trigger).toHaveTextContent('Location 2');
  });
});

describe('MultiSearchableSelect', () => {
  function MultiControlled({ onChange }: { onChange: (value: string[]) => void }) {
    const [value, setValue] = useState<string[]>([]);
    return (
      <MultiSearchableSelect
        aria-label="Locations"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
        options={ROLES}
      />
    );
  }

  it('adds values as chips, keeps the panel open, and removes them again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string[]) => void>();
    render(<MultiControlled onChange={onChange} />);

    await user.click(screen.getByRole('combobox', { name: 'Locations' }));
    const listbox = await screen.findByRole('listbox');
    expect(listbox).toHaveAttribute('aria-multiselectable', 'true');

    fireEvent.mouseDown(within(listbox).getByRole('option', { name: /Admin/ }));
    fireEvent.mouseDown(within(listbox).getByRole('option', { name: /Cashier/ }));
    expect(onChange).toHaveBeenLastCalledWith(['1', '3']);
    // Still open: picking several should not take several trips.
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(
      within(screen.getByRole('listbox')).getByRole('option', { name: /Admin/ }),
    ).toHaveAttribute('aria-selected', 'true');

    // Toggling a chosen option removes it.
    fireEvent.mouseDown(within(screen.getByRole('listbox')).getByRole('option', { name: /Admin/ }));
    expect(onChange).toHaveBeenLastCalledWith(['3']);

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Remove Cashier' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('removes the last chip with Backspace on the closed control', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string[]) => void>();
    render(<MultiControlled onChange={onChange} />);

    const trigger = screen.getByRole('combobox', { name: 'Locations' });
    await user.click(trigger);
    const listbox = await screen.findByRole('listbox');
    fireEvent.mouseDown(within(listbox).getByRole('option', { name: 'Manager' }));
    fireEvent.mouseDown(within(listbox).getByRole('option', { name: /Inventory Manager/ }));
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();

    await user.keyboard('{Backspace}');
    expect(onChange).toHaveBeenLastCalledWith(['2']);
    expect(screen.getByRole('button', { name: 'Remove Manager' })).toBeInTheDocument();
  });
});
