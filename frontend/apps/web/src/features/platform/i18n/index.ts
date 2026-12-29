import i18next from 'i18next';
import en from './en.json';

/**
 * The admin portal's words (`platform.*`), added to the app's English when the portal's own chunk
 * loads. A clinic's browser never loads the portal, so it never downloads them either — they would
 * otherwise ride in every computer's first load (docs/17 §4). The keys stay typed: i18next.d.ts reads
 * this file beside the app's.
 */
export function addPlatformStrings(): void {
  i18next.addResourceBundle('en', 'translation', { platform: en }, true, true);
}
