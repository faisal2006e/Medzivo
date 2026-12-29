import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { createTestQueryClient, fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import EmailDesignerPage from './pages/EmailDesignerPage';
import EmailTemplatesPage from './pages/EmailTemplatesPage';
import type { EmailTemplateDto, SaveEmailTemplateRequest } from './types';

/**
 * Designing a clinic's email (docs/33).
 *
 * The preview is the server's, so what is proved here is the designer's own job: that the blocks a
 * person puts together are what gets sent for checking, and what comes back is what they see.
 */

const KINDS = [
  {
    kind: 'report',
    fields: [
      { name: 'clinic.name', label: 'Clinic name', example: 'Greenfield Clinic' },
      { name: 'report.name', label: 'Report name', example: 'Consultations by day' },
    ],
  },
];

const SAVED: EmailTemplateDto = {
  id: 4,
  name: 'Nightly wrapper',
  kind: 'report',
  subject: '{{report.name}}',
  body: {
    subject: '{{report.name}}',
    blocks: [{ kind: 'heading', text: '{{clinic.name}}', size: 2 }, { kind: 'lines' }],
    style: {
      background: '#f4f5f7',
      paper: '#ffffff',
      ink: '#1a1b21',
      accent: '#2563eb',
      width: 600,
      font: 'Arial, Helvetica, sans-serif',
    },
  },
  isDefault: true,
  isActive: true,
  createdAt: '2026-10-07T06:00:00.000Z',
  rowVersion: 'AAAAAAAAF00=',
};

const kinds = () => mswHttp.get(apiPath('/email-templates/kinds'), () => ok(KINDS));
const preview = () =>
  mswHttp.post(apiPath('/email-templates/preview'), () =>
    ok({
      subject: 'Consultations by day',
      html: '<html><body><h1>Greenfield Clinic</h1></body></html>',
      text: 'Greenfield Clinic',
    }),
  );

function openDesigner(
  path = '/settings/email-templates/new?kind=report',
  permissions = [P.Settings.View, P.Settings.Update],
  queryClient = createTestQueryClient(),
) {
  renderRoutes(
    [{ path: '/settings/email-templates/:templateId', element: <EmailDesignerPage /> }],
    {
      initialEntries: [path],
      auth: fakeAuth(makeUser({ permissions })),
      queryClient,
    },
  );
}

describe('email templates', () => {
  it('groups them by what they are for, and marks the one in use', async () => {
    server.use(mswHttp.get(apiPath('/email-templates'), () => ok([SAVED])));
    renderRoutes([{ path: '/settings/email-templates', element: <EmailTemplatesPage /> }], {
      initialEntries: ['/settings/email-templates'],
      auth: fakeAuth(makeUser({ permissions: [P.Settings.View, P.Settings.Update] })),
    });

    expect(await screen.findByText('Nightly wrapper')).toBeInTheDocument();
    expect(screen.getByText('In use')).toBeInTheDocument();
    expect(screen.getByText('Scheduled report')).toBeInTheDocument();
  });

  it('starts a new template with something that already makes sense for its kind', async () => {
    server.use(kinds(), preview());
    openDesigner();

    // A report template starts with the report's own words, not an empty page.
    expect(
      await screen.findByDisplayValue('{{report.name}} — {{report.period}}'),
    ).toBeInTheDocument();
    expect(screen.getByText('{{report.name}}')).toBeInTheDocument();
  });

  it('sends the blocks that were put together, and shows what the server made of them', async () => {
    const sent: SaveEmailTemplateRequest[] = [];
    server.use(
      kinds(),
      preview(),
      mswHttp.post(apiPath('/email-templates'), async ({ request }) => {
        sent.push((await request.json()) as SaveEmailTemplateRequest);
        return ok({ ...SAVED, id: 9 });
      }),
    );
    const user = userEvent.setup();
    openDesigner('/settings/email-templates/new?kind=report');

    await user.type(await screen.findByLabelText(/Template name/), 'Nightly wrapper');

    // Add a block from the palette; it goes on the end and opens for editing.
    await user.click(screen.getByRole('button', { name: 'Button' }));
    const says = await screen.findByLabelText('Words on the button');
    await user.clear(says);
    await user.type(says, 'Open the clinic');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    const body = sent[0]!.body;
    expect(sent[0]!.kind).toBe('report');
    expect(body.blocks.at(-1)).toMatchObject({ kind: 'button', text: 'Open the clinic' });
    // The subject the kind started with is still there.
    expect(body.subject).toContain('{{report.name}}');
  });

  it('draws the preview the server rendered, in a frame that can run nothing', async () => {
    server.use(kinds(), preview());
    openDesigner();

    const frame = await screen.findByTitle('Preview');
    await waitFor(() =>
      expect(frame).toHaveAttribute('srcdoc', expect.stringContaining('Greenfield Clinic')),
    );
    // Nothing in a preview may run: it is somebody else's HTML as far as the browser is concerned.
    expect(frame).toHaveAttribute('sandbox', '');
  });

  it('offers only the fields the chosen kind knows', async () => {
    server.use(kinds(), preview());
    const user = userEvent.setup();
    openDesigner();

    await user.click(await screen.findByText('{{report.name}}'));
    const panel = screen.getByText('Insert').closest('div')!;
    expect(within(panel).getByRole('button', { name: 'Report name' })).toBeInTheDocument();
    expect(within(panel).getAllByRole('button')).toHaveLength(2);
  });

  it('moves a block with the keyboard, and says where it went', async () => {
    server.use(
      kinds(),
      preview(),
      mswHttp.get(apiPath('/email-templates/4'), () => ok(SAVED)),
    );
    const user = userEvent.setup();
    openDesigner('/settings/email-templates/4');

    const heading = await screen.findByRole('button', { name: /^Heading \{\{clinic/ });
    heading.focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');

    expect(await screen.findByText('Heading: place 2 of 2')).toBeInTheDocument();
    // The focus goes with it, so it can be moved on.
    expect(heading).toHaveFocus();
    // The block, and not the button that adds one.
    const [rows] = screen.getAllByRole('button', { name: 'Report rows' });
    expect(heading.compareDocumentPosition(rows!)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();

    // The last one stays last.
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(screen.getByText('Heading: place 2 of 2')).toBeInTheDocument();
  });

  it('keeps what is typed while a new template is being saved, and saves over the one it made', async () => {
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    const posted: SaveEmailTemplateRequest[] = [];
    const put: SaveEmailTemplateRequest[] = [];
    server.use(
      kinds(),
      preview(),
      mswHttp.get(apiPath('/email-templates/9'), () => ok({ ...SAVED, id: 9 })),
      mswHttp.post(apiPath('/email-templates'), async ({ request }) => {
        posted.push((await request.json()) as SaveEmailTemplateRequest);
        await held;
        return ok({ ...SAVED, id: 9, name: posted[0]!.name, body: posted[0]!.body });
      }),
      mswHttp.put(apiPath('/email-templates/9'), async ({ request }) => {
        put.push((await request.json()) as SaveEmailTemplateRequest);
        return ok({
          ...SAVED,
          id: 9,
          name: put[0]!.name,
          body: put[0]!.body,
          rowVersion: 'AAAAAAAAF10=',
        });
      }),
    );
    const user = userEvent.setup();
    openDesigner();

    const name = await screen.findByLabelText(/Template name/);
    await user.type(name, 'Nightly');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    await user.type(name, ' report');
    release();

    // The first save is over, the words typed meanwhile are still there and not saved.
    expect(await screen.findByText('Not saved yet')).toBeInTheDocument();
    expect(name).toHaveValue('Nightly report');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(posted).toHaveLength(1);
    expect(put[0]).toMatchObject({ name: 'Nightly report', rowVersion: SAVED.rowVersion });
    expect(await screen.findByText('Everything is saved')).toBeInTheDocument();
  });

  it('takes the newer template read behind an older copy, so nobody edits the old one', async () => {
    let current = SAVED;
    server.use(
      kinds(),
      preview(),
      mswHttp.get(apiPath('/email-templates/4'), () => ok(current)),
    );
    const queryClient = createTestQueryClient();
    openDesigner('/settings/email-templates/4', undefined, queryClient);
    const name = await screen.findByLabelText(/Template name/);
    expect(name).toHaveValue('Nightly wrapper');

    current = { ...SAVED, name: 'Renamed by a colleague', rowVersion: 'AAAAAAAAF20=' };
    await queryClient.invalidateQueries();
    await waitFor(() => expect(name).toHaveValue('Renamed by a colleague'));
    expect(screen.getByText('Everything is saved')).toBeInTheDocument();

    // What is being written here is never taken away by a read.
    await userEvent.setup().type(name, ' again');
    current = { ...SAVED, name: 'Another name', rowVersion: 'AAAAAAAAF30=' };
    await queryClient.invalidateQueries();
    expect(name).toHaveValue('Renamed by a colleague again');
  });

  it('says that somebody else changed the template, and loads theirs when asked', async () => {
    let current = SAVED;
    server.use(
      kinds(),
      preview(),
      mswHttp.get(apiPath('/email-templates/4'), () => ok(current)),
      mswHttp.put(apiPath('/email-templates/4'), () =>
        fail(409, 'CONCURRENCY_CONFLICT', 'Somebody else changed this.'),
      ),
    );
    const user = userEvent.setup();
    openDesigner('/settings/email-templates/4');

    const name = await screen.findByLabelText(/Template name/);
    await user.type(name, ' of mine');
    current = { ...SAVED, name: 'Renamed by a colleague', rowVersion: 'AAAAAAAAF20=' };
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Somebody else changed this meanwhile')).toBeInTheDocument();
    expect(name).toHaveValue('Nightly wrapper of mine');

    await user.click(screen.getByRole('button', { name: 'Load the latest' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Template name/)).toHaveValue('Renamed by a colleague'),
    );
    expect(screen.queryByText('Somebody else changed this meanwhile')).not.toBeInTheDocument();
  });

  it('puts what the server says about an address under that address', async () => {
    server.use(
      kinds(),
      preview(),
      mswHttp.get(apiPath('/email-templates/4'), () =>
        ok({
          ...SAVED,
          body: {
            ...SAVED.body,
            blocks: [...SAVED.body.blocks, { kind: 'button', text: 'Open', url: 'clinic.test' }],
          },
        }),
      ),
      mswHttp.put(apiPath('/email-templates/4'), () =>
        fail(400, 'VALIDATION_ERROR', 'The template cannot be used.', {
          fields: { 'blocks[2].url': ['A web address starting http:// or https://.'] },
        }),
      ),
    );
    const user = userEvent.setup();
    openDesigner('/settings/email-templates/4');

    await user.type(await screen.findByLabelText(/Template name/), '.');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // The block was shut: it opens on the field that has to change.
    const link = await screen.findByLabelText(/^Link/);
    expect(link).toHaveAccessibleDescription(/A web address starting http/);
    await user.type(link, 'x');
    expect(link).toHaveAttribute('aria-invalid', 'false');
  });

  it('takes a width once it is one, and keeps the old one while the box is empty', async () => {
    server.use(
      kinds(),
      preview(),
      mswHttp.get(apiPath('/email-templates/4'), () => ok(SAVED)),
    );
    const user = userEvent.setup();
    openDesigner('/settings/email-templates/4');

    const width = await screen.findByLabelText(/^Width/);
    await user.clear(width);
    expect(width).toHaveDisplayValue('');
    expect(screen.getByText('Everything is saved')).toBeInTheDocument();
    await user.tab();
    expect(width).toHaveDisplayValue('600');

    await user.clear(width);
    await user.type(width, '640');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
  });

  it('shows a template to somebody who may not change it, with nothing to press', async () => {
    server.use(
      kinds(),
      preview(),
      mswHttp.get(apiPath('/email-templates/4'), () => ok(SAVED)),
    );
    openDesigner('/settings/email-templates/4', [P.Settings.View]);

    expect(
      await screen.findByText('Your role can see these settings but not change them.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Template name/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument();
  });
});
