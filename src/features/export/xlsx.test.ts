import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { writeXlsx, readXlsx, tableToSheet, sheetToTableData, serialToIso, isDateFormat, type XlsxSheet } from './xlsx';
import type { TableData } from '../../types';
import { stateWith } from '../../../test/calc-fixture';

// jsdom's Blob has no arrayBuffer(); read it the way browsers always could.
const bytes = (b: Blob) => new Promise<ArrayBuffer>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as ArrayBuffer); r.onerror = () => rej(r.error); r.readAsArrayBuffer(b); });

const table: TableData = {
  title: 'Heat exchanger',
  name: 'hx',
  columns: [
    { id: 'c1', name: 'Run', type: 'text' },
    { id: 'c2', name: 'T_in', type: 'number', unit: 'degC' },
    { id: 'c3', name: 'T_out', type: 'number', unit: 'degC' },
    { id: 'c4', name: 'dT', type: 'formula', formula: 'T_out - T_in', unit: 'degC' }
  ],
  rows: [
    { id: 'r1', cells: { c1: 'A', c2: '20', c3: '35.5' } },
    { id: 'r2', cells: { c1: 'B', c2: '21', c3: '40' } }
  ],
  totals: true
};

describe('xlsx writer / reader', () => {
  it('round-trips two sheets of strings, numbers, nulls and dates', async () => {
    stateWith([]);
    const sheets: XlsxSheet[] = [
      { name: 'Data [1]: a/b', rows: [['Name', 'Value (m)', 'When'], ['a & <b>', 1.5, '2026-03-01'], ['  padded ', -2e-3, null], [null, 0, 'x > y']], widths: [14, 10, 12] },
      { name: 'Second', rows: [['only', 'strings'], [null, null], ['end', 42]] }
    ];
    const blob = await writeXlsx(sheets);
    expect(blob.type).toContain('spreadsheetml');
    const back = await readXlsx(blob);
    expect(back.map((s) => s.name)).toEqual(['Data 1 ab', 'Second']);
    expect(back[0].rows).toEqual(sheets[0].rows);
    expect(back[1].rows).toEqual(sheets[1].rows);
  });

  it('writes well-formed parts with inline strings and numeric cells', async () => {
    const blob = await writeXlsx([{ name: 'S', rows: [['x', 2]] }]);
    const zip = await JSZip.loadAsync(await bytes(blob));
    const names = Object.keys(zip.files);
    for (const p of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']) expect(names).toContain(p);
    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet).toContain('<c r="A1" t="inlineStr"><is><t>x</t></is></c>');
    expect(sheet).toContain('<c r="B1"><v>2</v></c>');
    expect(() => new DOMParser().parseFromString(sheet, 'application/xml').getElementsByTagName('parsererror')[0]).not.toThrow();
  });

  it('exports computed formula values and totals as numbers', () => {
    stateWith([]);
    const s = tableToSheet(table, '.');
    expect(s.name).toBe('Heat exchanger');
    expect(s.rows[0]).toEqual(['Run', 'T_in (°C)', 'T_out (°C)', 'dT (°C)']);
    expect(s.rows[1]).toEqual(['A', 20, 35.5, 15.5]);
    expect(s.rows[2]).toEqual(['B', 21, 40, 19]);
    // totals: temperatures average
    expect(s.rows[3][0]).toBe('Total');
    expect(s.rows[3][3]).toBeCloseTo(17.25);
  });

  it('round-trips header units and numbers through sheetToTableData', () => {
    stateWith([]);
    const s = tableToSheet({ ...table, totals: false }, '.');
    const t = sheetToTableData(s, '.');
    expect(t.columns!.map((c) => [c.name, c.unit, c.type])).toEqual([['Run', undefined, 'text'], ['T_in', '°C', 'number'], ['T_out', '°C', 'number'], ['dT', '°C', 'number']]);
    const [c1, c2, c3] = t.columns!;
    expect(t.rows![0].cells[c2.id]).toBe('20');
    expect(t.rows![0].cells[c3.id]).toBe('35.5');
    expect(t.rows![1].cells[c1.id]).toBe('B');
    // With the previous table given, the formula column stays a formula (its numbers are ignored).
    const kept = sheetToTableData(s, '.', table);
    expect(kept.columns!.find((c) => c.name === 'dT')).toMatchObject({ id: 'c4', type: 'formula', formula: 'T_out - T_in' });
    expect(kept.rows![0].cells.c4).toBeUndefined();
    // Decimal-comma text cells are canonicalised.
    const de = sheetToTableData({ name: 'x', rows: [['v (m)'], ['1,5'], ['2,25']] }, ',');
    expect(de.columns![0]).toMatchObject({ name: 'v', unit: 'm', type: 'number' });
    expect(de.rows!.map((r) => r.cells[de.columns![0].id])).toEqual(['1.5', '2.25']);
  });

  it('reads shared strings, rich text, formulas, booleans and dates from hand-written XML', async () => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    zip.file('xl/workbook.xml', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Z" sheetId="2" r:id="rId7"/><sheet name="A" sheetId="1" r:id="rId3"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Type="w" Target="worksheets/sheet1.xml"/><Relationship Id="rId7" Type="w" Target="/xl/worksheets/sheet2.xml"/></Relationships>');
    zip.file('xl/sharedStrings.xml', '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2"><si><t>plain</t></si><si><r><rPr><b/></rPr><t>rich </t></r><r><t xml:space="preserve"> text</t></r><rPh sb="0" eb="1"><t>ignored</t></rPh></si></sst>');
    zip.file('xl/styles.xml', '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="[$-409]d\\-mmm\\-yy;@"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs></styleSheet>');
    zip.file('xl/worksheets/sheet1.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>inl</t></is></c></row>' +
      '<row r="3"><c r="A3"><v>1.25</v></c><c r="B3" t="b"><v>1</v></c><c r="C3"><f>A3*2</f><v>2.5</v></c><c r="D3" t="str"><f>"a"&amp;"b"</f><v>ab</v></c></row>' +
      '<row r="4"><c r="A4" s="1"><v>45000</v></c><c r="B4" s="2"><v>59</v></c><c r="C4" s="3"><v>0.5</v></c><c r="D4" t="e"><v>#DIV/0!</v></c></row>' +
      '</sheetData></worksheet>');
    zip.file('xl/worksheets/sheet2.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row><c><v>7</v></c><c t="b"><v>0</v></c></row></sheetData></worksheet>');
    const blob = new Blob([await zip.generateAsync({ type: 'arraybuffer' })]);
    const sheets = await readXlsx(blob);
    expect(sheets.map((s) => s.name)).toEqual(['Z', 'A']);
    expect(sheets[0].rows).toEqual([[7, 'FALSE']]);
    expect(sheets[1].rows).toEqual([
      ['plain', 'rich  text', null, 'inl'],
      [null, null, null, null],
      [1.25, 'TRUE', 2.5, 'ab'],
      ['2023-03-15', '1900-02-28', 0.5, '#DIV/0!']
    ]);
  });

  it('knows Excel serial dates and date formats', () => {
    expect(serialToIso(1)).toBe('1900-01-01');
    expect(serialToIso(61)).toBe('1900-03-01');
    expect(serialToIso(45658)).toBe('2025-01-01');
    expect(isDateFormat('yyyy-mm-dd')).toBe(true);
    expect(isDateFormat('mm:ss')).toBe(false);
    expect(isDateFormat('0.00')).toBe(false);
    expect(isDateFormat('"Day" d')).toBe(true);
  });
});
