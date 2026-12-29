import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import type { Column } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters, requestParams } from '../test/fakeAdapters';

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];

describe('ServerGrid smoke', () => {
  it('renders the rows the server returns', async () => {
    const fake = createFakeAdapters({
      rows: [
        { id: 1, name: 'Cola 330ml' },
        { id: 2, name: 'Bread' },
      ],
      access: { columns: [listed('id'), listed('name')] },
    });
    renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" pagination headerSearch />,
      fake.adapters,
    );
    expect(await screen.findByText('Cola 330ml')).toBeInTheDocument();
    expect(screen.getByText('Bread')).toBeInTheDocument();
    await waitFor(() => expect(fake.http).toHaveBeenCalledTimes(1));
    expect(requestParams(fake.http, 0)).toMatchObject({ startRow: 0, endRow: 10 });
  });
});
