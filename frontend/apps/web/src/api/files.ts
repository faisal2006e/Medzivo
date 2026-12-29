import { http } from './client';

/**
 * Files over the API: a download that is not an envelope (the import
 * template), and the checks an upload deserves before it leaves the browser.
 */

/**
 * Downloads `url` and hands it to the browser as a file, named by the
 * server's `Content-Disposition` when it sends one. Goes through the API
 * client, so the bearer token, the refresh on 401 and the error mapping apply;
 * a failure rejects with an ApiError like any request.
 */
export async function downloadFile(
  url: string,
  fallbackName: string,
  params?: Record<string, unknown>,
): Promise<void> {
  const response = await http.get<Blob>(url, { params, responseType: 'blob' });
  const header = response.headers['content-disposition'];
  saveBlob(response.data, fileNameFrom(typeof header === 'string' ? header : null) ?? fallbackName);
}

/** `attachment; filename*=UTF-8''products%20template.xlsx` → "products template.xlsx". */
export function fileNameFrom(disposition: string | null | undefined): string | null {
  if (!disposition) return null;
  const encoded = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* Malformed: fall through to the plain form. */
    }
  }
  const plain = /filename\s*=\s*("?)([^";]+)\1/i.exec(disposition);
  return plain?.[2]?.trim() || null;
}

function saveBlob(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked a moment later: some browsers read the URL after click() returns.
  window.setTimeout(() => URL.revokeObjectURL(href), 1_000);
}

/** What an upload may be, checked before it is sent (the server checks again). */
export interface FileRule {
  /** Accepted MIME types, and the extensions that stand in when a browser reports none. */
  types: readonly string[];
  extensions: readonly string[];
  maxBytes: number;
}

export type FileProblem = 'type' | 'size' | null;

export function checkFile(file: File, rule: FileRule): FileProblem {
  const extension = file.name.includes('.')
    ? file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    : '';
  const typeOk = file.type
    ? rule.types.includes(file.type) || rule.extensions.includes(extension)
    : rule.extensions.includes(extension);
  if (!typeOk) return 'type';
  if (file.size > rule.maxBytes) return 'size';
  return null;
}

/** "2 MB", "1.5 MB", "320 KB" — for limits and file sizes in messages. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
