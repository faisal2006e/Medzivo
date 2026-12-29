import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionGroupDto } from '../types';
import { PermissionMatrix } from './PermissionMatrix';

const CATALOG: PermissionGroupDto[] = [
  {
    module: 'Sales & POS',
    permissions: [
      { code: 'Sale.View', description: 'View the sales list and invoices; reprint' },
      { code: 'Sale.Create', description: 'Use the POS: sell, hold, recall' },
      { code: 'Sale.Void', description: 'Void a completed sale' },
    ],
  },
  {
    module: 'People',
    permissions: [
      { code: 'User.View', description: 'View users' },
      { code: 'Role.View', description: 'View roles and their permissions' },
    ],
  },
];

function Controlled({
  initial = [],
  onChange,
  readOnly,
  canGrant,
}: {
  initial?: string[];
  onChange?: (codes: string[]) => void;
  readOnly?: boolean;
  canGrant?: (code: string) => boolean;
}) {
  const [codes, setCodes] = useState(initial);
  return (
    <PermissionMatrix
      groups={CATALOG}
      value={codes}
      onChange={(next) => {
        setCodes(next);
        onChange?.(next);
      }}
      {...(readOnly === undefined ? {} : { readOnly })}
      {...(canGrant ? { canGrant } : {})}
    />
  );
}

const moduleToggle = (module: string) =>
  screen.getByRole('checkbox', { name: `Select all permissions in ${module}` });
const moduleGroup = (module: string) => screen.getByRole('group', { name: module });

describe('PermissionMatrix', () => {
  it("ticks every code of a module with the module's select-all, then clears them all", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(codes: string[]) => void>();
    render(<Controlled initial={['User.View']} onChange={onChange} />);

    await user.click(moduleToggle('Sales & POS'));
    expect(onChange).toHaveBeenLastCalledWith([
      'Sale.View',
      'Sale.Create',
      'Sale.Void',
      'User.View',
    ]);
    within(moduleGroup('Sales & POS'))
      .getAllByRole('checkbox')
      .forEach((checkbox) => expect(checkbox).toBeChecked());
    expect(screen.getByTestId('module-count-Sales & POS')).toHaveTextContent('3 of 3');

    await user.click(moduleToggle('Sales & POS'));
    expect(onChange).toHaveBeenLastCalledWith(['User.View']);
    expect(screen.getByTestId('module-count-Sales & POS')).toHaveTextContent('0 of 3');
    // The other module was not touched.
    expect(screen.getByRole('checkbox', { name: /User\.View/ })).toBeChecked();
  });

  it('shows a partly ticked module as mixed and completes it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(codes: string[]) => void>();
    render(<Controlled initial={['Sale.View']} onChange={onChange} />);

    expect((moduleToggle('Sales & POS') as HTMLInputElement).indeterminate).toBe(true);
    expect(screen.getByTestId('module-count-Sales & POS')).toHaveTextContent('1 of 3');

    await user.click(moduleToggle('Sales & POS'));
    expect(onChange).toHaveBeenLastCalledWith(['Sale.View', 'Sale.Create', 'Sale.Void']);
  });

  it('toggles a single permission', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(codes: string[]) => void>();
    render(<Controlled onChange={onChange} />);

    await user.click(screen.getByRole('checkbox', { name: /Sale\.Void/ }));
    expect(onChange).toHaveBeenLastCalledWith(['Sale.Void']);
    expect(screen.getByText('1 of 5 permissions selected')).toBeInTheDocument();
  });

  it('is read-only for a system role: every box disabled, no module toggles', () => {
    render(<Controlled initial={['Sale.View', 'User.View']} readOnly />);

    expect(
      screen.queryByRole('checkbox', { name: /Select all permissions/ }),
    ).not.toBeInTheDocument();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(5);
    boxes.forEach((checkbox) => expect(checkbox).toBeDisabled());
    expect(screen.getByRole('checkbox', { name: /Sale\.View/ })).toBeChecked();
  });

  it('does not let a user grant a permission they do not hold, but lets them remove it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(codes: string[]) => void>();
    render(
      <Controlled
        initial={['Sale.Void']}
        onChange={onChange}
        canGrant={(code) => code !== 'Sale.Void' && code !== 'Sale.Create'}
      />,
    );

    expect(screen.getByRole('checkbox', { name: /Sale\.Create/ })).toBeDisabled();
    // Held already: it can still be taken away.
    expect(screen.getByRole('checkbox', { name: /Sale\.Void/ })).toBeEnabled();

    // The module toggle adds only what may be granted.
    await user.click(moduleToggle('Sales & POS'));
    expect(onChange).toHaveBeenLastCalledWith(['Sale.View', 'Sale.Void']);
  });
});
