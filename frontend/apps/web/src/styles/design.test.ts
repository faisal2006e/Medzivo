import { describe, expect, it } from 'vitest';

/**
 * The parts of `frontend/DESIGN.md` a machine can check, so they do not drift back in. The printed
 * papers are the doctor's, not the product's, and are left out.
 */
const sources = import.meta.glob<string>(
  ['../**/*.tsx', '!../**/*.test.tsx', '!../features/letterPads/components/PadCanvas.tsx'],
  { query: '?raw', import: 'default', eager: true },
);

const RULES: [rule: string, pattern: RegExp, except?: RegExp][] = [
  ['no capitals for emphasis', /(?<![\w-])uppercase(?![\w-])/],
  ['no letter spacing', /(?<![\w-])tracking-/],
  ['nothing heavier than 600', /(?<![\w-])font-(bold|extrabold|black)(?![\w-])/],
  ['text sizes by name', /(?<![\w-])text-\[\d/],
  ['no glass', /backdrop-blur/],
  ['no gradients', /bg-(gradient|linear|radial)-|(linear|radial)-gradient\(/],
  ['no pills or large corners', /(?<![\w-])rounded-(2xl|3xl)(?![\w-])/],
  ['colours from the tokens', /className=[^\n]*#[0-9a-fA-F]{3,8}(?![0-9a-zA-Z])/],
  ['icons through ui/Icon', /from 'lucide-react'/, /components\/ui\/Icon\.tsx$/],
  ['the clinic’s own time box', /type="time"/],
];

/** Comments may name what the code must not do. */
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

describe('the design standard', () => {
  it.each(RULES)('%s', (_rule, pattern, except) => {
    const broken = Object.entries(sources)
      .filter(([file, source]) => !except?.test(file) && pattern.test(code(source)))
      .map(([file]) => file);
    expect(broken).toEqual([]);
  });
});
