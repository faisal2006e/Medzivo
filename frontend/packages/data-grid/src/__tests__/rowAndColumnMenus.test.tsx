import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ServerGrid from '../ServerGrid';
import { getGridTotalPeek } from '../registry/gridExportRegistry';
import { useGridSettings } from '../settings/useGridSettings';
import { createFakeAdapters, envelope, listed, renderWithAdapters } from '../test/fakeAdapters';
import type { Column } from '../types/grid';

/**
 * The menus of a row and of a column can be found: by a button, by the keyboard
 * and by a finger, not only by the right mouse button. They stand on <body>, and
 * grouping a list does not hide the column for the next visit.
 */

const columns: Column[] = [
  { field: 'name', headerName: 'Name', width: 150, dataType: 'string', sortable: true, filterable: true },
  { field: 'city', headerName: 'City', width: 120, dataType: 'string', sortable: true, filterable: true },
  { field: 'phone', headerName: 'Phone', width: 120, dataType: 'string' },
];
const rows = [
  { id: 1, name: 'Ayesha Malik', city: 'Lahore', phone: '1' },
  { id: 2, name: 'Bilal Ahmed', city: 'Karachi', phone: '2' },
];

async function showList(props: Partial<React.ComponentProps<typeof ServerGrid>> = {}) {
  const fake = createFakeAdapters({ rows });
  const onView = vi.fn<(row: any) => void>();
  const onRowClick = vi.fn<(row: any) => void>();
  const view = renderWithAdapters(
    <ServerGrid
      columns={columns}
      serverSide
      apiUrl="/api/patients"
      onView={onView}
      onRowClick={onRowClick}
      {...props}
    />,
    fake.adapters,
  );
  await screen.findByText('Bilal Ahmed', {}, { timeout: 4000 });
  return { ...view, fake, onView, onRowClick, user: userEvent.setup() };
}

const rowOf = (text: string) => screen.getByText(text).closest<HTMLElement>('tr')!;
const rowButton = (text: string) => within(rowOf(text)).getByRole('button', { name: 'Actions for this row' });

/** A finger on an element, for that long. */
async function rest(on: Element, ms: number, move = 0) {
  const pointer = { pointerType: 'touch', pointerId: 1, isPrimary: true, clientX: 40, clientY: 40 };
  fireEvent.pointerDown(on, pointer);
  if (move) fireEvent.pointerMove(on, { ...pointer, clientY: 40 + move });
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  fireEvent.pointerUp(on, pointer);
  fireEvent.click(on);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the menu of a row', () => {
  it('opens_from_a_named_button_in_its_first_cell_without_opening_the_record', async () => {
    const { user, onView, onRowClick } = await showList();
    const button = rowButton('Bilal Ahmed');
    expect(button.closest('td')).toHaveTextContent('Bilal Ahmed');
    expect(button).toHaveAttribute('aria-expanded', 'false');

    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(onRowClick).not.toHaveBeenCalled();

    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'View details' }));
    expect(onView).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
    expect(onRowClick).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('moves_from_row_to_row_and_gives_the_focus_back_to_its_button', async () => {
    const { user } = await showList();
    await user.click(rowButton('Ayesha Malik'));
    await user.click(rowButton('Bilal Ahmed'));
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(rowButton('Ayesha Malik')).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(rowButton('Bilal Ahmed')).toHaveFocus();
  });

  it('opens_under_a_finger_that_rests_and_the_record_stays_closed', async () => {
    const { onRowClick } = await showList();
    await rest(screen.getByText('Bilal Ahmed'), 550);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(onRowClick).not.toHaveBeenCalled();

    // The tap that closes it closes it, and nothing more.
    fireEvent.click(document.querySelector('.grid-menu-scrim')!);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('opened_from_its_button_on_a_phone_the_tap_beside_it_only_closes_it', async () => {
    // A device without a mouse, whose browser does not say what made a click.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('hover: none'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { user, onRowClick } = await showList();
    await user.click(rowButton('Bilal Ahmed'));
    fireEvent.click(document.querySelector('.grid-menu-scrim')!);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('a_tap_opens_the_record_and_a_swipe_opens_no_menu', async () => {
    const { onRowClick } = await showList();
    await rest(screen.getByText('Bilal Ahmed'), 0);
    await waitFor(() => expect(onRowClick).toHaveBeenCalledTimes(1));
    await rest(screen.getByText('Ayesha Malik'), 550, 30);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens_when_the_browser_notices_the_finger_first_and_does_not_say_so', async () => {
    // Firefox and Safari: a contextmenu event without a pointer type.
    const { onRowClick } = await showList();
    const cell = screen.getByText('Bilal Ahmed');
    fireEvent.pointerDown(cell, { pointerType: 'touch', pointerId: 1, isPrimary: true, clientX: 40, clientY: 40 });
    fireEvent.contextMenu(cell, { button: 2, clientX: 40, clientY: 40 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('leaves_a_finger_that_rests_in_a_text_box_to_the_browser', async () => {
    await showList({
      columns: columns.map((c) =>
        c.field === 'city' ? { ...c, cellRenderer: () => <input aria-label="Note" /> } : c,
      ),
    });
    await rest(screen.getAllByRole('textbox', { name: 'Note' })[0]!, 550);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('has_no_button_where_a_row_has_no_actions', async () => {
    await showList({ onView: undefined, hideDefaultContextMenuItems: true });
    expect(screen.queryByRole('button', { name: 'Actions for this row' })).toBeNull();
  });
});

describe('the menu of a column', () => {
  it('opens_from_a_button_in_every_heading_and_the_heading_keeps_its_name', async () => {
    const { user } = await showList();
    // Phone cannot be sorted: its button is the only way in for the keyboard.
    for (const name of ['Name', 'City', 'Phone']) {
      const heading = screen.getByRole('columnheader', { name });
      expect(within(heading).getByRole('button', { name: `Options for ${name}` })).toBeInTheDocument();
    }
    const button = screen.getByRole('button', { name: 'Options for City' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem')[0]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(button).toHaveFocus();
  });

  it('does_not_sort_the_column_when_it_opens', async () => {
    const { user, fake } = await showList();
    const before = fake.http.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Options for City' }));
    expect(screen.getByRole('menuitem', { name: 'Sort ascending' })).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(fake.http).toHaveBeenCalledTimes(before);
  });

  it('opens_under_a_finger_that_rests_on_the_heading', async () => {
    await showList();
    await rest(screen.getByText('City'), 550);
    expect(screen.getByRole('menuitem', { name: 'Group by City' })).toBeInTheDocument();
  });

  it('opens_under_a_finger_that_is_not_quite_still', async () => {
    await showList();
    const heading = screen.getByRole('columnheader', { name: 'City' });
    // Clear of the edge that changes the width.
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 40));
    await rest(screen.getByText('City'), 550, 6);
    expect(screen.getByRole('menuitem', { name: 'Group by City' })).toBeInTheDocument();
  });
});

describe('where the menus are drawn', () => {
  it('stands_on_the_page_not_in_the_table', async () => {
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user } = await showList();
    const isOutside = (el: Element) => {
      expect(el.closest('table')).toBeNull();
      expect(el.closest('.grid-portal')!.parentElement).toBe(document.body);
    };

    await user.click(rowButton('Bilal Ahmed'));
    isOutside(screen.getByRole('menu'));
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Options for City' }));
    isOutside(screen.getByRole('menu'));
    await user.click(screen.getByRole('menuitem', { name: 'Choose columns' }));
    isOutside(await screen.findByRole('dialog'));

    // React says so when a <div> is put into a <table>.
    expect(complaints.mock.calls.filter(([text]) => /cannot (be|appear)|validateDOMNesting/.test(String(text)))).toEqual([]);
  });
});

/** A screen that keeps the person's choice of columns, as every list of the app does. */
function ListWithSettings() {
  const { columns: chosen, updateColumns, columnsReady } = useGridSettings('patients', columns);
  return (
    <ServerGrid
      gridId="patients"
      columns={chosen}
      columnsReady={columnsReady}
      onColumnsChange={updateColumns}
      serverSide
      apiUrl="/api/patients"
    />
  );
}

describe('grouping', () => {
  it('hides_the_column_only_while_grouped_and_saves_it_as_shown', async () => {
    const fake = createFakeAdapters({ rows, access: { columns: columns.map((column) => listed(column.field)) } });
    renderWithAdapters(<ListWithSettings />, fake.adapters);
    await screen.findByText('Bilal Ahmed', {}, { timeout: 4000 });
    const user = userEvent.setup();
    const headings = () => screen.getAllByRole('columnheader').map((heading) => heading.textContent?.trim()).filter(Boolean);
    expect(headings()).toEqual(['Name', 'City', 'Phone']);

    await user.click(screen.getByRole('button', { name: 'Options for City' }));
    await user.click(screen.getByRole('menuitem', { name: 'Group by City' }));
    expect(headings()).toEqual(['Name', 'Phone']);

    // The list of columns still has it as chosen, and says where it went.
    await user.click(screen.getByRole('button', { name: 'Options for Name' }));
    await user.click(screen.getByRole('menuitem', { name: 'Choose columns' }));
    const chooser = await screen.findByRole('dialog');
    const city = chooser.querySelector<HTMLElement>('[data-chooser-field="city"]')!;
    expect(within(city).getByRole('checkbox')).toBeChecked();
    expect(city).toHaveTextContent('Grouped by');
    await user.click(within(chooser.querySelector<HTMLElement>('[data-chooser-field="phone"]')!).getByRole('checkbox'));
    await user.click(within(chooser).getByRole('button', { name: /apply|save|done/i }));

    await waitFor(() => expect(fake.saveMine).toHaveBeenCalled(), { timeout: 4000 });
    for (const [saved] of fake.saveMine.mock.calls) {
      expect(saved.columns.find((c: any) => c.field === 'city').allowedToView).toBe(true);
    }
    expect(fake.saveMine.mock.lastCall![0].columns.find((c: any) => c.field === 'phone').allowedToView).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Remove City grouping' }));
    expect(headings()).toEqual(['Name', 'City']);
  });
});

/** The saved settings of the list, with its columns in this order; never saved without a date. */
const order = (fields: string[], lastModified: string | null) => ({
  isSuccess: true,
  statusCode: 200,
  message: '',
  response: {
    gridId: 'patients',
    lastModified,
    columns: fields.map((field, index) => listed(field, lastModified ? { sortOrder: index } : {})),
  },
});
const firstHeading = () => screen.getAllByRole('columnheader')[0]!;

describe('Reset to default', () => {
  it('puts_the_columns_back_at_once_and_saves_nothing', async () => {
    const fake = createFakeAdapters({ rows });
    fake.getMine.mockResolvedValue(order(['city', 'name', 'phone'], '2026-12-01T00:00:00Z'));
    renderWithAdapters(<ListWithSettings />, fake.adapters);
    await screen.findByText('Bilal Ahmed', {}, { timeout: 4000 });
    expect(firstHeading()).toHaveTextContent('City');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Options for City' }));
    await user.click(screen.getByRole('menuitem', { name: 'Choose columns' }));
    fake.getMine.mockResolvedValue(order(['name', 'city', 'phone'], null));
    await user.click(await screen.findByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(firstHeading()).toHaveTextContent('Name'));

    // Longer than the wait before a choice is saved.
    await act(() => new Promise((resolve) => setTimeout(resolve, 1300)));
    expect(fake.saveMine).not.toHaveBeenCalled();
  });
});

describe('the count a screen shows above its list', () => {
  it('is_not_told_there_are_no_rows_before_there_is_an_answer', async () => {
    const fake = createFakeAdapters();
    let answer!: (value: unknown) => void;
    fake.http.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const onDataChange = vi.fn<(rows: any[]) => void>();
    renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/patients" onDataChange={onDataChange} />,
      fake.adapters,
    );
    await waitFor(() => expect(fake.http).toHaveBeenCalled());
    expect(onDataChange).not.toHaveBeenCalled();
    answer(envelope(rows));
    await waitFor(() => expect(onDataChange).toHaveBeenCalled());
    expect(onDataChange.mock.calls[0]![0]).toHaveLength(2);
  });

  it('is_told_when_the_rows_could_not_be_fetched', async () => {
    const fake = createFakeAdapters();
    fake.http.mockRejectedValue(new Error('Service unavailable'));
    const told: string[] = [];
    renderWithAdapters(
      <ServerGrid
        gridId="patients"
        columns={columns}
        serverSide
        apiUrl="/api/patients"
        onDataChange={(list) => told.push(`${list.length} rows`)}
        onLoadFailed={() => told.push('failed')}
      />,
      fake.adapters,
    );
    // The failure is the last word, and the export dialog names no number.
    await waitFor(() => expect(told.at(-1)).toBe('failed'), { timeout: 4000 });
    expect(getGridTotalPeek('patients')?.()).toBeNull();

    fake.http.mockResolvedValue(envelope(rows));
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(told.at(-1)).toBe('2 rows'), { timeout: 4000 });
    expect(getGridTotalPeek('patients')?.()).toBe(2);
  });
});
