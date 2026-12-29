/**
 * The lookup contract every searchable dropdown speaks (docs/11 §0.2), and the
 * option shape the ported `SearchableSelect` renders.
 */

export interface SelectOption {
  /** Always a string — ids included — so a form never compares `3` with `"3"`. */
  value: string;
  label: string;
  /** A short prefix shown as a pill — an employee code, a SKU. Also searched. */
  badge?: string;
  /** Options sharing a group appear together under a header. */
  group?: string;
  /** Secondary text under the label: a designation, "5 users". Also searched. */
  hint?: string;
  disabled?: boolean;
}

/** One page of a lookup, as `loadOptions` hands it to the dropdown. */
export interface LookupPage {
  items: SelectOption[];
  hasMore: boolean;
}

/** `page` is 1-based, matching the endpoint. */
export type LoadOptions = (
  search: string,
  page: number,
  signal?: AbortSignal,
) => Promise<LookupPage>;

/** Labels for values already chosen — the endpoint's `?ids=` mode. */
export type ResolveOptions = (values: string[], signal?: AbortSignal) => Promise<SelectOption[]>;

/** The raw item as the server sends it: `badge`/`hint` may be null. */
export interface LookupItemDto {
  value: string;
  label: string;
  badge?: string | null;
  hint?: string | null;
  disabled?: boolean | null;
  group?: string | null;
}

export interface LookupResultDto {
  items: LookupItemDto[];
  hasMore: boolean;
}
