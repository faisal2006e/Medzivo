import type { I18nAdapter } from '../adapters/types';

const interpolate = (template: string, vars?: Record<string, unknown>): string =>
  template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => String(vars?.[name] ?? ''));

/**
 * A user-facing grid string through the host's `i18n` adapter, with an English
 * fallback.
 *
 * The fallback is passed as i18next's `defaultValue`, and used directly when
 * the host's `t` returns the key itself (the usual "missing translation"
 * answer) or throws — so the grid reads correctly before a host has
 * translated anything. Keys are listed in packages/PORTING.md.
 */
export function gridText(
  i18n: I18nAdapter | null | undefined,
  key: string,
  fallback: string,
  vars?: Record<string, unknown>,
): string {
  if (i18n && typeof i18n.t === 'function') {
    try {
      const translated = i18n.t(key, { defaultValue: fallback, ...vars });
      if (typeof translated === 'string' && translated !== '' && translated !== key) return translated;
    } catch {
      // A throwing host translator must not take a grid notification down with it.
    }
  }
  return interpolate(fallback, vars);
}

/**
 * What may be logged about a failed request. Axios errors carry the request
 * `config` — headers included, bearer token and all (H-1) — so the raw error
 * object is never logged.
 */
export function safeErrorSummary(error: unknown): { message: string; status?: number; code?: string } {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; response?: { status?: unknown } };
  return {
    message: typeof e.message === 'string' ? e.message : String(error),
    ...(typeof e.response?.status === 'number' ? { status: e.response.status } : {}),
    ...(typeof e.code === 'string' ? { code: e.code } : {}),
  };
}
