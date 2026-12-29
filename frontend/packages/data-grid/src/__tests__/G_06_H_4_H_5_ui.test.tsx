import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { PackageOpen } from 'lucide-react';
import ServerGrid from '../ServerGrid';
import type { ServerGridProps } from '../index';
import type { Column } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters } from '../test/fakeAdapters';

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];

const EMOJI = /[⚠🔄📋☰]/u;

describe('G-6 lucide icons instead of Font Awesome and emoji', () => {
  it('G_06_the_sort_indicator_and_column_menu_render_svg_icons_not_fa_classes', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }], access: { columns: [listed('id'), listed('name')] } });
    const { container } = renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" defaultSortColumn="name" />,
      fake.adapters,
    );
    await screen.findByText('A');
    expect(container.querySelector('[class*="fa-"]')).toBeNull();
    // Unsorted column: the both-ways arrow; sorted column: the up arrow.
    expect(container.querySelector('th[data-field="id"] .sort-icon svg.lucide')).not.toBeNull();
    expect(container.querySelector('th[data-field="name"] .sort-icon [aria-label="Sorted ascending"]')).not.toBeNull();

    fireEvent.contextMenu(screen.getByText('Name'));
    const menu = (await screen.findByText('Choose columns')).closest('.column-context-menu')!;
    const icons = menu.querySelectorAll('.column-menu-icon');
    expect(icons.length).toBeGreaterThanOrEqual(8);
    icons.forEach((icon) => expect(icon.querySelector('svg')).not.toBeNull());
    expect(menu.querySelector('i')).toBeNull();
  });

  it('G_06_the_error_and_empty_states_use_icons_not_emoji', async () => {
    const failing = createFakeAdapters();
    failing.http.mockRejectedValue(new Error('boom'));
    const { container, unmount } = renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/products" />,
      failing.adapters,
    );
    const retry = await screen.findByRole('button', { name: /try again/i }, { timeout: 4000 });
    expect(container.textContent).not.toMatch(EMOJI);
    expect(retry.querySelector('svg.lucide')).not.toBeNull();
    unmount();

    const empty = createFakeAdapters({ rows: [] });
    const view = renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, empty.adapters);
    await screen.findByText('No records');
    expect(view.container.textContent).not.toMatch(EMOJI);
  });
});

describe('H-4 grid notifications go through the toast adapter', () => {
  it('H_4_a_fetch_error_is_raised_through_adapters_toast', async () => {
    const fake = createFakeAdapters();
    fake.http.mockRejectedValue(Object.assign(new Error('nope'), { response: { status: 500, data: { message: 'Internal error' } } }));
    const { container } = renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    await waitFor(() => expect(fake.toast).toHaveBeenCalledWith('Server error (500): Internal error', 'error'));
    // …and the grid does not draw its own toast on top.
    expect(container.querySelector('.dg-toast')).toBeNull();
  });

  it('H_4_an_empty_list_is_said_in_the_table_and_raises_no_toast', async () => {
    const fake = createFakeAdapters({ rows: [] });
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    expect(await screen.findByText('No records')).toBeInTheDocument();
    expect(fake.toast).not.toHaveBeenCalled();
  });

  it('H_4_the_grids_own_toast_is_only_a_fallback_when_no_adapter_is_given', async () => {
    const fake = createFakeAdapters({ withToast: false });
    fake.http.mockRejectedValue(new Error('offline'));
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    await waitFor(() => expect(document.querySelector('.dg-toast')).not.toBeNull(), { timeout: 4000 });
    expect(document.querySelector('.dg-toast')!.textContent).toContain('offline');
  });

  it('H_4_host_translations_are_used_for_grid_messages', async () => {
    const fake = createFakeAdapters({ rows: [] });
    fake.adapters.i18n = { t: (key: string) => (key === 'grid.load.empty' ? 'Hakuna data' : key) };
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    expect(await screen.findByText('Hakuna data')).toBeInTheDocument();
  });
});

describe('H-5 declared props are honoured', () => {
  it('H_5_emptyMessage_and_emptyIcon_are_rendered', async () => {
    const fake = createFakeAdapters({ rows: [] });
    renderWithAdapters(
      <ServerGrid
        columns={columns}
        serverSide
        apiUrl="/api/products"
        emptyMessage="No products yet"
        emptyIcon={<PackageOpen data-testid="empty-icon" />}
      />,
      fake.adapters,
    );
    expect(await screen.findByText('No products yet')).toBeInTheDocument();
    expect(screen.getByTestId('empty-icon')).toBeInTheDocument();
    expect(screen.queryByText('No records')).not.toBeInTheDocument();
  });

  it('H_5_ServerGridProps_is_exported_from_the_package_index', () => {
    const props: ServerGridProps = { columns, serverSide: true, apiUrl: '/api/products', emptyMessage: 'x' };
    expect(props.emptyMessage).toBe('x');
  });
});
