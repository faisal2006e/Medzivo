import { useMemo } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { textColumn } from './columns';
import { ClearFilters, compactParams, GridToolbar, useSeededFilters } from './filters';
import { GridProviders } from './GridProviders';
import { ResourceListPage } from './ResourceListPage';

const SLOW = { timeout: 10_000 };

interface PatientRow {
  id: number;
  name: string;
}

const NAME = [textColumn('name', 'Name', 240)];
const CITY = ['city'] as const;

/** The same list under a toolbar with a filter of its own. */
function FilteredList() {
  const [filters, setFilter, clear] = useSeededFilters(CITY);
  const params = useMemo(() => compactParams({ city: filters.city }), [filters]);
  return (
    <ResourceListPage<PatientRow>
      gridId="patients"
      apiUrl="/patients"
      i18nKey="patients"
      columns={NAME}
      additionalParams={params}
      toolbar={
        <GridToolbar label="Filters">
          <button type="button" onClick={() => setFilter('city', 'Sargodha')}>
            Sargodha
          </button>
          <ClearFilters filtered={filters.city !== ''} onClear={clear} />
        </GridToolbar>
      }
    />
  );
}

/** A one-column list of patients, and a record of what it asked to open. */
function renderList(
  opened: PatientRow[],
  { filtered = false, asked = [] as URLSearchParams[] } = {},
) {
  server.use(
    mswHttp.get(apiPath('/grid-column-access/me/patients'), () =>
      ok({
        gridId: 'patients',
        columns: [
          {
            field: 'name',
            allowedToView: true,
            displayName: null,
            sortOrder: null,
            width: null,
            aggregateType: null,
            isPinned: null,
            dataType: 'string',
            filterable: true,
            sortable: true,
            exportable: true,
            aggregate: null,
          },
        ],
        defaultSort: { column: 'name', direction: 'asc' },
        maxPageSize: 200,
        maxExportRows: 50000,
        exportable: false,
        lastModified: null,
      }),
    ),
    mswHttp.get(apiPath('/patients'), ({ request }) => {
      asked.push(new URL(request.url).searchParams);
      return ok({
        data: [
          { id: 3, name: 'Fresh Foods Ltd' },
          { id: 4, name: 'Northern Wholesale' },
        ],
        totalRecords: 2,
        recordsFiltered: 2,
        currentPage: 1,
        pageSize: 50,
      });
    }),
  );
  return renderRoutes(
    [
      {
        path: '/patients',
        element: (
          <GridProviders>
            {filtered ? (
              <FilteredList />
            ) : (
              <ResourceListPage<PatientRow>
                gridId="patients"
                apiUrl="/patients"
                i18nKey="patients"
                columns={NAME}
                onOpen={(row) => opened.push(row)}
              />
            )}
          </GridProviders>
        ),
      },
    ],
    {
      initialEntries: ['/patients'],
      auth: fakeAuth(makeUser({ permissions: [P.Patient.View] })),
    },
  );
}

/** A device whose main pointer is a finger (a phone), or a mouse. */
function pointer(kind: 'touch' | 'mouse') {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: kind === 'touch' && query.includes('pointer: coarse'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ResourceListPage — opening a record', () => {
  it('opens a record with one tap on a touch screen, where nobody double-clicks', async () => {
    pointer('touch');
    const user = userEvent.setup();
    const opened: PatientRow[] = [];
    renderList(opened);

    await user.click(await screen.findByText('Northern Wholesale', {}, SLOW));

    expect(opened.map((row) => row.id)).toEqual([4]);
  });

  it('only selects with one click of a mouse, and opens with two', async () => {
    pointer('mouse');
    const user = userEvent.setup();
    const opened: PatientRow[] = [];
    renderList(opened);

    const row = await screen.findByText('Fresh Foods Ltd', {}, SLOW);
    await user.click(row);
    expect(opened).toEqual([]);

    await user.dblClick(row);
    expect(opened.map((open) => open.id)).toEqual([3]);
  });
});

describe('ResourceListPage — clearing the filters', () => {
  it('clears the toolbar and what is typed over the columns with one button', async () => {
    pointer('mouse');
    const user = userEvent.setup();
    const asked: URLSearchParams[] = [];
    const words = () =>
      [...(asked.at(-1)?.entries() ?? [])].map(([key, value]) => key + '=' + value).join('&');
    renderList([], { filtered: true, asked });
    await screen.findByText('Northern Wholesale', {}, SLOW);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();

    // A word over a column is a filter too, though the toolbar has none set.
    await user.type(screen.getByRole('textbox', { name: 'Search Name' }), 'North');
    await waitFor(() => expect(words()).toContain('North'), SLOW);
    expect(await screen.findByRole('button', { name: 'Clear filters' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sargodha' }));
    await waitFor(() => expect(words()).toContain('city=Sargodha'), SLOW);

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(words()).not.toMatch(/North|Sargodha/), SLOW);
    expect(screen.getByRole('textbox', { name: 'Search Name' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });
});

describe('what a list is narrowed to when it opens', () => {
  const KEYS = ['when', 'doctorId'] as const;
  const DAY = { when: 'today' };
  function Shown() {
    const [filters] = useSeededFilters(KEYS, DAY);
    return <output>{`${filters.when}|${filters.doctorId}`}</output>;
  }
  const opened = (address: string) => {
    renderRoutes([{ path: '/appointments', element: <Shown /> }], { initialEntries: [address] });
    return screen.getByRole('status').textContent;
  };

  it('is the usual, whatever the order of its rows', () => {
    expect(opened('/appointments?sort_field_appointments=startsAt')).toBe('today|');
  });

  it('is what the address asks for, and nothing beside it', () => {
    expect(opened('/appointments?doctorId=4')).toBe('|4');
  });

  it('leaves a link to filtered rows alone', () => {
    expect(opened('/appointments?filter_appointments_status=x')).toBe('|');
  });
});
