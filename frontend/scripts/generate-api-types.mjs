/**
 * Writes `apps/web/src/types/api.ts` from the C# records and enums the API sends and takes, so the
 * screens cannot drift from the server. Run `pnpm types` after changing a DTO.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'backend/src');
const features = path.join(src, 'MediCore.Application/Features');
const folders = [
  ...['Appointments', 'Catalogs', 'Documents', 'Encounters', 'Laboratory', 'LetterPads', 'Patients', 'Portal', 'Prescriptions', 'Printing'].map((name) => path.join(features, name)),
  path.join(features, 'Reports/DashboardService.cs'),
  path.join(features, 'Settings/BranchService.cs'),
  path.join(src, 'MediCore.Api/Controllers/PortalController.cs'),
  path.join(src, 'MediCore.Domain/Clinical'),
  path.join(src, 'MediCore.Domain/Clinics'),
];
/** Server-side only: never on the wire. */
const SKIP = new Set(['PatientDetails', 'DoctorDetails', 'EncounterNotes', 'VitalReadings', 'UploadDocument']);

/** Records of other folders the ones above use, and the file that has them: the sign-in's types are written by hand. */
const ELSEWHERE = { PasswordPolicyDto: './auth' };

const files = folders.flatMap((entry) =>
  fs.statSync(entry).isDirectory()
    ? fs.readdirSync(entry).filter((name) => name.endsWith('.cs')).sort().map((name) => path.join(entry, name))
    : [entry],
);
const camel = (name) => name.charAt(0).toLowerCase() + name.slice(1);

/** Splits on commas outside angle brackets. */
function split(list) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at <= list.length; at++) {
    const char = list[at];
    if (char === '<') depth++;
    else if (char === '>') depth--;
    else if ((char === ',' && depth === 0) || at === list.length) {
      const part = list.slice(from, at).trim();
      if (part) parts.push(part);
      from = at + 1;
    }
  }
  return parts;
}

function type(cs) {
  const nullable = cs.endsWith('?');
  const bare = nullable ? cs.slice(0, -1) : cs;
  const generic = /^(\w+)<(.+)>$/.exec(bare);
  let ts;
  if (generic) {
    const args = split(generic[2]).map(type);
    if (generic[1].endsWith('List')) ts = args[0].includes('|') ? `(${args[0]})[]` : `${args[0]}[]`;
    else if (generic[1].endsWith('Dictionary')) ts = `Record<${args[0]}, ${args[1]}>`;
    else throw new Error(`Unknown generic: ${bare}`);
  } else {
    ts = { int: 'number', long: 'number', double: 'number', byte: 'number', bool: 'boolean', string: 'string', decimal: 'string', DateTime: 'string', DateOnly: 'string', object: 'unknown' }[bare] ?? bare;
  }
  return nullable ? `${ts} | null` : ts;
}

const enums = [];
const records = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\r/g, '');
  for (const match of text.matchAll(/public enum (\w+)[^{]*\{([^}]*)\}/g)) {
    enums.push([match[1], match[2].split(',').map((entry) => entry.split('=')[0].trim()).filter(Boolean).map(camel)]);
  }
  for (const match of text.matchAll(/public (?:sealed )?record (\w+)(\(|\s*\{)/g)) {
    const name = match[1];
    if (SKIP.has(name) || records.some(([known]) => known === name)) continue;
    let at = match.index + match[0].length;
    const from = at;
    const [open, close] = match[2] === '(' ? ['(', ')'] : ['{', '}'];
    for (let depth = 1; depth; at++) {
      if (text[at] === open) depth++;
      else if (text[at] === close) depth--;
    }
    const inside = text.slice(from, at - 1).replace(/\s+/g, ' ');
    // A positional record may carry a body too: what the service fills in afterwards.
    let body = '';
    const after = /^\s*(?::[^{;]*)?\{/.exec(text.slice(at));
    if (match[2] === '(' && after) {
      let end = at + after[0].length;
      const start = end;
      for (let depth = 1; depth; end++) {
        if (text[end] === '{') depth++;
        else if (text[end] === '}') depth--;
      }
      body = text.slice(start, end - 1).replace(/\s+/g, ' ');
    }
    const properties = (block) =>
      [...block.matchAll(/public (?:required )?([\w<>?, ]+?) (\w+) \{ get;/g)].map((property) => [camel(property[2]), type(property[1]), false]);
    const members = match[2] === '('
      ? split(inside).map((parameter) => {
          const [declared, fallback] = parameter.split(' = ');
          const cut = declared.lastIndexOf(' ');
          return [camel(declared.slice(cut + 1)), type(declared.slice(0, cut)), fallback !== undefined];
        }).concat(properties(body))
      : properties(inside);
    records.push([name, members]);
  }
}
const known = new Set([...enums, ...records].map(([name]) => name));
const imports = new Set();
for (const [name, members] of records)
  for (const [, ts] of members)
    for (const word of ts.match(/\b[A-Z]\w+/g) ?? [])
      if (ELSEWHERE[word]) imports.add(word);
      else if (word !== 'Record' && !known.has(word)) throw new Error(`${name} uses ${word}, which was not found`);

const out = [
  '/* Written by scripts/generate-api-types.mjs from the C# records — do not edit; run `pnpm types`. */',
  '',
  ...[...imports].map((name) => `import type { ${name} } from '${ELSEWHERE[name]}';\n`),
  ...enums.map(([name, values]) => `export type ${name} = ${values.map((value) => `'${value}'`).join(' | ')};`),
  '',
  ...records.map(([name, members]) => `export interface ${name} {\n${members.map(([key, ts, optional]) => `  ${key}${optional ? '?' : ''}: ${ts};`).join('\n')}\n}\n`),
].join('\n');
fs.writeFileSync(path.join(root, 'frontend/apps/web/src/types/api.ts'), out);
console.log(`${enums.length} enums, ${records.length} records`);
