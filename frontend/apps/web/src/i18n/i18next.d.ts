import 'i18next';
import type platform from '../features/platform/i18n/en.json';
import type clinical from './clinical.json';
import type en from './en.json';

/**
 * Typed resources: every `t('…')` key is checked against en.json and clinical.json at compile
 * time, so a missing key is a type error instead of a raw key on screen. The
 * admin portal's words live in its own file, loaded with the portal's chunk
 * (features/platform/i18n), and are typed here all the same.
 */
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof en & typeof clinical & { platform: typeof platform } };
    returnNull: false;
  }
}
