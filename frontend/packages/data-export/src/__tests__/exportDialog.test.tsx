import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GridAdapterProvider, type Column, type GridAdapters } from '@medicore/data-grid';
import ExportModal, { type ExportModalProps } from '../ExportModal';
import { ExportNotificationProvider } from '../ExportNotification';
import { buildCsvContent, exportToCSVWithColumns } from '../formats/csv';
import { exportToExcelWithColumns } from '../formats/excel';
import { generatePDFBlob } from '../formats/pdf';
import { listNameInSentence } from '../words';

/**
 * The export dialog as somebody uses it: a file type, the columns, the paper for
 * a PDF, a preview on request, and one Export button that makes the chosen file.
 */

vi.mock('../formats/csv', async (original) => ({
  ...(await original<typeof import('../formats/csv')>()),
  exportToCSVWithColumns: vi.fn<typeof exportToCSVWithColumns>(),
}));
vi.mock('../formats/excel', async (original) => ({
  ...(await original<typeof import('../formats/excel')>()),
  exportToExcelWithColumns: vi.fn<typeof exportToExcelWithColumns>(),
}));
vi.mock('../formats/pdf', async (original) => ({
  ...(await original<typeof import('../formats/pdf')>()),
  generatePDFBlob: vi.fn<typeof generatePDFBlob>(() => new Blob(['%PDF'])),
}));

const columns: Column[] = [
  { field: 'name', headerName: 'Name', width: 150 },
  { field: 'phone', headerName: 'Phone', width: 150 },
  { field: 'secret', headerName: 'Secret', width: 150, exportable: false },
  { field: 'actions', headerName: 'Actions', width: 50 },
];
const rows = [
  { name: 'Ayesha', phone: '1', registered: '2026-03-04' },
  { name: 'Bilal', phone: '2', registered: '2026-03-20' },
];

/** The dialog never asks the host for anything but words and, when there is one, the printer. */
const adapters = (print?: GridAdapters['print']) =>
  ({ i18n: { t: (key: string) => key }, print }) as unknown as GridAdapters;

function Host({ print, ...props }: Partial<ExportModalProps> & { print?: GridAdapters['print'] }) {
  const [open, setOpen] = useState(false);
  return (
    <GridAdapterProvider adapters={adapters(print)}>
      <ExportNotificationProvider>
        <button type="button" onClick={() => setOpen(true)}>
          Open it
        </button>
        <ExportModal
          columns={columns}
          data={rows}
          filename="patients"
          pdfOptions={{ title: 'Patients' }}
          {...props}
          isOpen={open}
          onClose={() => setOpen(false)}
        />
      </ExportNotificationProvider>
    </GridAdapterProvider>
  );
}

async function openDialog(props: Parameters<typeof Host>[0] = {}) {
  const user = userEvent.setup();
  render(<Host {...props} />);
  await user.click(screen.getByRole('button', { name: 'Open it' }));
  return { user, dialog: await screen.findByRole('dialog') };
}

beforeEach(() => {
  vi.mocked(exportToCSVWithColumns).mockClear();
  vi.mocked(exportToExcelWithColumns).mockClear();
  vi.mocked(generatePDFBlob).mockClear();
  URL.createObjectURL = vi.fn<(blob: Blob | MediaSource) => string>(() => 'blob:made');
  URL.revokeObjectURL = vi.fn<(url: string) => void>();
  // jsdom would try to follow the download link.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

describe('the export dialog', () => {
  it('is_a_modal_dialog_named_after_the_list', async () => {
    const { dialog } = await openDialog();
    expect(dialog).toHaveAccessibleName('Export patients');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(listNameInSentence('SMS log')).toBe('SMS log');
    expect(listNameInSentence('X-rays')).toBe('X-rays');
  });

  it('makes_the_file_that_is_chosen_with_one_export_button', async () => {
    const { user, dialog } = await openDialog();
    const exportButton = within(dialog).getByRole('button', { name: 'Export' });

    expect(within(dialog).getByRole('radio', { name: 'Excel' })).toBeChecked();
    await user.click(exportButton);
    await screen.findByText('Excel file downloaded with 2 records.');
    expect(exportToExcelWithColumns).toHaveBeenCalledWith(expect.any(Array), 'patients', expect.any(Array), [
      'name',
      'phone',
    ]);

    await user.click(within(dialog).getByRole('radio', { name: 'CSV' }));
    await user.click(exportButton);
    await screen.findByText('CSV file downloaded with 2 records.');
    expect(exportToCSVWithColumns).toHaveBeenCalledTimes(1);

    await user.click(within(dialog).getByRole('radio', { name: 'PDF' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Portrait' }));
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Size' }), 'a5');
    await user.click(exportButton);
    await screen.findByText('PDF downloaded with 2 records.');
    expect(generatePDFBlob).toHaveBeenCalledTimes(1);
    expect(vi.mocked(generatePDFBlob).mock.calls[0][3]).toMatchObject({
      title: 'Patients',
      orientation: 'portrait',
      pageSize: 'a5',
    });
    expect(exportToExcelWithColumns).toHaveBeenCalledTimes(1);
  });

  it('exports_the_ticked_columns_and_needs_at_least_one', async () => {
    const { user, dialog } = await openDialog();
    // Neither a column that may not leave the app nor the row's buttons are offered.
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(2);

    await user.click(within(dialog).getByRole('button', { name: 'Select none' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose at least one column.');
    expect(within(dialog).getByRole('button', { name: 'Export' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Print' })).toBeDisabled();

    await user.click(within(dialog).getByRole('checkbox', { name: 'Phone' }));
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(exportToExcelWithColumns).toHaveBeenCalled());
    // The writer is told which columns; the rows it reads them from are whole.
    expect(vi.mocked(exportToExcelWithColumns).mock.calls[0]).toEqual([rows, 'patients', expect.any(Array), ['phone']]);

    await user.click(within(dialog).getByRole('button', { name: 'Select all' }));
    expect(within(dialog).getByRole('checkbox', { name: 'Name' })).toBeChecked();
  });

  it('writes_a_cell_that_reads_a_field_nobody_ticked', async () => {
    // A blood pressure: the list shows both figures in one column.
    const { user, dialog } = await openDialog({
      columns: [
        { field: 'name', headerName: 'Name', width: 150 },
        {
          field: 'systolic',
          headerName: 'Blood pressure',
          width: 150,
          exportText: (value, row) => `${value}/${row?.diastolic ?? '?'}`,
        },
      ],
      data: [{ name: 'Ayesha', systolic: 135, diastolic: 82 }],
    });
    await user.click(within(dialog).getByRole('radio', { name: /CSV/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(exportToCSVWithColumns).toHaveBeenCalled());
    const [data, , offered, ticked] = vi.mocked(exportToCSVWithColumns).mock.calls[0];
    const written = buildCsvContent(data, offered.filter((column) => ticked.includes(column.field)));
    expect(written).toContain('Ayesha,135/82');
    expect(written).not.toContain('Diastolic');
  });

  it('asks_for_the_paper_only_when_the_pages_are_made_here', async () => {
    const { user, dialog } = await openDialog();
    expect(within(dialog).queryByRole('combobox', { name: 'Size' })).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'PDF' }));
    expect(within(dialog).getAllByRole('combobox', { name: 'Size' })).toHaveLength(1);
  });

  it('asks_for_the_paper_when_print_goes_to_the_clinics_own_printer', async () => {
    const { dialog } = await openDialog({
      print: {
        health: async () => ({ isPaired: true }),
        listPrinters: async () => [{ name: 'Front desk' }],
        getMapping: () => 'Front desk',
        print: vi.fn<() => Promise<never>>(),
      } as unknown as GridAdapters['print'],
    });
    expect(await within(dialog).findByRole('button', { name: 'Print to Front desk' })).toBeEnabled();
    expect(within(dialog).getByRole('combobox', { name: 'Size' })).toHaveValue('a4');
  });

  it('draws_the_preview_only_when_it_is_asked_for', async () => {
    const { user, dialog } = await openDialog();
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(generatePDFBlob).not.toHaveBeenCalled();

    const toggle = within(dialog).getByRole('button', { name: 'Show preview' });
    await user.click(toggle);
    expect(await within(dialog).findByTitle('PDF Preview')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(dialog).getByRole('button', { name: 'Hide preview' }));
    expect(within(dialog).queryByTitle('PDF Preview')).toBeNull();
  });

  it('filters_the_rows_by_dates_and_words', async () => {
    const { user, dialog } = await openDialog({
      filters: [
        { type: 'dateRange', field: 'registered', label: 'Registered', defaultFrom: '2026-03-01', defaultTo: '2026-03-10' },
        { type: 'text', field: 'name', label: 'Name' },
      ],
    });
    expect(within(dialog).getByRole('group', { name: /Registered/ })).toBeInTheDocument();
    expect(within(dialog).getByPlaceholderText('From date')).toHaveValue('2026-03-01');

    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(exportToExcelWithColumns).toHaveBeenCalled());
    expect(vi.mocked(exportToExcelWithColumns).mock.calls[0][0]).toEqual([rows[0]]);

    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'zzz');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await screen.findByText('No records match these choices. Change them and try again.');
  });
});

describe('the export dialog and the keyboard', () => {
  it('takes_the_focus_keeps_it_and_gives_it_back', async () => {
    const { user, dialog } = await openDialog();
    expect(within(dialog).getByRole('radio', { name: 'Excel' })).toHaveFocus();

    await user.tab({ shift: true });
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(within(dialog).getByRole('button', { name: 'Export' })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open it' })).toHaveFocus();
  });

  it('closes_alone_not_with_the_drawer_it_was_opened_from', async () => {
    const drawerHears = vi.fn<(event: KeyboardEvent) => void>();
    document.addEventListener('keydown', drawerHears);
    const { user } = await openDialog();
    drawerHears.mockClear();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(drawerHears).not.toHaveBeenCalled();
    document.removeEventListener('keydown', drawerHears);
  });
});
