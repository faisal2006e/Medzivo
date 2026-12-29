import { describe, expect, it, vi } from 'vitest';
import { createPortal } from 'react-dom';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import { useGridSettings } from '../settings/useGridSettings';
import type { Column } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters, requestParams } from '../test/fakeAdapters';

const WAIT = { timeout: 4000 };

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];
const rows = [
  { id: 1, name: 'First' },
  { id: 2, name: 'Second' },
];

describe('sorting from the header', () => {
  it('a heading sorts with Enter and says its direction in aria-sort', async () => {
    const fake = createFakeAdapters({ rows });
    const { container } = renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/products" />,
      fake.adapters,
    );
    await screen.findByText('First');
    const heading = container.querySelector('th[data-field="name"]')!;
    expect(heading.getAttribute('aria-sort')).toBe('none');

    const label = heading.querySelector<HTMLElement>('.header-title')!;
    expect(label.tabIndex).toBe(0);
    fireEvent.keyDown(label, { key: 'Enter' });

    await waitFor(() => expect(fake.http).toHaveBeenCalledTimes(2), WAIT);
    expect(requestParams(fake.http, 1)).toMatchObject({ sortColumn: 'name', sortDirection: 'asc' });
    expect(heading.getAttribute('aria-sort')).toBe('ascending');
  });
});

describe('reaching and opening a row', () => {
  const open = async (extra: Partial<React.ComponentProps<typeof ServerGrid>> = {}) => {
    const onRowClick = vi.fn<(row: any) => void>();
    const onRowDoubleClick = vi.fn<(row: any) => void>();
    const fake = createFakeAdapters({ rows });
    renderWithAdapters(
      <ServerGrid
        columns={columns}
        serverSide
        apiUrl="/api/products"
        onRowClick={onRowClick}
        onRowDoubleClick={onRowDoubleClick}
        {...extra}
      />,
      fake.adapters,
    );
    await screen.findByText('First');
    return { onRowClick, onRowDoubleClick };
  };

  it('Enter opens the row that has the focus, and the arrows move between rows', async () => {
    const { onRowDoubleClick } = await open();
    const first = screen.getByText('First').closest('tr')!;
    const second = screen.getByText('Second').closest('tr')!;
    // One stop for the Tab key; the arrows do the rest.
    expect(first.tabIndex).toBe(0);
    expect(second.tabIndex).toBe(-1);

    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: 'Enter' });
    expect(onRowDoubleClick).toHaveBeenCalledTimes(1);
    expect(onRowDoubleClick.mock.calls[0][0]).toMatchObject({ id: 2 });
  });

  it('Enter does what a click does where nothing else opens a row', async () => {
    const { onRowClick } = await open({ onRowDoubleClick: undefined });
    const first = screen.getByText('First').closest('tr')!;
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });

  it('a click still chooses a row and a double-click still opens it', async () => {
    const { onRowClick, onRowDoubleClick } = await open();
    fireEvent.click(screen.getByText('First'));
    fireEvent.doubleClick(screen.getByText('First'));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowDoubleClick).toHaveBeenCalledTimes(1);
  });

  it('a link or a button in a cell keeps its click to itself', async () => {
    const pressed = vi.fn<() => void>();
    const { onRowClick, onRowDoubleClick } = await open({
      columns: [
        columns[0],
        {
          ...columns[1],
          cellRenderer: (value: string) => (
            <>
              <a href="#record">{value}</a>
              <button type="button" onClick={pressed}>
                Call {value}
              </button>
            </>
          ),
        },
      ],
    });
    for (const target of [screen.getByText('First'), screen.getByText('Call First')]) {
      fireEvent.click(target);
      fireEvent.doubleClick(target);
    }
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(onRowDoubleClick).not.toHaveBeenCalled();
  });
});

describe('the row menu', () => {
  const openMenu = async (pointerType: string) => {
    const onRowClick = vi.fn<(row: any) => void>();
    const fake = createFakeAdapters({ rows });
    renderWithAdapters(
      <ServerGrid
        columns={columns}
        serverSide
        apiUrl="/api/products"
        onRowClick={onRowClick}
        onView={vi.fn<(row: any) => void>()}
      />,
      fake.adapters,
    );
    const press = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    Object.defineProperty(press, 'pointerType', { value: pointerType });
    fireEvent(await screen.findByText('First'), press);
    expect(await screen.findByText('View details')).toBeInTheDocument();
    return onRowClick;
  };

  it('chooses the row it acts on', async () => {
    expect(await openMenu('mouse')).toHaveBeenCalledTimes(1);
  });

  it('a long press only opens the menu: a tap may mean "open the record"', async () => {
    expect(await openMenu('touch')).not.toHaveBeenCalled();
  });
});

describe('an empty table', () => {
  it('says that nothing matches while a search is on, and offers to clear it', async () => {
    const fake = createFakeAdapters({ rows });
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" headerSearch />, fake.adapters);
    await screen.findByText('First');

    fake.http.mockResolvedValueOnce({
      data: { isSuccess: true, message: '', response: { data: [], totalRecords: 2, recordsFiltered: 0 } },
      status: 200,
    });
    const search = document.querySelector<HTMLInputElement>('.header-search-row input:not([type="number"])')!;
    fireEvent.change(search, { target: { value: 'zzz' } });

    const clear = await screen.findByText('Clear filters', {}, WAIT);
    expect(screen.getByText('Nothing matches these filters.')).toBeInTheDocument();
    // The box that emptied the table is still there to be corrected.
    expect(document.contains(search)).toBe(true);
    expect(fake.toast).not.toHaveBeenCalled();

    fireEvent.click(clear);
    expect(await screen.findByText('First', {}, WAIT)).toBeInTheDocument();
    expect(search.value).toBe('');
  });
});

describe('the totals row', () => {
  const totals = () => document.querySelector('.grid-footer-table');

  it('is drawn only once a column has a total, and the column menu can choose one', async () => {
    const fake = createFakeAdapters({ rows });
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    await screen.findByText('First');
    expect(totals()).toBeNull();

    fireEvent.contextMenu(screen.getByText('ID'));
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByText('Total'));
    fireEvent.click(await screen.findByText('Sum'));
    await waitFor(() => expect(totals()).not.toBeNull());
    expect(totals()!.textContent).toContain('3');
  });

  it('is there from the start for a column that comes with one', async () => {
    const fake = createFakeAdapters({ rows });
    renderWithAdapters(
      <ServerGrid
        columns={[{ ...columns[0], defaultAggregate: 'sum' }, columns[1]]}
        serverSide
        apiUrl="/api/products"
      />,
      fake.adapters,
    );
    await screen.findByText('First');
    await waitFor(() => expect(totals()).not.toBeNull());
  });
});

describe('the totals row of a table that is scrolled sideways', () => {
  it('starts where the table stands, so the first total is under its own column', async () => {
    const fake = createFakeAdapters({ rows });
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    await screen.findByText('First');
    document.querySelector('.grid-table-container')!.scrollLeft = 120;

    fireEvent.contextMenu(screen.getByText('ID'));
    fireEvent.click(within(await screen.findByRole('menu')).getByText('Total'));
    fireEvent.click(await screen.findByText('Sum'));
    await waitFor(() => expect(document.querySelector('.grid-footer-table')).not.toBeNull());
    expect(document.querySelector('.grid-footer-aggregation-wrapper')!.scrollLeft).toBe(120);
  });
});

describe('grouping', () => {
  it('names a group with the words its cells show', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'inConsultation' }] });
    renderWithAdapters(
      <ServerGrid
        columns={[columns[0], { ...columns[1], cellRenderer: () => <span><i aria-hidden="true" />With the doctor</span> }]}
        serverSide
        apiUrl="/api/products"
      />,
      fake.adapters,
    );
    await screen.findByText('With the doctor');
    fireEvent.contextMenu(screen.getByText('Name'));
    fireEvent.click(await screen.findByText('Group by Name'));
    expect(await screen.findByText('Name: With the doctor (1)')).toBeInTheDocument();
  });

  it('keeps two parts of a cell apart, and reads a component by its label', async () => {
    const Status = ({ label }: { label: string }) => <b>{label}</b>;
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'resultEntered' }] });
    const view = renderWithAdapters(
      <ServerGrid
        columns={[
          columns[0],
          {
            ...columns[1],
            cellRenderer: () => (
              <span>
                <Status label="To be verified" />
                <i>Urgent</i>
              </span>
            ),
          },
        ]}
        serverSide
        apiUrl="/api/products"
      />,
      fake.adapters,
    );
    await screen.findByText('To be verified');
    fireEvent.contextMenu(screen.getByText('Name'));
    fireEvent.click(await screen.findByText('Group by Name'));
    await waitFor(() =>
      expect(view.container.querySelector('.group-header-text')?.textContent).toBe(
        'Name: To be verified Urgent (1)',
      ),
    );
  });
});

describe('grouping a list that asks only for the columns it shows', () => {
  function LeanList() {
    const settings = useGridSettings('products', columns);
    return (
      <ServerGrid
        gridId="products"
        columns={settings.columns}
        columnsReady={settings.columnsReady}
        leanPayload
        requiredFields={['id']}
        serverSide
        apiUrl="/api/products"
        onColumnsChange={settings.updateColumns}
        onColumnVisibilityChange={settings.updateColumnVisibility}
      />
    );
  }

  it('still asks for the field it is grouped by, whose column is hidden', async () => {
    const fake = createFakeAdapters({ rows, access: { columns: [listed('id'), listed('name')] } });
    const view = renderWithAdapters(<LeanList />, fake.adapters);
    await screen.findByText('First');
    fireEvent.contextMenu(screen.getByText('Name'));
    fireEvent.click(await screen.findByText('Group by Name'));
    expect(await screen.findByText('Name: First (1)')).toBeInTheDocument();
    expect(view.container.querySelector('th[data-field="name"]')).toBeNull();
    // Long enough for the request that hiding a column sends.
    await new Promise((resolve) => setTimeout(resolve, 700));
    const last = fake.http.mock.calls.length - 1;
    expect(String(requestParams(fake.http, last).columns).split(',')).toContain('name');
  });

  it('a group of "No" is not a group of unknowns', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: false }, { id: 2, name: null }] });
    renderWithAdapters(
      <ServerGrid
        columns={[columns[0], { ...columns[1], dataType: 'boolean' }]}
        serverSide
        apiUrl="/api/products"
      />,
      fake.adapters,
    );
    await screen.findByText('1');
    fireEvent.contextMenu(screen.getByText('Name'));
    fireEvent.click(await screen.findByText('Group by Name'));
    expect(await screen.findByText('Name: No (1)')).toBeInTheDocument();
    expect(await screen.findByText('Name: Unknown (1)')).toBeInTheDocument();
  });
});

describe('menus', () => {
  it('the column menu is a menu: items, arrow keys, Escape', async () => {
    const fake = createFakeAdapters({ rows });
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    await screen.findByText('First');
    fireEvent.contextMenu(screen.getByText('Name'));

    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.length).toBeGreaterThan(5);
    items[0].focus();
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
});

describe('the filter panel', () => {
  /** A host date field whose calendar is drawn on <body>, as the app's own is. */
  const HostDate: NonNullable<ReturnType<typeof createFakeAdapters>['adapters']['DateInput']> = ({
    value,
    onChange,
    ariaLabel,
    className,
    onKeyDown,
  }) => (
    <>
      <input aria-label={ariaLabel} className={className} value={value} readOnly onKeyDown={onKeyDown} />
      {createPortal(
        <button type="button" onClick={() => onChange('2026-12-03')}>
          3 December
        </button>,
        document.body,
      )}
    </>
  );
  const openFilter = async (heading: string) => {
    fireEvent.contextMenu(screen.getByText(heading));
    fireEvent.click(within(await screen.findByRole('menu')).getByText('Filter'));
    return screen.findByRole('dialog');
  };

  it('asks for a day in the field of the host, and stays open while its calendar is used', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'First', born: '1990-01-02' }] });
    fake.adapters.DateInput = HostDate;
    renderWithAdapters(
      <ServerGrid
        columns={[...columns, { field: 'born', headerName: 'Born', width: 120, dataType: 'date', filterable: true }]}
        serverSide
        apiUrl="/api/patients"
      />,
      fake.adapters,
    );
    await screen.findByText('First');
    const panel = await openFilter('Born');
    expect(panel.querySelector('input[type="date"]')).toBeNull();

    const day = screen.getByText('3 December');
    fireEvent.mouseDown(day);
    fireEvent.click(day);
    expect(screen.getByRole('dialog')).toBe(panel);

    fireEvent.keyDown(within(panel).getByLabelText('Value'), { key: 'Enter' });
    await waitFor(() => expect(fake.http).toHaveBeenCalledTimes(2), WAIT);
    expect(JSON.stringify(requestParams(fake.http, 1))).toContain('2026-12-03');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on a press outside, and gives the focus back to the heading', async () => {
    const fake = createFakeAdapters({ rows });
    const { container } = renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/products" />,
      fake.adapters,
    );
    await screen.findByText('First');
    const label = container.querySelector<HTMLElement>('th[data-field="name"] .header-title')!;
    label.focus();
    const panel = await openFilter('Name');
    expect(panel.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(label);

    await openFilter('Name');
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
