import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import type { Column } from '../types/grid';
import { createFakeAdapters, renderWithAdapters } from '../test/fakeAdapters';

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number' },
  { field: 'name', headerName: 'Name', width: 150 },
];

const rowsArea = (container: HTMLElement) => container.querySelector<HTMLElement>('.grid-table-container')!;

describe('viewport fitting', () => {
  it('a page-filling grid clamps its rows area to the window', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }] });
    const { container } = renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    await screen.findByText('A');

    // jsdom has no layout (top 0), so the clamp is the window height less the chrome below the grid.
    // Measured in an effect, which runs after the commit that shows the row — so it is waited for:
    // on a busy machine the row and the grid can arrive in one commit.
    await waitFor(() => expect(Number.parseFloat(rowsArea(container).style.maxHeight)).toBeGreaterThan(120));
    expect(Number.parseFloat(rowsArea(container).style.maxHeight)).toBeLessThan(window.innerHeight);
  });

  it('a framed grid is left to its frame instead of being measured against the window', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }] });
    const { container } = renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/products" fitToViewport={false} />,
      fake.adapters,
    );
    await screen.findByText('A');

    expect(rowsArea(container).style.maxHeight).toBe('');
  });

  it('an autoHeight grid keeps its own cap', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }] });
    const { container } = renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/products" autoHeight maxBodyHeight={300} />,
      fake.adapters,
    );
    await screen.findByText('A');

    expect(rowsArea(container).style.maxHeight).toBe('300px');
  });
});
