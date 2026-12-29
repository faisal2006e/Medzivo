/**
 * The rules every bucket form shares (docs/26 §2) — the portal's storage and a clinic's own — as the
 * server has them (StorageRules, StorageFolders), checked here first for a quicker answer.
 */

export const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
export const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-[0-9]$/;
export const ANY_REGION = /^[A-Za-z0-9-]{1,40}$/;
const FOLDER = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

/** ` /customers/ ` → `customers`; empty stays empty; null when it is not a folder. */
export function normaliseFolder(value: string): string | null {
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '');
  if (trimmed === '') return '';
  return FOLDER.test(trimmed) && !trimmed.split('/').some((part) => part === '.' || part === '..')
    ? trimmed
    : null;
}

/** `https://minio.example.com/` → `https://minio.example.com`; null when not an http(s) address of a host alone. */
export function normaliseServiceUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    const hostOnly =
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      (url.pathname === '/' || url.pathname === '') &&
      url.search === '' &&
      url.hash === '' &&
      url.username === '' &&
      url.password === '';
    return hostOnly ? url.origin : null;
  } catch {
    return null;
  }
}
