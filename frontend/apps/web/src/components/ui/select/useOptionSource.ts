import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LoadOptions, ResolveOptions, SelectOption } from '@/types/lookup';

/**
 * Where a dropdown's options come from: a list it was given (client-side
 * filtering, rendered a page at a time), or a server lookup (debounced search,
 * paging, and labels for values chosen before the options were ever loaded).
 *
 * The component above only ever sees `items`, `hasMore` and a status, so the
 * panel, the keyboard and the multi-select work the same in both modes.
 *
 * Statuses are DERIVED from what was asked and what has answered, never set
 * ahead of a request: "loading" is simply "the results on hand are not for the
 * term being searched".
 */

export interface OptionSourceConfig {
  open: boolean;
  query: string;
  options?: SelectOption[] | undefined;
  loadOptions?: LoadOptions | undefined;
  resolveOptions?: ResolveOptions | undefined;
  /** Async: characters needed before the server is asked. */
  minSearchLength: number;
  /** Async: pause after the last keystroke before searching. */
  debounceMs: number;
  /** Static: how many options render at once. */
  pageSize: number;
  searchFn?: ((option: SelectOption, term: string) => boolean) | undefined;
  /** The chosen values — their labels must be known to draw the trigger. */
  selectedValues: string[];
}

export type SourceStatus = 'idle' | 'loading' | 'loadingMore' | 'error';

export interface OptionSource {
  async: boolean;
  /** The options to draw, in order. */
  items: SelectOption[];
  hasMore: boolean;
  /** Static: matches not yet rendered. */
  remaining: number;
  status: SourceStatus;
  error: unknown;
  /** Async: the search is shorter than `minSearchLength`, so nothing was asked. */
  belowMinLength: boolean;
  /** A chosen value whose label is still being fetched. */
  resolving: boolean;
  loadMore: () => void;
  retry: () => void;
  optionFor: (value: string) => SelectOption | undefined;
  remember: (options: SelectOption[]) => void;
}

export function defaultSearch(option: SelectOption, term: string): boolean {
  const needle = term.toLocaleLowerCase();
  return (
    option.label.toLocaleLowerCase().includes(needle) ||
    (option.badge?.toLocaleLowerCase().includes(needle) ?? false) ||
    (option.hint?.toLocaleLowerCase().includes(needle) ?? false) ||
    (option.group?.toLocaleLowerCase().includes(needle) ?? false)
  );
}

interface AsyncResults {
  term: string | null;
  items: SelectOption[];
  page: number;
  hasMore: boolean;
}

interface Failure {
  term: string;
  page: number;
  error: unknown;
}

const EMPTY_RESULTS: AsyncResults = { term: null, items: [], page: 0, hasMore: false };

export function useOptionSource(config: OptionSourceConfig): OptionSource {
  const {
    open,
    query,
    options,
    loadOptions,
    resolveOptions,
    minSearchLength,
    debounceMs,
    pageSize,
    searchFn,
  } = config;
  const isAsync = typeof loadOptions === 'function';

  // Latest callbacks in refs: callers pass inline functions, and a new function
  // identity must never re-run a search.
  const loadRef = useRef(loadOptions);
  const resolveRef = useRef(resolveOptions);
  useLayoutEffect(() => {
    loadRef.current = loadOptions;
    resolveRef.current = resolveOptions;
  });

  /* ── Labels ──────────────────────────────────────────────────────────── */

  // Every option seen — loaded, resolved or chosen — so a value keeps its label.
  const [known, setKnown] = useState<ReadonlyMap<string, SelectOption>>(() => new Map());

  const remember = useCallback((items: SelectOption[]) => {
    if (items.length === 0) return;
    setKnown((previous) => {
      const next = new Map(previous);
      items.forEach((option) => next.set(option.value, option));
      return next;
    });
  }, []);

  const staticIndex = useMemo(
    () => new Map((options ?? []).map((option) => [option.value, option])),
    [options],
  );

  const optionFor = useCallback(
    (value: string) => staticIndex.get(value) ?? known.get(value),
    [staticIndex, known],
  );

  /* ── Static mode: filter, then render a page at a time ───────────────── */

  // How many are rendered, for THIS opening and search; a new one starts over.
  const shownKey = `${open}|${query}|${pageSize}`;
  const [shownState, setShownState] = useState({ key: shownKey, count: pageSize });
  const shown = shownState.key === shownKey ? shownState.count : pageSize;

  const staticMatches = useMemo(() => {
    if (isAsync) return [];
    const term = query.trim();
    const all = options ?? [];
    if (!term) return all;
    const test = searchFn ?? defaultSearch;
    return all.filter((option) => test(option, term));
  }, [isAsync, options, query, searchFn]);

  /* ── Async mode: the term actually searched ──────────────────────────── */

  // Taken at once when the panel opens (from the seed a keystroke opened it
  // with), then after each pause in typing.
  const [search, setSearch] = useState<{ open: boolean; term: string | null }>({
    open: false,
    term: null,
  });
  if (search.open !== open) setSearch({ open, term: open ? query.trim() : null });
  const term = search.open === open ? search.term : open ? query.trim() : null;

  useEffect(() => {
    if (!isAsync || !open) return;
    const trimmed = query.trim();
    if (trimmed === term) return;
    const timer = window.setTimeout(() => setSearch({ open: true, term: trimmed }), debounceMs);
    return () => window.clearTimeout(timer);
  }, [isAsync, open, query, term, debounceMs]);

  /* ── Async mode: pages ───────────────────────────────────────────────── */

  const [results, setResults] = useState<AsyncResults>(EMPTY_RESULTS);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingPage, setLoadingPage] = useState<number | null>(null);

  const resultsRef = useRef(results);
  const loadingPageRef = useRef(loadingPage);
  useLayoutEffect(() => {
    resultsRef.current = results;
    loadingPageRef.current = loadingPage;
  });
  const moreController = useRef<AbortController | null>(null);

  // The first page of the term being searched. A failed search waits for Retry
  // (which clears the failure and so runs this again) rather than looping.
  const firstPageFailed = failure !== null && failure.term === term && failure.page === 1;
  useEffect(() => {
    if (!isAsync || term === null || term.length < minSearchLength || firstPageFailed) return;
    // Reopening on the same search reuses what was loaded rather than flashing a spinner.
    if (resultsRef.current.term === term && resultsRef.current.page > 0) return;
    const load = loadRef.current;
    if (!load) return;

    moreController.current?.abort();
    const controller = new AbortController();
    load(term, 1, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        remember(page.items);
        const next = { term, items: page.items, page: 1, hasMore: page.hasMore };
        resultsRef.current = next;
        setResults(next);
        setFailure(null);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setFailure({ term, page: 1, error });
      },
    );
    return () => controller.abort();
  }, [isAsync, term, minSearchLength, firstPageFailed, remember]);

  useEffect(() => () => moreController.current?.abort(), []);

  const loadMore = useCallback(() => {
    if (!isAsync) {
      setShownState((current) => {
        const count = current.key === shownKey ? current.count : pageSize;
        return { key: shownKey, count: count < staticMatches.length ? count + pageSize : count };
      });
      return;
    }
    const current = resultsRef.current;
    const load = loadRef.current;
    if (!load || loadingPageRef.current !== null || !current.hasMore || current.term === null)
      return;
    const searched = current.term;
    const next = current.page + 1;
    const controller = new AbortController();
    moreController.current = controller;
    loadingPageRef.current = next;
    setLoadingPage(next);
    setFailure(null);
    load(searched, next, controller.signal).then(
      (page) => {
        loadingPageRef.current = null;
        setLoadingPage(null);
        if (controller.signal.aborted || resultsRef.current.term !== searched) return;
        remember(page.items);
        const previous = resultsRef.current;
        const seen = new Set(previous.items.map((option) => option.value));
        const merged = {
          term: searched,
          items: [...previous.items, ...page.items.filter((option) => !seen.has(option.value))],
          page: next,
          hasMore: page.hasMore,
        };
        resultsRef.current = merged;
        setResults(merged);
      },
      (error: unknown) => {
        loadingPageRef.current = null;
        setLoadingPage(null);
        if (!controller.signal.aborted) setFailure({ term: searched, page: next, error });
      },
    );
  }, [isAsync, shownKey, staticMatches.length, pageSize, remember]);

  const retry = useCallback(() => {
    if (failure && failure.page > 1) {
      // A later page failed: ask for that page again.
      loadMore();
      return;
    }
    // Clearing the failure is what asks for the first page again.
    resultsRef.current = EMPTY_RESULTS;
    setResults(EMPTY_RESULTS);
    setFailure(null);
  }, [failure, loadMore]);

  /* ── Resolving the labels of chosen values (the `?ids=` mode) ───────── */

  // Chosen values nobody has named yet. A string key, so the request below runs
  // when the SET changes, not on every render's fresh array.
  const missingKey = isAsync
    ? JSON.stringify(config.selectedValues.filter((value) => value !== '' && !optionFor(value)))
    : '[]';
  const [settledKey, setSettledKey] = useState<string | null>(null);

  useEffect(() => {
    const resolve = resolveRef.current;
    const missing = JSON.parse(missingKey) as string[];
    if (missing.length === 0 || !resolve) return;
    const controller = new AbortController();
    resolve(missing, controller.signal).then(
      (resolved) => {
        if (controller.signal.aborted) return;
        remember(resolved);
        setSettledKey(missingKey);
      },
      () => {
        // Labels are a nicety: a failure leaves the raw value showing.
        if (!controller.signal.aborted) setSettledKey(missingKey);
      },
    );
    return () => controller.abort();
  }, [missingKey, remember]);

  const resolving =
    isAsync && Boolean(resolveOptions) && missingKey !== '[]' && settledKey !== missingKey;

  if (!isAsync) {
    return {
      async: false,
      items: staticMatches.slice(0, shown),
      hasMore: staticMatches.length > shown,
      remaining: Math.max(0, staticMatches.length - shown),
      status: 'idle',
      error: null,
      belowMinLength: false,
      resolving: false,
      loadMore,
      retry,
      optionFor,
      remember,
    };
  }

  // Text typed but not yet searched (the pause after a keystroke) counts as
  // loading too. The results on hand are for an older term, and a fast "cash⏎"
  // must not choose the first row of a list that no longer matches the box.
  const typed = query.trim();
  const belowMinLength = open && typed.length < minSearchLength;
  const pending = open && !belowMinLength && typed !== term;
  const current = !pending && term !== null && results.term === term && results.page > 0;
  const failed = !pending && failure !== null && failure.term === term;
  const status: SourceStatus =
    !open || belowMinLength
      ? 'idle'
      : failed
        ? 'error'
        : !current
          ? 'loading'
          : loadingPage !== null
            ? 'loadingMore'
            : 'idle';

  return {
    async: true,
    // While a new search is typed or loads, the old results are not shown: they do not match it.
    items: current ? results.items : [],
    hasMore: current && results.hasMore,
    remaining: 0,
    status,
    error: failed ? failure.error : null,
    belowMinLength,
    resolving,
    loadMore,
    retry,
    optionFor,
    remember,
  };
}
