import React from 'react';
import {
  SearchableSelect,
  type SearchableSelectHandle,
  type SearchableSelectProps,
} from './SearchableSelect';

/**
 * A dropdown for a form row — the NSS `Select` signature, delegating to
 * {@link SearchableSelect} so every dropdown in the product behaves the same.
 */
export const Select = React.forwardRef<SearchableSelectHandle, SearchableSelectProps>(
  function Select(props, ref) {
    return <SearchableSelect ref={ref} {...props} />;
  },
);
