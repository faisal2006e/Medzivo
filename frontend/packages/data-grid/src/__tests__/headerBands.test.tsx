import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import type { Column } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters } from '../test/fakeAdapters';

/**
 * Header bands come from `Column.group` alone. The source grid guessed them
 * from field names for a tender report, so an account ledger's `debit` column
 * sat under an "Actual Cash" band.
 */
describe('header bands', () => {
  it('never guesses a band from a field name', async () => {
    const columns: Column[] = [
      { field: 'debit', headerName: 'Paid', width: 120, dataType: 'number' },
      { field: 'credit', headerName: 'Billed', width: 120, dataType: 'number' },
      { field: 'cash', headerName: 'Cash', width: 120, dataType: 'number' },
      { field: 'gift', headerName: 'Gift', width: 120, dataType: 'number' },
    ];
    const fake = createFakeAdapters({
      rows: [{ id: 1, debit: 24.88, credit: 0, cash: 0, gift: 0 }],
      access: { columns: [listed('debit'), listed('credit'), listed('cash'), listed('gift')] },
    });
    renderWithAdapters(
      <ServerGrid gridId="supplier-ledger" columns={columns} serverSide apiUrl="/api/ledger" />,
      fake.adapters,
    );

    expect(await screen.findAllByText('24.88')).not.toHaveLength(0);
    expect(screen.queryByText(/actual cash/i)).not.toBeInTheDocument();
  });

  it('still draws a band a column asks for', async () => {
    const columns: Column[] = [
      { field: 'amex', headerName: 'AMEX', width: 120, dataType: 'number', group: 'Cards' },
      { field: 'visa', headerName: 'Visa', width: 120, dataType: 'number', group: 'Cards' },
    ];
    const fake = createFakeAdapters({
      rows: [{ id: 1, amex: 5, visa: 7 }],
      access: { columns: [listed('amex'), listed('visa')] },
    });
    renderWithAdapters(
      <ServerGrid gridId="tenders" columns={columns} serverSide apiUrl="/api/tenders" />,
      fake.adapters,
    );

    // The header re-renders as column access settles; wait for the settled one.
    await waitFor(() => expect(screen.getByText('Cards')).toBeInTheDocument());
  });
});
