import type { ApiResult, ColumnAccessAdapter, GridColumnAccessResponseDto } from '../adapters/types';

type AccessResult = ApiResult<GridColumnAccessResponseDto | null>;

/**
 * The column-access responses of this session, shared by every consumer of a
 * grid: `useGridSettings` (settings), `ServerGrid` (G-2 stripping, G-10 default
 * sort, G-1 export cap) and `useColumnAccessFilter`. A page mounts all three at
 * once; they share ONE request per grid.
 *
 * It lives in `<GridAdapterProvider>` — one store per provider mount — and
 * deliberately nowhere else. BackOffice cached these rules in localStorage keyed
 * on a customer id it read out of the host's own storage; on a shared computer that
 * would let the next receptionist's grid render with the previous (possibly
 * manager's) column set before revalidating. The host clears this cache at
 * logout simply by remounting the provider (e.g. `key={session.userId}`).
 */
export interface ColumnAccessStore {
  /** The last response for `gridId` this session, for an instant first render. */
  peek(gridId: string): GridColumnAccessResponseDto | undefined;
  /**
   * Fetches the response. Concurrent calls share the request in flight. Calls
   * that pass the same `token` (a reset event, say) share one request even
   * when an older request is still in flight — so N listeners of one event cause
   * one fetch, not N.
   */
  load(gridId: string, token?: unknown): Promise<AccessResult>;
  /** Called with each new response for `gridId`. */
  subscribe(gridId: string, listener: (response: GridColumnAccessResponseDto) => void): () => void;
  /** Point the store at the host's current adapter (the provider does this when its adapters change). */
  setAdapter(adapter: ColumnAccessAdapter): void;
}

/** @param source the adapter, or a function returning the adapter in force at call time. */
export function createColumnAccessStore(source: ColumnAccessAdapter | (() => ColumnAccessAdapter)): ColumnAccessStore {
  let adapterSource = source;
  const getAdapter = (): ColumnAccessAdapter => (typeof adapterSource === 'function' ? adapterSource() : adapterSource);
  const latest = new Map<string, GridColumnAccessResponseDto>();
  const inFlight = new Map<string, { promise: Promise<AccessResult>; token: unknown }>();
  const listeners = new Map<string, Set<(response: GridColumnAccessResponseDto) => void>>();

  const start = (gridId: string, token: unknown): Promise<AccessResult> => {
    let promise: Promise<AccessResult>;
    const run = async (): Promise<AccessResult> => {
      try {
        const result = await getAdapter().getMine(gridId);
        if (result?.isSuccess && result.response) {
          // Only the newest request of a grid may publish, so a slow older
          // response cannot overwrite a fresher one.
          if (inFlight.get(gridId)?.promise === promise) {
            latest.set(gridId, result.response);
            listeners.get(gridId)?.forEach((listener) => listener(result.response!));
          }
        }
        return result ?? { isSuccess: false, message: 'No response', response: null };
      } catch (error) {
        return { isSuccess: false, message: error instanceof Error ? error.message : 'Request failed', response: null };
      } finally {
        if (inFlight.get(gridId)?.promise === promise) inFlight.delete(gridId);
      }
    };
    // Deferred by a microtask so `promise` is registered before the adapter
    // runs — an adapter that throws synchronously must not leave a settled
    // promise behind in `inFlight`.
    promise = Promise.resolve().then(run);
    inFlight.set(gridId, { promise, token });
    return promise;
  };

  return {
    peek: (gridId) => latest.get(gridId),
    load(gridId, token) {
      const pending = inFlight.get(gridId);
      if (pending && (token === undefined || pending.token === token)) return pending.promise;
      return start(gridId, token);
    },
    subscribe(gridId, listener) {
      let set = listeners.get(gridId);
      if (!set) {
        set = new Set();
        listeners.set(gridId, set);
      }
      set.add(listener);
      return () => {
        set!.delete(listener);
      };
    },
    setAdapter(adapter) {
      adapterSource = adapter;
    },
  };
}
