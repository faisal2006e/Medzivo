import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, '../..'); // packages/data-grid
const src = path.join(pkg, 'src');
const packagesDir = path.resolve(pkg, '..');
const frontend = path.resolve(packagesDir, '..');

const read = (file: string) => fs.readFileSync(file, 'utf8');
const name = (file: string) => path.relative(packagesDir, file).replaceAll('\\', '/');
const walk = (dir: string, match: RegExp): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(full, match);
    return match.test(entry.name) ? [full] : [];
  });
const stripCssComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** Block and line comments out of TS/TSX (a `//` right after `:` is a URL, not a comment). */
const stripCodeComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const withoutComments = (file: string) =>
  file.endsWith('.css') ? stripCssComments(read(file)) : stripCodeComments(read(file));
const sourceFiles = (dir: string) =>
  walk(dir, /\.(ts|tsx)$/).filter((f) => !/[\\/](__tests__|test)[\\/]/.test(f));
/** `file: match` for every file whose text matches `pattern`. */
const offenders = (files: string[], pattern: RegExp, text: (file: string) => string = read) =>
  files.flatMap((file) => {
    const hit = text(file).match(pattern);
    return hit ? [`${name(file)}: ${hit[0]}`] : [];
  });

const STYLES = ['Grid.css', 'ServerGrid.css', 'Theme.css'].map((f) => path.join(src, 'styles', f));
const TOKENS = path.join(packagesDir, 'theme', 'tokens.css');

describe('G-7 the grid stylesheet is scoped and themed', () => {
  it('G_07_every_rule_is_scoped_to_the_grid_and_no_global_rule_remains', () => {
    const unscoped: string[] = [];
    for (const file of STYLES) {
      const css = stripCssComments(read(file));
      for (const [, raw] of css.matchAll(/([^{};]+)\{/g)) {
        const prelude = raw.trim();
        if (prelude.startsWith('@')) continue;
        if (/^(from|to|[\d.]+%)(\s*,\s*(from|to|[\d.]+%))*$/.test(prelude)) continue; // keyframe steps
        for (const selector of prelude.split(',').map((s) => s.trim())) {
          if (
            !selector.includes('.medicore-grid') ||
            /^(\*|body|html|#root|:root)\b/.test(selector)
          ) {
            unscoped.push(`${name(file)}: ${selector}`);
          }
        }
      }
    }
    expect(unscoped).toEqual([]);
  });

  it('G_07_no_literal_colours_or_DM_Sans_remain_and_dark_mode_is_the_class', () => {
    const cssText = (file: string) =>
      stripCssComments(read(file)).replace(/url\([^)]*\)/g, 'url()');
    expect(offenders(STYLES, /#[0-9a-fA-F]{3,8}\b/, cssText)).toEqual([]);
    expect(offenders(STYLES, /DM Sans|prefers-color-scheme/, cssText)).toEqual([]);
    const tsx = sourceFiles(src).filter((f) => f.endsWith('.tsx'));
    expect(offenders(tsx, /["'`][^"'`\n]*#[0-9a-fA-F]{6}\b/, withoutComments)).toEqual([]);
  });

  it('G_07_no_undefined_brand_or_animate_slide_in_classes', () => {
    expect(
      offenders([...sourceFiles(src), ...STYLES], /\bbrand-\d|animate-slide-in/, withoutComments),
    ).toEqual([]);
  });

  it('G_07_every_token_the_grid_reads_is_defined_by_the_theme', () => {
    const tokens = read(TOKENS);
    const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const local = new Set(['--dg-item-hover']);
    const used = new Set<string>();
    for (const file of [...STYLES, ...sourceFiles(src)]) {
      for (const m of withoutComments(file).matchAll(/var\((--[\w-]+)/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(30);
    expect([...used].filter((token) => !defined.has(token) && !local.has(token))).toEqual([]);
  });

  it('G_07_the_grid_is_plain_no_gradients_capitals_or_spaced_letters', () => {
    const decoration = /gradient\(|text-transform\s*:\s*uppercase|letter-spacing/i;
    expect(offenders(STYLES, decoration, withoutComments)).toEqual([]);
  });

  it('G_07_the_theme_has_one_dark_strategy_and_keeps_the_tokens_the_grid_stands_on', () => {
    const tokens = read(TOKENS);
    expect(tokens).toContain('@custom-variant dark (&:where(.dark, .dark *));');
    expect(tokens).not.toMatch(/prefers-color-scheme/);
    const required = [
      ...['graphite', 'pen', 'mark', 'flag', 'strike'].flatMap((ramp) =>
        [50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((step) => `--color-${ramp}-${step}`),
      ),
      '--color-plum-500',
      '--color-paper',
      '--color-surface',
      '--color-frame',
      '--color-inset',
      '--color-ink',
      '--color-rule',
      '--color-rule-subtle',
      '--color-rule-strong',
      '--font-sans',
      '--font-mono',
      '--text-2xs',
      '--text-xs',
      '--text-sm',
      '--text-base',
      '--text-md',
      '--spacing',
      '--radius-sm',
      '--radius-md',
      '--radius-lg',
      '--radius-xl',
      '--radius-2xl',
      '--shadow-xs',
      '--shadow-lg',
      '--shadow-xl',
    ];
    expect(required.filter((token) => !tokens.includes(`${token}:`))).toEqual([]);
    const pieces = [
      '@keyframes rise',
      '@keyframes fade-in',
      '@keyframes pulse-soft',
      '@keyframes slide-in-end',
      '.skeleton',
      ':focus-visible',
      "[dir='rtl'] {",
      '@media (prefers-reduced-motion: reduce)',
    ];
    expect(pieces.filter((piece) => !tokens.includes(piece))).toEqual([]);
    expect(tokens).not.toMatch(/\b(school|student|registrar|teacher|principal|pupil)\b/i);
  });
});

describe('G-13 the grid CSS is imported exactly once, by the host', () => {
  it('G_13_no_component_imports_a_stylesheet', () => {
    expect(offenders(sourceFiles(src), /import\s+['"][^'"]+\.css['"]/)).toEqual([]);
  });

  it('G_13_the_package_exports_one_stylesheet_that_holds_all_of_it', () => {
    const manifest = JSON.parse(read(path.join(pkg, 'package.json')));
    expect(manifest.exports['./styles.css']).toBe('./src/styles/index.css');
    const index = read(path.join(src, 'styles', 'index.css'));
    expect(index).toMatch(/@import "\.\/Grid\.css";/);
    expect(index).toMatch(/@import "\.\/ServerGrid\.css";/);
    expect(index).toMatch(/@import "\.\/Theme\.css";/);
  });
});

describe('H-1 no debug logging', () => {
  const all = () => [
    ...walk(path.join(packagesDir, 'data-grid', 'src'), /\.(ts|tsx)$/),
    ...walk(path.join(packagesDir, 'data-export', 'src'), /\.(ts|tsx)$/),
  ];

  it('H_1_there_is_no_console_log_in_either_package', () => {
    const files = all();
    expect(files.length).toBeGreaterThan(30);
    expect(offenders(files, /console\.log\s*\(/)).toEqual([]);
  });

  it('H_1_no_log_call_is_handed_request_config_or_headers', () => {
    const files = all().filter((f) => !/[\\/](__tests__|test)[\\/]/.test(f));
    expect(
      offenders(files, /console\.(error|warn|info|debug)\([^)]*\b(config|headers|authHeaders)\b/),
    ).toEqual([]);
  });

  it('H_1_a_caught_error_is_logged_only_as_a_summary', () => {
    // An HTTP client (axios) error carries the request config — the bearer
    // token included — so a raw caught error must never reach the console:
    // only `safeErrorSummary(…)` / `describeError(…)` of it.
    const files = all().filter((f) => !/[\\/](__tests__|test)[\\/]/.test(f));
    const raw = files.flatMap((file) =>
      consoleCallArguments(stripCodeComments(read(file)))
        .filter((args) => /(^|,)\s*(error|err|e|reason|agentErr)\s*(,|$)/.test(args))
        .map((args) => `${name(file)}: ${args.replace(/\s+/g, ' ').trim()}`),
    );
    expect(raw).toEqual([]);
  });
});

/** The argument text of every console.warn/error/info/debug call in `code`. */
function consoleCallArguments(code: string): string[] {
  const calls: string[] = [];
  const start = /console\.(?:warn|error|info|debug)\(/g;
  for (let m = start.exec(code); m; m = start.exec(code)) {
    let depth = 1;
    let i = start.lastIndex;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === '(') depth++;
      else if (code[i] === ')') depth--;
    }
    calls.push(code.slice(start.lastIndex, i - 1));
  }
  return calls;
}

describe('H-3 one React', () => {
  it('H_3_the_lockfile_resolves_react_and_react_dom_to_one_version_only', () => {
    // One React for the app and the ported packages (React 19 since Phase 7): two copies break hooks.
    const lock = read(path.join(frontend, 'pnpm-lock.yaml'));
    const versions = new Set(
      [...lock.matchAll(/^\s{2}'?(react|react-dom)@(\d+\.\d+\.\d+)/gm)].map(
        (m) => `${m[1]}@${m[2]}`,
      ),
    );
    expect([...versions].toSorted()).toEqual([
      `react-dom@${React.version}`,
      `react@${React.version}`,
    ]);
    expect(React.version).toMatch(/^19\./);
  });
});
