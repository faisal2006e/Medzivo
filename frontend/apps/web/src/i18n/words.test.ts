import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The names of the words in a file: as it is read, and as they are written in it. */
function names(file: string) {
  const text = readFileSync(resolve(import.meta.dirname, '..', file), 'utf8');
  let read = 0;
  JSON.parse(text, (name, value) => {
    if (name !== '') read += 1;
    return value as unknown;
  });
  const written = [...text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/g)].filter((match) => match[1]);
  return { read, written: written.length };
}

describe('the words of the interface', () => {
  // The second of two takes the place of the first without a word: a heading once read "Due {{date}}".
  it.each(['i18n/en.json', 'i18n/clinical.json', 'features/platform/i18n/en.json'])(
    'has each name once in %s',
    (file) => {
      const { read, written } = names(file);
      expect(written).toBe(read);
    },
  );
});
