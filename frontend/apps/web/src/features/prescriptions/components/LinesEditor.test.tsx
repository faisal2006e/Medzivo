import { useState } from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import type { PrescriptionLine } from '@/types/api';
import { EMPTY_LINE } from '../api';
import { LinesEditor, LinesList } from './LinesEditor';

const PARACETAMOL: PrescriptionLine = {
  ...EMPTY_LINE,
  medicineName: 'Panadol 500 mg tablet',
  dose: '1 tablet',
  frequency: 'Once a day before breakfast',
  duration: '5 days',
  quantity: '15',
  meal: 'afterMeal',
  instructions: 'With a glass of water',
};

function Sheet({ start }: { start: PrescriptionLine[] }) {
  const [lines, setLines] = useState(start);
  return (
    <>
      <LinesEditor lines={lines} errors={{}} allergies={[]} onChange={setLines} />
      <output data-testid="lines">{JSON.stringify(lines)}</output>
    </>
  );
}

describe('the medicines of a prescription', () => {
  it('names every field in sight, so none is known only by what it once said', () => {
    renderWithProviders(<Sheet start={[PARACETAMOL]} />);
    const line = screen.getAllByRole('listitem')[0]!;
    for (const name of ['Dose', 'How often', 'For how long', 'Quantity', 'Instructions'])
      expect(within(line).getByLabelText(name)).toBeInTheDocument();
    expect(within(line).getByLabelText('Instructions')).not.toHaveAttribute('placeholder');
  });

  it('writes the instructions into the line', async () => {
    renderWithProviders(<Sheet start={[{ ...PARACETAMOL, instructions: null }]} />);
    await userEvent.setup().type(screen.getByLabelText('Instructions'), 'At night');
    expect(JSON.parse(screen.getByTestId('lines').textContent!)[0].instructions).toBe('At night');
  });

  it('shows a signed one whole, without a name for what no medicine says', () => {
    renderWithProviders(<LinesList lines={[{ ...PARACETAMOL, duration: null }]} />);
    expect(screen.getByText('Once a day before breakfast')).toBeInTheDocument();
    expect(screen.getByText('With a glass of water')).toBeInTheDocument();
    expect(screen.queryByText('For how long')).not.toBeInTheDocument();
  });
});
