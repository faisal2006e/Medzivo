import { screen, within } from '@testing-library/react';
import { t } from 'i18next';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { auditColumns } from './columns';
import { AuditEntryDialog } from './components/AuditEntryDialog';
import { auditRows, auditShape, fieldLabel, humanizeField } from './diff';
import { auditSentence, auditWords, storedName, wordFor } from './labels';
import type { AuditLogDto } from './types';

function entry(overrides: Partial<AuditLogDto> = {}): AuditLogDto {
  return {
    id: 5,
    timestamp: '2026-09-14T09:15:00.000Z',
    userId: 1,
    userName: 'Aisha Khan',
    action: 'Updated',
    module: 'Customers',
    entityName: 'Customer',
    recordId: '42',
    oldValues: { phone: null, creditLimit: '100.0000' },
    newValues: { phone: '07700 900123', creditLimit: '250.0000' },
    ipAddress: '10.0.0.7',
    userAgent: 'Mozilla/5.0',
    correlationId: 'abc123',
    ...overrides,
  };
}

describe('the audit diff', () => {
  it('lines a record up field by field, before and after', () => {
    expect(auditRows({ a: 1, b: 'x' }, { b: 'y', c: true })).toEqual([
      { field: 'a', before: 1, after: undefined, changed: true },
      { field: 'b', before: 'x', after: 'y', changed: true },
      { field: 'c', before: undefined, after: true, changed: true },
    ]);
    expect(auditRows({ same: { deep: 1 } }, { same: { deep: 1 } })[0]?.changed).toBe(false);
    expect(auditRows(null, null)).toEqual([]);
    expect(auditRows('old', 'new')).toEqual([
      { field: '', before: 'old', after: 'new', changed: true },
    ]);
  });

  it('reads a creation, a deletion and a change', () => {
    expect(auditShape(null, { a: 1 })).toBe('created');
    expect(auditShape({ a: 1 }, null)).toBe('deleted');
    expect(auditShape({ a: 1 }, { a: 2 })).toBe('changed');
    expect(humanizeField('creditLimit')).toBe('Credit limit');
    expect(humanizeField('tax_number')).toBe('Tax number');
    expect(fieldLabel('patientId')).toBe('Patient');
    expect(fieldLabel('isActive')).toBe('Active');
  });
});

describe('the words of the audit log', () => {
  const words = auditWords(t);

  it('says what the menu says, and splits a name nobody has given words to', () => {
    expect(wordFor(words.records, 'Encounter')).toBe('Consultation');
    expect(wordFor(words.modules, 'Auth')).toBe('Sign-in');
    expect(wordFor(words.records, 'StockTake')).toBe('Stock take');
  });

  it('asks the server for the stored name of a word somebody typed', () => {
    const actions = storedName(words.actions);
    expect(actions('signed in')).toBe('Login');
    expect(actions('Exported')).toBe('ReportExported');
    // More than one fits, or none: as typed.
    expect(actions('sign')).toBe('sign');
    expect(actions('Updated')).toBe('Updated');
  });

  it('finds a report by the name on the screen, and a record by its number', () => {
    const columns = auditColumns(t, auditWords(t), () => undefined, {
      'patient-register': 'New patients',
      '7': 'Seventh report',
    });
    const asked = columns.find((column) => column.field === 'recordId')!.searchValueTransformer!;
    expect(asked('new patients')).toBe('patient-register');
    expect(asked('7')).toBe('7');
    expect(asked('something else')).toBe('something else');
    expect(asked('Preview of a new report')).toBe('custom-0');

    const who = columns.find((column) => column.field === 'userName')!.searchValueTransformer!;
    expect(who('Patient +92 321 5550010')).toBe('patient:+92 321 5550010');
    expect(who('patient')).toBe('patient');
    expect(who('sara')).toBe('sara');
  });

  it('tells what happened in a sentence', () => {
    const say = (overrides: Partial<AuditLogDto>) =>
      auditSentence(t, words, entry({ userName: 'sara', ...overrides }));
    expect(say({ entityName: 'LabOrder', recordId: '6' })).toBe(
      'sara changed laboratory request 6',
    );
    expect(say({ action: 'Created', entityName: 'Medicine', newValues: { name: 'Panadol' } })).toBe(
      'sara added medicine Panadol',
    );
    expect(say({ action: 'Login', entityName: 'User' })).toBe('sara signed in');
    expect(say({ action: 'Merged', entityName: 'Patient', recordId: '9' })).toBe(
      'sara: Merged, patient 9',
    );
    expect(say({ action: 'Login', userName: 'patient:mina' })).toBe('The patient mina signed in');
  });

  it('shows what was added to a list and taken from it, and how much stayed', async () => {
    server.use(
      mswHttp.get(apiPath('/audit-logs/7'), () =>
        ok(
          entry({
            id: 7,
            action: 'PermissionChanged',
            module: 'Roles',
            entityName: 'Role',
            recordId: '3',
            oldValues: { permissions: ['Patient.View', 'Lab.View'] },
            newValues: { permissions: ['Patient.View', 'Lab.Write'] },
          }),
        ),
      ),
    );
    renderWithProviders(<AuditEntryDialog id={7} onClose={() => undefined} />);
    const row = await screen.findByRole('row', { name: /Permissions/ });
    const [before, after] = within(row).getAllByRole('cell');
    expect(before).toHaveTextContent('Lab.View');
    expect(before).not.toHaveTextContent('Patient.View');
    expect(after).toHaveTextContent('Lab.Write');
    expect(within(after!).getByText('1 the same before and after')).toBeInTheDocument();
  });
});

describe('an audit entry', () => {
  it('shows who, when and from where, and each changed field before and after', async () => {
    server.use(mswHttp.get(apiPath('/audit-logs/5'), () => ok(entry())));
    renderWithProviders(<AuditEntryDialog id={5} onClose={() => undefined} />);

    // The title is what happened; a record type nobody has given words to is split into them.
    const dialog = await screen.findByRole('dialog', { name: 'Aisha Khan changed customer 42' });
    expect(within(dialog).getByText('Technical details').closest('details')).not.toHaveAttribute(
      'open',
    );
    expect(within(dialog).getByText('10.0.0.7')).toBeInTheDocument();
    const table = await within(dialog).findByRole('table', {
      name: 'The fields this entry recorded',
    });
    const phone = within(table).getByRole('row', { name: /Phone/ });
    expect(within(phone).getByText('empty')).toBeInTheDocument();
    expect(within(phone).getByText('07700 900123')).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Credit limit/ })).toHaveTextContent('250.0000');
  });

  it('keeps a secret hidden, and a settings group’s unchanged fields until asked', async () => {
    const user = userEvent.setup();
    server.use(
      mswHttp.get(apiPath('/audit-logs/6'), () =>
        ok(
          entry({
            id: 6,
            action: 'SettingsChanged',
            module: 'Settings',
            entityName: 'Settings',
            oldValues: { apiKey: '***', name: 'Corner Store', phone: '0161 000' },
            newValues: { apiKey: '***', name: 'Corner Clinic', phone: '0161 000' },
          }),
        ),
      ),
    );
    renderWithProviders(<AuditEntryDialog id={6} onClose={() => undefined} />);

    const table = await screen.findByRole('table');
    // Only the name changed; the secret and the phone wait behind the toggle.
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Show 2 unchanged fields' }));
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getAllByText('Hidden')).toHaveLength(2);
  });
});
