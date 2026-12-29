/**
 * A new idempotency key (docs/04 §1): one per document the user is making,
 * reused by every retry of it, so a request whose answer was lost cannot
 * post twice (BR-33). A v4 UUID — the browser's when it has one.
 */
export function newClientReference(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r % 4) + 8).toString(16);
  });
}
