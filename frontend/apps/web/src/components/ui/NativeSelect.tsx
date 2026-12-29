import React from 'react';
import { controlClass } from './Button';
import { Icon } from './Icon';

/**
 * The device's own list, for people on a phone: a patient, somebody signing a clinic up. It opens as
 * they know it; closed it looks like every other box. Staff screens use `Select`.
 */
export function NativeSelect({
  className = '',
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block">
      <select {...rest} className={controlClass(`w-full appearance-none pe-9 ${className}`)} />
      <Icon
        name="chevronDown"
        className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-graphite-500"
      />
    </span>
  );
}
