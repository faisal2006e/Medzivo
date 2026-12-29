import React, { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { GridAdapterProvider, gridFormat, type Column, type GridAdapters } from '@medicore/data-grid';
import { escapeHtml } from '../print/escapeHtml';
import { buildPrintDocument, printCellText } from '../print/printDocument';
import { useExportHandlers } from '../hooks/useExportHandlers';
import ExportModal from '../ExportModal';
import { ExportNotificationProvider } from '../ExportNotification';

const SCRIPT = '<script>alert("pwned")</script>';
const IMG = `<img src=x onerror="alert('pwned')">`;

/** No live markup from the payloads may survive into the document. */
function expectInert(html: string) {
  expect(html).not.toContain('<script>alert');
  expect(html).not.toContain('<img src=x');
  expect(html).toContain('&lt;script&gt;alert(&quot;pwned&quot;)&lt;/script&gt;');
  expect(html).toContain('&lt;img src=x onerror=&quot;alert(&#39;pwned&#39;)&quot;&gt;');
}

describe('G-8 print documents escape every value (unit)', () => {
  it('G_08_escapeHtml_escapes_the_five_html_special_characters', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(0)).toBe('0');
  });

  it('a_date_drawn_as_a_link_is_printed_in_the_hosts_format', () => {
    const at = '2026-12-30T06:30:00.000Z';
    const link = (value: string) => <a href="/visit">{value}</a>;
    expect(printCellText({ dataType: 'datetime', cellRenderer: link }, at, {})).toBe(gridFormat().dateTime(at));
    expect(printCellText({ dataType: 'date', cellRenderer: link }, at, {})).toBe(gridFormat().date(at));
    expect(printCellText({ dataType: 'datetime', cellRenderer: link }, null, {})).toBe('');
    expect(printCellText({ dataType: 'string', cellRenderer: link }, 'Ayesha', {})).toBe('Ayesha');
  });

  it('a_date_a_phone_shortens_is_printed_in_full', () => {
    const at = '2026-12-30T06:30:00.000Z';
    const short = { dataType: 'datetime' as const, cellRenderer: () => '30 Dec, 11:30 am' };
    expect(printCellText(short, at, {})).toBe(gridFormat().dateTime(at));
    expect(printCellText({ ...short, exportText: () => 'Today' }, at, {})).toBe('Today');
  });

  it('G_08_title_headers_and_cells_are_escaped', () => {
    const html = buildPrintDocument({
      title: `Sales ${SCRIPT}`,
      headers: ['Name', IMG],
      rows: [[SCRIPT, IMG]],
      orientation: 'landscape',
    });
    expectInert(html);
    // Exactly the document's own tags remain.
    expect((html.match(/<script/gi) ?? []).length).toBe(0);
    expect(html).toContain('<title>Sales &lt;script&gt;');
    expect(html).toContain('@page { size: landscape;');
  });

  it('G_08_the_orientation_can_only_be_one_of_two_keywords', () => {
    const html = buildPrintDocument({ title: 't', headers: [], rows: [], orientation: 'portrait; } body { display:none' as any });
    expect(html).toContain('@page { size: portrait;');
    expect(html).not.toContain('display:none');
  });
});

const columns: Column[] = [
  { field: 'name', headerName: 'Name', width: 150 },
  { field: 'note', headerName: `Note ${IMG}`, width: 150 },
];
const rows = [{ name: SCRIPT, note: IMG }];

type AnyAsync = (...args: any[]) => Promise<any>;
const emptyEnvelope = async () => ({ isSuccess: true, message: '', response: null });

function adapters(): GridAdapters {
  return {
    http: { request: vi.fn<AnyAsync>() },
    auth: { getHeaders: () => ({}) },
    columnAccess: {
      getMine: vi.fn<AnyAsync>(emptyEnvelope),
      saveMine: vi.fn<AnyAsync>(),
      resetMine: vi.fn<AnyAsync>(),
      getMineVersion: vi.fn<AnyAsync>(emptyEnvelope),
    },
    gridSettings: {
      getGridSettings: vi.fn<AnyAsync>(),
      saveGridSettings: vi.fn<AnyAsync>(),
      deleteGridSettings: vi.fn<AnyAsync>(),
      deleteAllGridSettings: vi.fn<AnyAsync>(),
    },
    i18n: { t: (k: string) => k },
    toast: { show: vi.fn<(message: string, type: string) => void>() },
  } as unknown as GridAdapters;
}

const Providers = ({ children }: { children: React.ReactNode }) => (
  <GridAdapterProvider adapters={adapters()}>
    <ExportNotificationProvider>{children}</ExportNotificationProvider>
  </GridAdapterProvider>
);

afterEach(() => vi.restoreAllMocks());

describe('G-8 print documents escape every value (the two print paths)', () => {
  it('G_08_useExportHandlers_print_frame_is_escaped', async () => {
    const appended: HTMLIFrameElement[] = [];
    const realAppend = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, 'appendChild').mockImplementation((node: any) => {
      if (node instanceof HTMLIFrameElement) {
        appended.push(node);
        return node; // never attached: no load, no print dialog
      }
      return realAppend(node);
    });

    const { result } = renderHook(
      () => {
        const gridDataRef = useRef<any[]>(rows);
        return useExportHandlers({
          columns,
          gridDataRef,
          fetchAllData: async () => rows,
          filename: 'sales',
          pdfOptions: { title: `Report ${SCRIPT}` },
        });
      },
      { wrapper: Providers },
    );

    await act(async () => {
      await result.current.handlePrint(false);
    });
    expect(appended).toHaveLength(1);
    expectInert(appended[0].srcdoc);
    expect(appended[0].srcdoc).toContain('<title>Report &lt;script&gt;');
  });

  it('G_08_export_modal_print_window_is_escaped', async () => {
    const written: string[] = [];
    const fakeWindow = {
      document: { write: (html: string) => written.push(html), open: vi.fn<() => void>(), close: vi.fn<() => void>() },
      focus: vi.fn<() => void>(),
      print: vi.fn<() => void>(),
      close: vi.fn<() => void>(),
    };
    vi.spyOn(window, 'open').mockReturnValue(fakeWindow as unknown as Window);
    // The modal's live PDF preview needs object URLs, which jsdom lacks.
    URL.createObjectURL = vi.fn<(blob: Blob | MediaSource) => string>(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn<(url: string) => void>();

    render(
      <Providers>
        <ExportModal isOpen onClose={() => {}} columns={columns} data={rows} filename="sales" pdfOptions={{ title: `Report ${SCRIPT}` }} />
      </Providers>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /print/i }));
    await waitFor(() => expect(written.some((html) => html.includes('<table>'))).toBe(true));
    const printed = written.find((html) => html.includes('<table>'))!;
    expectInert(printed);
    expect(printed).toContain('<title>Report &lt;script&gt;');
  });
});
