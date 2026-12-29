import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { Column } from '@medicore/data-grid';
import { buildCsvContent, csvField, neutralizeFormula } from '../formats/csv';
import { buildWorkbook, buildWorksheetData } from '../formats/excel';
import * as hooks from '../hooks';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(here, '../..');
const frontend = path.resolve(pkgDir, '../..');

describe('H-2 CSV formula injection', () => {
  it('H_2_values_starting_with_a_formula_trigger_are_prefixed_with_a_quote', () => {
    expect(neutralizeFormula('=HYPERLINK("http://evil","Refund")')).toBe(`'=HYPERLINK("http://evil","Refund")`);
    expect(neutralizeFormula("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
    expect(neutralizeFormula('+1+1')).toBe("'+1+1");
    expect(neutralizeFormula('-1+cmd')).toBe("'-1+cmd");
    expect(neutralizeFormula('@SUM(A1:A9)')).toBe("'@SUM(A1:A9)");
    expect(neutralizeFormula('\t=1+1')).toBe("'\t=1+1");
    expect(neutralizeFormula('\r=1+1')).toBe("'\r=1+1");
  });

  it('H_2_numbers_and_plain_text_are_left_alone', () => {
    expect(neutralizeFormula(-12.5)).toBe('-12.5');
    expect(neutralizeFormula('-12.50')).toBe('-12.50');
    expect(neutralizeFormula('+44')).toBe('+44');
    expect(neutralizeFormula('Cola 330ml')).toBe('Cola 330ml');
    expect(neutralizeFormula(0)).toBe('0');
    expect(neutralizeFormula(false)).toBe('false');
    expect(neutralizeFormula(null)).toBe('');
  });

  it('H_2_rfc4180_quoting_still_applies_after_neutralising', () => {
    expect(csvField('=1,2')).toBe(`"'=1,2"`);
    expect(csvField('6" PIPE')).toBe('"6"" PIPE"');
    expect(csvField('\r=1')).toBe(`"'\r=1"`);
    expect(csvField('line1\nline2')).toBe('"line1\nline2"');
  });

  it('H_2_a_whole_csv_file_is_safe_and_keeps_its_bom_and_crlf', () => {
    const columns: Column[] = [
      { field: 'name', headerName: 'Name', width: 100 },
      { field: 'balance', headerName: 'Balance', width: 100, dataType: 'number' },
    ];
    const csv = buildCsvContent([{ name: '=HYPERLINK("x")', balance: -250 }], columns);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe('\uFEFFName,Balance\r\n"\'=HYPERLINK(""x"")",-250');
  });

  it('H_2_excel_writes_text_cells_never_formulas', () => {
    const columns: Column[] = [{ field: 'name', headerName: 'Name', width: 100 }];
    const payload = '=HYPERLINK("http://evil","Refund")';
    expect(buildWorksheetData([{ name: payload }], columns)).toEqual([['Name'], [payload]]);
    const workbook = buildWorkbook([{ name: payload }], columns);
    const cell = workbook.Sheets.Data.A2;
    expect(cell).toMatchObject({ t: 's', v: payload });
    expect(cell.f).toBeUndefined();
    // Round-trip through the real file format: still a string, still no formula.
    const reread = XLSX.read(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }), { type: 'array', cellFormula: true });
    expect(reread.Sheets.Data.A2.t).toBe('s');
    expect(reread.Sheets.Data.A2.f).toBeUndefined();
  });
});

describe('G-9 SheetJS 0.20.3 from the SheetJS CDN', () => {
  it('G_09_the_imported_xlsx_is_0_20_3', () => {
    expect(XLSX.version).toBe('0.20.3');
    expect(typeof XLSX.utils.aoa_to_sheet).toBe('function');
    expect(typeof XLSX.writeFile).toBe('function');
  });

  it('G_09_the_manifest_and_lockfile_carry_no_xlsx_0_18', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    expect(manifest.dependencies.xlsx).toBe('https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz');
    const lock = fs.readFileSync(path.join(frontend, 'pnpm-lock.yaml'), 'utf8');
    expect(lock).not.toMatch(/xlsx@0\.18/);
    expect(lock).toMatch(/xlsx@https:\/\/cdn\.sheetjs\.com\/xlsx-0\.20\.3\/xlsx-0\.20\.3\.tgz/);
  });
});

describe('the ./hooks entry point', () => {
  it('exports_both_useExportModal_and_useExportHandlers', () => {
    expect(typeof hooks.useExportModal).toBe('function');
    expect(typeof hooks.useExportHandlers).toBe('function');
    const manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    expect(manifest.exports['./hooks'].default).toBe('./src/hooks/index.ts');
  });
});

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });

describe('H-1 no debug logging (data-export)', () => {
  it('H_1_there_is_no_console_log_in_data_export', () => {
    const files = walk(path.join(pkgDir, 'src'));
    expect(files.length).toBeGreaterThan(10);
    const offenders = files.filter((file) => /console\.log\s*\(/.test(fs.readFileSync(file, 'utf8'))).map((file) => path.basename(file));
    expect(offenders).toEqual([]);
  });
});
