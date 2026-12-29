// The named functions are bound to the default instance (i18next binds its members).
import i18next, {
  changeLanguage,
  t as translate,
  use as registerPlugin,
  type ParseKeys,
} from 'i18next';
import { initReactI18next } from 'react-i18next';
import clinical from './clinical.json';
import en from './en.json';

/** Any key of en.json or clinical.json — for labels stored as data (the nav config, breadcrumbs). */
export type TranslationKey = ParseKeys;

/**
 * i18n from the first commit.
 *
 * No user-facing string is written inline in a component — retrofitting that
 * across a hundred screens is the task that never happens, so it starts
 * enforced. The language is the BUSINESS's (Settings → Language & region), set
 * when the session — or, on the sign-in page, the public regional settings —
 * says which it is; English fills any gap. English ships at launch; the ported
 * components are already RTL-aware (logical properties, mirrored directional
 * icons), so Urdu and Arabic are a resource file, an entry in
 * {@link SUPPORTED_LOCALES} and one in the server's RegionalCatalog away.
 */
export const SUPPORTED_LOCALES = ['en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const RTL_LOCALES: ReadonlySet<string> = new Set(['ur', 'ar']);

export const resources = { en: { translation: { ...en, ...clinical } } } as const;

const STORAGE_KEY = 'medicore.locale';

function supported(locale: string | null | undefined): locale is Locale {
  return (SUPPORTED_LOCALES as readonly (string | null | undefined)[]).includes(locale);
}

/**
 * The last language this browser showed, so a reload paints in it — and in its
 * direction — before the session has answered. Without it a right-to-left clinic
 * would flash an English, left-to-right frame on every refresh.
 */
function rememberedLocale(): Locale {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return supported(value) ? value : 'en';
  } catch {
    return 'en';
  }
}

void registerPlugin(initReactI18next).init({
  resources,
  lng: rememberedLocale(),
  fallbackLng: 'en',
  // Resources are bundled, so there is nothing to wait for: `t` works on the
  // first render and in modules that run before React (the API client).
  initAsync: false,
  interpolation: { escapeValue: false },
  returnNull: false,
});

applyDocument(i18next.language);

function applyDocument(locale: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dir = RTL_LOCALES.has(locale) ? 'rtl' : 'ltr';
}

/** Switches the interface language (and direction); one this build does not ship falls back to English. */
export function setLocale(locale: string | null | undefined): void {
  const next = supported(locale) ? locale : 'en';
  if (i18next.language !== next) void changeLanguage(next);
  applyDocument(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* A preference for the next reload, not data. */
  }
}

/** Right-to-left? For code that positions things by hand (dropdown panels, calendars). */
export function isRtl(): boolean {
  return RTL_LOCALES.has(i18next.language);
}

export const t = translate;

/**
 * A key that is only known at run time — one the ported grid asks for, or a
 * list page's `{i18nKey}.title` — outside the typed keys. i18next's own
 * missing-key fallback (a `defaultValue` in `vars`) still applies.
 */
export function translateKey(key: string, vars?: Record<string, unknown>): string {
  return String(
    (translate as (key: string, options?: Record<string, unknown>) => unknown)(key, vars),
  );
}

export default i18next;
