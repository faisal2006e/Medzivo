import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FormQuantity } from '@/components/form';
import { createValidators } from '@/components/form/validation';
import { MoneyInput, type MoneyInputProps } from '@/components/money/MoneyInput';
import { t } from '@/i18n';
import { applyFormatSettings } from '@/utils/format';
import { DEFAULT_CURRENCY } from '@/utils/money';
import { QuantityInput, type QuantityInputProps } from './QuantityInput';

type Harnessed<P> = Omit<P, 'value' | 'onChange'> & {
  initial?: string;
  onValue?: (value: string) => void;
};

function QuantityHarness({ initial = '', onValue, ...props }: Harnessed<QuantityInputProps>) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <QuantityInput
        aria-label="Quantity"
        {...props}
        value={value}
        onChange={(next) => {
          setValue(next);
          onValue?.(next);
        }}
      />
      <output data-testid="value">{value}</output>
      <button type="button" onClick={() => setValue('3')}>
        Set three
      </button>
    </>
  );
}

function MoneyHarness({ initial = '', onValue, ...props }: Harnessed<MoneyInputProps>) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <MoneyInput
        aria-label="Price"
        {...props}
        value={value}
        onChange={(next) => {
          setValue(next);
          onValue?.(next);
        }}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

afterEach(() => {
  applyFormatSettings(null);
});

describe('QuantityInput', () => {
  it('holds a decimal string and shows it grouped once the cursor leaves', async () => {
    const user = userEvent.setup();
    render(<QuantityHarness />);
    const input = screen.getByRole('textbox', { name: 'Quantity' });
    await user.type(input, '1250.5');
    expect(input).toHaveValue('1250.5');
    await user.tab();
    expect(screen.getByTestId('value')).toHaveTextContent('1250.5');
    expect(input).toHaveValue('1,250.5');
  });

  it('rounds to the three places a quantity is stored with — half away from zero', async () => {
    const user = userEvent.setup();
    render(<QuantityHarness />);
    await user.type(screen.getByRole('textbox', { name: 'Quantity' }), '2.3456{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('2.346');
  });

  it('BR-16: keeps a fraction on a whole-number unit and flags it — never rounds or trims it', async () => {
    const user = userEvent.setup();
    render(<QuantityHarness allowDecimals={false} unit="pc" />);
    const input = screen.getByRole('textbox', { name: 'Quantity' });
    // The decimal point is typed through: "1.5" must not become 15.
    await user.type(input, '1.5');
    await user.tab();
    expect(screen.getByTestId('value')).toHaveTextContent('1.5');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(screen.getByText('pc')).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, '2');
    await user.tab();
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('ignores the minus key unless the quantity is signed', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<QuantityHarness />);
    await user.type(screen.getByRole('textbox', { name: 'Quantity' }), '-2{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('2');
    unmount();

    render(<QuantityHarness allowNegative />);
    await user.type(screen.getByRole('textbox', { name: 'Quantity' }), '-2{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('-2');
  });

  it("reads and writes the business's separators", async () => {
    applyFormatSettings({
      currency: { ...DEFAULT_CURRENCY, thousandsSeparator: '.', decimalSeparator: ',' },
    });
    const user = userEvent.setup();
    render(<QuantityHarness />);
    const input = screen.getByRole('textbox', { name: 'Quantity' });
    await user.type(input, '1.250,5');
    await user.tab();
    expect(screen.getByTestId('value')).toHaveTextContent('1250.5');
    expect(input).toHaveValue('1.250,5');
  });

  it('follows a value set from outside while nobody is typing in it', async () => {
    const user = userEvent.setup();
    render(<QuantityHarness initial="1" />);
    expect(screen.getByRole('textbox', { name: 'Quantity' })).toHaveValue('1');
    await user.click(screen.getByRole('button', { name: 'Set three' }));
    expect(screen.getByRole('textbox', { name: 'Quantity' })).toHaveValue('3');
  });
});

describe('MoneyInput', () => {
  it("rounds to the currency's places and hands out a canonical string", async () => {
    const user = userEvent.setup();
    render(<MoneyHarness />);
    const input = screen.getByRole('textbox', { name: 'Price' });
    await user.type(input, '1250.5');
    await user.tab();
    expect(screen.getByTestId('value')).toHaveTextContent('1250.50');
    expect(input).toHaveValue('1,250.50');
    expect(screen.getByText('£')).toBeInTheDocument();
  });

  it('keeps up to four places for a price and shows only as many as it has', async () => {
    const user = userEvent.setup();
    render(<MoneyHarness maxDecimals={4} initial="180.0000" />);
    const input = screen.getByRole('textbox', { name: 'Price' });
    expect(input).toHaveValue('180.00');
    await user.clear(input);
    await user.type(input, '0.06255');
    await user.tab();
    expect(screen.getByTestId('value')).toHaveTextContent('0.0626');
    expect(input).toHaveValue('0.0626');
  });

  it('an amount typed as it was is no change at all', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn<(value: string) => void>();
    render(<MoneyHarness maxDecimals={4} initial="180.0000" onValue={onValue} />);
    const input = screen.getByRole('textbox', { name: 'Price' });
    await user.clear(input);
    await user.type(input, '180');
    await user.tab();
    expect(onValue).not.toHaveBeenCalled();
  });

  it('never flips a negative amount into a positive one', async () => {
    const user = userEvent.setup();
    render(<MoneyHarness />);
    await user.type(screen.getByRole('textbox', { name: 'Price' }), '-5{Enter}');
    // The minus key does nothing where no negative is allowed.
    expect(screen.getByTestId('value')).toHaveTextContent('5.00');
  });
});

function QuantityForm({ onValid }: { onValid: (value: string) => void }) {
  const v = createValidators(t);
  const form = useForm<{ quantity: string }>({
    resolver: zodResolver(
      z.object({ quantity: v.decimal({ required: true, min: 'positive', whole: true }) }),
    ),
    defaultValues: { quantity: '' },
  });
  return (
    <form onSubmit={form.handleSubmit((values) => onValid(values.quantity))} noValidate>
      <FormQuantity
        control={form.control}
        name="quantity"
        label="Boxes"
        required
        allowDecimals={false}
        unit="box"
      />
      <button type="submit">Save</button>
    </form>
  );
}

describe('FormQuantity (React Hook Form)', () => {
  it('binds the decimal string and says why a fraction of a box will not do', async () => {
    const user = userEvent.setup();
    const onValid = vi.fn<(value: string) => void>();
    render(<QuantityForm onValid={onValid} />);
    const input = screen.getByLabelText(/Boxes/);
    await user.type(input, '2.5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a whole number.')).toBeInTheDocument();
    expect(onValid).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '3');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onValid).toHaveBeenCalledWith('3');
  });
});
