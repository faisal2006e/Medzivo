#!/usr/bin/env node
/**
 * Bundle budgets (docs/17 §4), checked on the production build: what a screen makes the browser
 * download before it can draw — the entry and every chunk it imports statically — gzipped, as a
 * computer on a clinic's LAN (or a slow uplink) receives it. Reads Vite's manifest (dist/.vite/manifest.json).
 *
 *   pnpm build && pnpm budgets
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(web, 'dist');
const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'));
const budgets = JSON.parse(readFileSync(join(web, 'bundle-budgets.json'), 'utf8'));

const sizes = new Map();
function gzipKb(file) {
  if (!sizes.has(file))
    sizes.set(file, gzipSync(readFileSync(join(dist, file)), { level: 9 }).length / 1024);
  return sizes.get(file);
}

/** The chunk files a manifest entry pulls in before it runs: itself and its static imports, transitively. */
function closure(keys, seen = new Set()) {
  for (const key of keys) {
    const chunk = manifest[key];
    if (!chunk) throw new Error(`No "${key}" in the build manifest.`);
    if (seen.has(chunk.file)) continue;
    seen.add(chunk.file);
    closure(chunk.imports ?? [], seen);
  }
  return seen;
}

const total = (files) =>
  [...files].filter((file) => file.endsWith('.js')).reduce((sum, file) => sum + gzipKb(file), 0);

const entry = Object.keys(manifest).find((key) => manifest[key].isEntry);
const firstLoad = closure([entry]);
const backOffice = closure(
  ['src/layouts/BackOfficeLayout.tsx', 'src/features/dashboard/pages/DashboardPage.tsx'],
  new Set(firstLoad),
);
const patientPortal = closure(['src/features/portal/PortalApp.tsx'], new Set(firstLoad));
const chunks = Object.values(manifest).filter((chunk) => chunk.file.endsWith('.js'));
const largest = chunks.reduce(
  (max, chunk) => (gzipKb(chunk.file) > gzipKb(max.file) ? chunk : max),
  chunks[0],
);
const css = [...new Set(Object.values(manifest).flatMap((chunk) => chunk.css ?? []))].reduce(
  (sum, file) => sum + gzipKb(file),
  0,
);

const checks = [
  { name: 'First load (sign-in page)', kb: total(firstLoad), budget: budgets.firstLoadKb },
  { name: 'The patient portal', kb: total(patientPortal), budget: budgets.patientPortalKb },
  { name: 'The clinic app (dashboard)', kb: total(backOffice), budget: budgets.backOfficeKb },
  {
    name: `Largest single chunk (${largest.name ?? largest.file})`,
    kb: gzipKb(largest.file),
    budget: budgets.largestChunkKb,
  },
  { name: 'All CSS', kb: css, budget: budgets.cssKb },
];

// A patient's browser never downloads the clinic's own screens.
const backOfficeShell = manifest['src/layouts/BackOfficeLayout.tsx'].file;
const patientLoadsClinic = patientPortal.has(backOfficeShell);

// Nor does any clinic's or patient's browser download the admin portal.
const adminPortal = manifest['src/features/platform/PlatformApp.tsx'].file;
const clinicLoadsAdmin = [firstLoad, patientPortal, backOffice].some((files) => files.has(adminPortal));

let failed = patientLoadsClinic || clinicLoadsAdmin;
console.log('Bundle budgets (gzip):');
for (const check of checks) {
  const ok = check.kb <= check.budget;
  failed ||= !ok;
  console.log(
    `  ${ok ? 'PASS' : 'FAIL'}  ${check.kb.toFixed(1).padStart(7)} KB ≤ ${String(check.budget).padStart(4)} KB  ${check.name}`,
  );
}
console.log(`  ${patientLoadsClinic ? 'FAIL' : 'PASS'}  a patient loads no clinic screens`);
console.log(`  ${clinicLoadsAdmin ? 'FAIL' : 'PASS'}  a clinic loads no admin-portal code`);
process.exit(failed ? 1 : 0);
