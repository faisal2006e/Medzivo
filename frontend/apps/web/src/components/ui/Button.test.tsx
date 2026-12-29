import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from './Button';

describe('a button that is busy', () => {
  it('takes the keyboard back when it has finished', () => {
    const { rerender } = render(<Button>Check</Button>);
    const button = screen.getByRole('button');
    button.focus();
    rerender(<Button busy>Check</Button>);
    // What a browser does with a focused button that is disabled.
    button.blur();
    rerender(<Button>Check</Button>);
    expect(button).toHaveFocus();
  });

  it('leaves it to whoever has gone somewhere else meanwhile', () => {
    const page = (busy: boolean) => (
      <>
        <Button busy={busy}>Check</Button>
        <input aria-label="Name" />
      </>
    );
    const { rerender } = render(page(false));
    screen.getByRole('button').focus();
    rerender(page(true));
    screen.getByLabelText('Name').focus();
    rerender(page(false));
    expect(screen.getByLabelText('Name')).toHaveFocus();
  });

  it('does not take it when it was pressed from elsewhere', () => {
    const { rerender } = render(<Button>Check</Button>);
    fireEvent.click(screen.getByRole('button'));
    rerender(<Button busy>Check</Button>);
    rerender(<Button>Check</Button>);
    expect(screen.getByRole('button')).not.toHaveFocus();
  });
});
