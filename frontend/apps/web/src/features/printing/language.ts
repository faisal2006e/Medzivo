import i18next from '@/i18n';
import type { PageWords } from './pageHtml';

/** The language a printed page says it is in, and which way it runs. */
export function currentLanguage(): PageWords {
  return { language: i18next.language, direction: i18next.dir() };
}
