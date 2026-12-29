import React from 'react';
import { Input, type InputProps } from './Input';

/** A clinic's web address: only its own part is typed, the rest stands at the end of the field. */
export const AddressInput = React.forwardRef<HTMLInputElement, InputProps & { domain: string }>(
  function AddressInput({ domain, className = '', ...input }, ref) {
    return (
      <div className="flex">
        <Input
          {...input}
          ref={ref}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          className={`min-w-0 rounded-e-none ${className}`}
        />
        <span className="flex shrink-0 items-center rounded-e-md border border-s-0 border-field bg-frame px-3 text-sm text-graphite-600">
          .{domain}
        </span>
      </div>
    );
  },
);
