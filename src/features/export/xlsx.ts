// Minimal Office Open XML (.xlsx) writer and reader on JSZip + DOMParser — no SheetJS.
// Writer: numbers as numeric cells, strings as inline strings, nulls as gaps. Reader: shared / inline / formula
// strings, booleans, dates (styled serials → ISO), sparse rows padded with null so rows[r][c] is positional.
import JSZip from 'jszip';
import type { TableData } from '../../types';
import { evalTable, columnTotal, defaultTotal, isNumericCol } from '../../blocks/data/model';
import { normaliseUnits, prettyUnit, fmtNum } from '../../calc/api';
import { parseNumber } from '../../blocks/data/csv';
import { importGrid } from '../../blocks/data/TableBlock';

export interface XlsxSheet {
  name: string;
  rows: (string | number | null)[][];
  widths?: number[]; // column widths in characters
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ------------------------------------------------------------------ helpers

/** 0 → A, 25 → Z, 26 → AA. */
export function colLetter(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** "AB12" → column index 27 (0-based). */
export function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    if (ch < 'A' || ch > 'Z') break;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

// XML 1.0 forbids most control characters; strip them rather than produce a file Excel refuses.
const xmlEsc = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Sheet names: ≤31 chars, none of []:*?/\, not blank, unique (case-insensitive). */
function sheetNames(sheets: XlsxSheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    let base = String(s.name ?? '').replace(/[[\]:*?/\\]/g, '').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base, n = 1;
    while (used.has(name.toLowerCase())) { const suffix = ` (${++n})`; name = base.slice(0, 31 - suffix.length) + suffix; }
    used.add(name.toLowerCase());
    return name;
  });
}

// ------------------------------------------------------------------ write

function sheetXml(sheet: XlsxSheet): string {
  const rows = sheet.rows ?? [];
  const width = rows.reduce((w, r) => Math.max(w, r?.length ?? 0), 0);
  const out: string[] = [];
  rows.forEach((r, ri) => {
    const cells: string[] = [];
    (r ?? []).forEach((v, ci) => {
      if (v == null) return;
      const ref = `${colLetter(ci)}${ri + 1}`;
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) return;
        cells.push(`<c r="${ref}"><v>${v}</v></c>`);
      } else {
        const t = String(v);
        const sp = /^\s|\s$/.test(t) ? ' xml:space="preserve"' : '';
        cells.push(`<c r="${ref}" t="inlineStr"><is><t${sp}>${xmlEsc(t)}</t></is></c>`);
      }
    });
    out.push(`<row r="${ri + 1}">${cells.join('')}</row>`);
  });
  const dim = width && rows.length ? `A1:${colLetter(width - 1)}${rows.length}` : 'A1';
  const cols = (sheet.widths ?? []).map((w, i) => (Number.isFinite(w) && w > 0 ? `<col min="${i + 1}" max="${i + 1}" width="${Math.min(255, Math.max(1, w))}" customWidth="1"/>` : '')).join('');
  return XML_HEAD +
    `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<dimension ref="${dim}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    (cols ? `<cols>${cols}</cols>` : '') +
    `<sheetData>${out.join('')}</sheetData>` +
    '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
    '</worksheet>';
}

const STYLES_XML = XML_HEAD +
  `<styleSheet xmlns="${NS_MAIN}">` +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

/** Build a workbook. Opens in Excel, LibreOffice and Numbers. */
export async function writeXlsx(sheets: XlsxSheet[]): Promise<Blob> {
  const list = sheets.length ? sheets : [{ name: 'Sheet1', rows: [] }];
  const names = sheetNames(list);
  const zip = new JSZip();
  const put = (path: string, xml: string) => { zip.file(path, xml, { createFolders: false }); };
  const types = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
  ];
  const wbSheets: string[] = [];
  const wbRels: string[] = [];
  list.forEach((s, i) => {
    const n = i + 1;
    put(`xl/worksheets/sheet${n}.xml`, sheetXml(s));
    types.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    wbSheets.push(`<sheet name="${xmlEsc(names[i])}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRels.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
  });
  wbRels.push(`<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`);
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  put('[Content_Types].xml', XML_HEAD + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types.join('')}</Types>`);
  put('_rels/.rels', XML_HEAD + `<Relationships xmlns="${NS_PKG_REL}">` +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    '</Relationships>');
  put('xl/workbook.xml', XML_HEAD + `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><bookViews><workbookView/></bookViews><sheets>${wbSheets.join('')}</sheets></workbook>`);
  put('xl/_rels/workbook.xml.rels', XML_HEAD + `<Relationships xmlns="${NS_PKG_REL}">${wbRels.join('')}</Relationships>`);
  put('xl/styles.xml', STYLES_XML);
  put('docProps/core.xml', XML_HEAD +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:creator>UniNote</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`);
  put('docProps/app.xml', XML_HEAD +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>UniNote</Application></Properties>');
  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  return new Blob([bytes], { type: XLSX_MIME });
}

// ------------------------------------------------------------------ read

function blobBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof (file as any).arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });
}

const parseXml = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml');
const byTag = (root: ParentNode, tag: string): Element[] => [...(root as Element | Document).getElementsByTagNameNS('*', tag)];
const children = (el: Element, tag: string): Element[] => [...el.children].filter((c) => c.localName === tag);

/** Text of every <t> under an <si> / <is>, skipping phonetic (rPh) runs. */
function richText(el: Element): string {
  return byTag(el, 't').filter((t) => t.parentElement?.localName !== 'rPh').map((t) => t.textContent ?? '').join('');
}

// Built-in number formats that are dates (18–21 and 45–47 are times only).
const DATE_FMT_IDS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** A custom format with day/year, or a month without hours/seconds, shows a date. */
export function isDateFormat(code: string): boolean {
  const c = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  if (/general/i.test(c)) return false;
  if (/[dy]/i.test(c)) return true;
  return /m/i.test(c) && !/[hs]/i.test(c);
}

/** Excel serial (1900 system, with its leap-year bug) → ISO date. */
export function serialToIso(serial: number): string {
  let d = Math.floor(serial);
  if (d < 61) d += 1; // 1900-02-29 never happened; Excel counts it
  const t = new Date(Date.UTC(1899, 11, 30) + d * 864e5);
  return t.toISOString().slice(0, 10);
}

function dateStyles(xml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!xml) return out;
  const doc = parseXml(xml);
  const custom = new Map<number, boolean>();
  for (const f of byTag(doc, 'numFmt')) custom.set(Number(f.getAttribute('numFmtId')), isDateFormat(f.getAttribute('formatCode') ?? ''));
  const xfs = byTag(doc, 'cellXfs')[0];
  if (!xfs) return out;
  children(xfs, 'xf').forEach((xf, i) => {
    const id = Number(xf.getAttribute('numFmtId') ?? 0);
    if (DATE_FMT_IDS.has(id) || custom.get(id)) out.add(i);
  });
  return out;
}

function readSheet(xml: string, shared: string[], dates: Set<number>): (string | number | null)[][] {
  const doc = parseXml(xml);
  const rows: (string | number | null)[][] = [];
  let width = 0;
  let nextRow = 0;
  for (const row of byTag(doc, 'row')) {
    const rAttr = Number(row.getAttribute('r'));
    const ri = rAttr > 0 ? rAttr - 1 : nextRow;
    nextRow = ri + 1;
    const cells: (string | number | null)[] = rows[ri] ?? [];
    rows[ri] = cells;
    let nextCol = 0;
    for (const c of children(row, 'c')) {
      const ref = c.getAttribute('r');
      const ci = ref && /^[A-Za-z]+\d+$/.test(ref) ? colIndex(ref) : nextCol;
      nextCol = ci + 1;
      cells[ci] = cellValue(c, shared, dates);
      width = Math.max(width, ci + 1);
    }
  }
  for (let r = 0; r < rows.length; r++) {
    const cells = rows[r] ?? (rows[r] = []);
    for (let c = 0; c < width; c++) if (cells[c] === undefined) cells[c] = null;
    cells.length = width;
  }
  return rows;
}

function cellValue(c: Element, shared: string[], dates: Set<number>): string | number | null {
  const t = c.getAttribute('t') ?? 'n';
  const v = children(c, 'v')[0]?.textContent ?? null;
  switch (t) {
    case 's': return v == null ? null : shared[Number(v)] ?? '';
    case 'inlineStr': { const is = children(c, 'is')[0]; return is ? richText(is) : v ?? ''; }
    case 'b': return v === '1' ? 'TRUE' : v == null ? null : 'FALSE';
    case 'str': case 'e': return v ?? '';
    case 'd': return v == null ? null : /^\d{4}-\d{2}-\d{2}T00:00(:00(\.0+)?)?$/.test(v) ? v.slice(0, 10) : v;
    default: {
      if (v == null || v.trim() === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return v;
      // Formulas keep their cached <v>; a date-styled serial becomes ISO text.
      const s = Number(c.getAttribute('s') ?? -1);
      if (dates.has(s) && n >= 1) return serialToIso(n);
      return n;
    }
  }
}

/** Read every worksheet of a workbook, in workbook order. */
export async function readXlsx(file: Blob): Promise<XlsxSheet[]> {
  const zip = await JSZip.loadAsync(await blobBytes(file));
  const text = async (path: string) => {
    const f = zip.file(path) ?? zip.file(path.replace(/^\//, ''));
    return f ? f.async('string') : undefined;
  };
  const wbXml = await text('xl/workbook.xml');
  if (!wbXml) throw new Error('Not a workbook (xl/workbook.xml missing)');
  const rels = new Map<string, string>();
  const relXml = await text('xl/_rels/workbook.xml.rels');
  if (relXml) for (const r of byTag(parseXml(relXml), 'Relationship')) rels.set(r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '');
  const sstXml = await text('xl/sharedStrings.xml');
  const shared = sstXml ? byTag(parseXml(sstXml), 'si').map(richText) : [];
  const dates = dateStyles(await text('xl/styles.xml'));
  const out: XlsxSheet[] = [];
  const sheets = byTag(parseXml(wbXml), 'sheet');
  for (let i = 0; i < sheets.length; i++) {
    const el = sheets[i];
    const rid = el.getAttributeNS(NS_REL, 'id') ?? el.getAttribute('r:id') ?? '';
    const target = rels.get(rid) ?? `worksheets/sheet${i + 1}.xml`;
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    const xml = await text(path);
    if (!xml) continue;
    out.push({ name: el.getAttribute('name') ?? `Sheet${i + 1}`, rows: readSheet(xml, shared, dates) });
  }
  return out;
}

// ------------------------------------------------------------------ tables

/** Header label "T_in (°C)". */
const colHeader = (name: string, unit: string) => (unit ? `${name} (${prettyUnit(normaliseUnits(unit))})` : name);

/** Table → sheet: computed formula values and numbers as real numeric cells, a totals row when shown. */
export function tableToSheet(data: TableData, decimal: '.' | ',' = '.', sig = 6): XlsxSheet {
  const ev = evalTable(data, decimal, sig);
  const head = ev.cols.map((co) => colHeader(co.col.name, co.unit));
  const body = ev.rows.map((r) => r.map((cell, ci) => {
    const c = ev.cols[ci].col;
    if (c.type === 'formula') return cell.error ? null : Number.isFinite(cell.num) ? cell.num : cell.text || null;
    if (c.type === 'number') return cell.invalid ? cell.raw || null : Number.isFinite(cell.num) ? cell.num : null;
    return cell.raw ? cell.raw : null;
  }));
  const rows: XlsxSheet['rows'] = [head, ...body];
  if (data.totals) {
    const first = ev.cols.findIndex((co) => !isNumericCol(co.col));
    rows.push(ev.cols.map((co, ci) => {
      const t = columnTotal(ev, ci, co.col.total ?? defaultTotal(co.col, co.unit));
      return Number.isFinite(t) ? Number(fmtNum(t, 10)) : ci === first ? 'Total' : null;
    }));
  }
  const widths = head.map((_, ci) => Math.min(40, Math.max(8, ...rows.map((r) => String(r[ci] ?? '').length + 2))));
  return { name: data.title || data.name || 'Table', rows, widths };
}

/**
 * Sheet → table columns and rows (header row detection and units via the CSV import path). Numbers arrive as
 * canonical point-decimal strings. `prev` keeps formula / choice columns the way a CSV import does.
 */
export function sheetToTableData(sheet: XlsxSheet, decimal: '.' | ',', prev: TableData = { columns: [], rows: [] }): Partial<TableData> {
  const grid = sheet.rows.map((r) => r.map((v) => {
    if (v == null) return '';
    if (typeof v === 'number') return String(v);
    // Text that is a number in the user's locale ("1,5") is canonicalised so it reads as a number with '.'.
    return (decimal === ',' && parseNumber(v, ',')) || v;
  }));
  while (grid.length && grid[grid.length - 1].every((c) => c === '')) grid.pop();
  return importGrid(grid, prev, '.') ?? { columns: [], rows: [] };
}
