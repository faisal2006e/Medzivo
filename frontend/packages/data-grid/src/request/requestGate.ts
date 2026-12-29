/**
 * Decides whether a grid request goes out, and whether its response may touch
 * state. One instance per grid.
 *
 * It replaces two refs in BackOffice's ServerGrid that caused two defects:
 *
 *  - G-4: `isFetchingRef` — a request made while another was in flight was
 *    simply dropped. A filter, sort or search change typed during a slow
 *    request never reached the server; the grid kept showing the previous
 *    result. Now the newer request SUPERSEDES the in-flight one: the old one is
 *    aborted (through the AbortSignal handed to the HTTP adapter) and its
 *    response ignored even if it still arrives. The last user intent wins.
 *
 *  - G-3: `lastRequestParamsRef` — the dedupe key was recorded when a request
 *    started and never cleared when it failed, so the error state's "Try again"
 *    built the same key and was skipped as a duplicate: a button that did
 *    nothing. A failed request now forgets its key, and `forget()` is what the
 *    retry calls anyway.
 */
export interface RequestTicket {
  readonly seq: number;
  readonly key: string;
  readonly signal: AbortSignal;
  /** The response must replace the rows on screen rather than append (infinite scroll). */
  readonly replaceRows: boolean;
}

export class LatestRequestGate {
  private seq = 0;
  private current: { ticket: RequestTicket; controller: AbortController } | null = null;
  private lastKey: string | null = null;

  /**
   * Starts a request for `key`, or returns null for an exact duplicate — of the
   * request in flight, or of the last one that went out and did not fail.
   */
  begin(key: string, replaceRows: boolean): RequestTicket | null {
    if (this.current) {
      if (this.current.ticket.key === key) return null;
      // Superseded. The rows on screen still belong to whatever preceded the
      // superseded request, so if that one was going to replace them, so must
      // this one.
      replaceRows = replaceRows || this.current.ticket.replaceRows;
      this.current.controller.abort();
      this.current = null;
    } else if (key === this.lastKey) {
      return null;
    }

    const controller = new AbortController();
    const ticket: RequestTicket = { seq: ++this.seq, key, signal: controller.signal, replaceRows };
    this.current = { ticket, controller };
    this.lastKey = key;
    return ticket;
  }

  /** True while `ticket` is the newest request — only then may its outcome touch state. */
  isCurrent(ticket: RequestTicket): boolean {
    return this.current?.ticket.seq === ticket.seq;
  }

  /**
   * Settles `ticket`. Returns false when it was superseded, in which case the
   * caller must ignore its outcome entirely. A failed request forgets its key
   * so the same request can be retried (G-3).
   */
  settle(ticket: RequestTicket, ok: boolean): boolean {
    if (!this.isCurrent(ticket)) return false;
    this.current = null;
    if (!ok) this.lastKey = null;
    return true;
  }

  /** Forget the dedupe key: the next request goes out even if it is identical to the last. */
  forget(): void {
    this.lastKey = null;
  }

  get inFlight(): boolean {
    return this.current !== null;
  }

  /**
   * Abort whatever is in flight (unmount). An aborted request never completed,
   * so its key is forgotten too: React StrictMode unmounts and remounts every
   * component once in development, and the remount's first request is
   * identical to the one just aborted — deduplicating it left the grid on its
   * loading skeleton for good.
   */
  abort(): void {
    this.current?.controller.abort();
    this.current = null;
    this.lastKey = null;
  }
}

/** True for the rejection an aborted request produces (fetch, axios and the adapter's own). */
export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: string; code?: string };
  return e.name === 'AbortError' || e.name === 'CanceledError' || e.code === 'ERR_CANCELED';
}
