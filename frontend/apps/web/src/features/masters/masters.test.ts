import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';

/**
 * The master list builds its messages from a namespace at run time
 * (`${i18nKey}.toasts.deleted`), where the typed `t` cannot check them. This
 * does: every master screen's namespace has every key the list reads.
 */
const EVERY_MASTER = [
  'title',
  'subtitle_one',
  'subtitle_other',
  'empty',
  'add',
  'actions.activate',
  'actions.deactivate',
  'form.newTitle',
  'form.editTitle',
  'toasts.created',
  'toasts.updated',
  'toasts.activated',
  'toasts.deactivated',
  'toasts.deleted',
  'confirmDelete.title',
  'confirmDelete.body',
  'confirmDelete.confirm',
  'confirmDeactivate.title',
  'confirmDeactivate.body',
];

const WITH_A_DEFAULT = [
  'actions.setDefault',
  'actions.isDefault',
  'toasts.madeDefault',
  'defaultLocked',
  'defaultInactive',
];

const MASTERS: Record<string, { hasDefault: boolean }> = {
  branches: { hasDefault: true },
};

function lookupKey(root: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      root,
    );
}

describe('master list messages', () => {
  it.each(Object.entries(MASTERS))(
    '%s has every message the master list uses',
    (namespace, { hasDefault }) => {
      const keys = [...EVERY_MASTER, ...(hasDefault ? WITH_A_DEFAULT : [])];
      const missing = keys.filter(
        (key) => typeof lookupKey(en, `${namespace}.${key}`) !== 'string',
      );
      expect(missing).toEqual([]);
      // "Still in use" exists, plain or plural.
      const inUse =
        lookupKey(en, `${namespace}.inUse`) ?? lookupKey(en, `${namespace}.inUse_other`);
      expect(typeof inUse).toBe('string');
    },
  );
});
