import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Table, Sigma, Upload, Download, ClipboardCopy, FileSpreadsheet, FileUp } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { TableData, TableColumn, ID } from '../../types';
import { settings, toast } from '../../store';
import { ask, confirmDialog } from '../../ui/Dialogs';
import { download, slug } from '../../util/misc';
import { uid } from '../../util/id';
import { Grid, type GridHandle } from './Grid';
import { tableToCSV, tableToTSV, parseHeader, inferType, normTime, normDate } from './model';
import { parseDelimited, detectDelimiter, decimalFor, parseNumber } from './csv';
import './data.css';

/** Calc-safe identifier for a table / card name. */
export const toIdent = (s: string) => s.trim().replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1');

/** Title + calc name line shared by Table and Data log. */
export function TableHead({ data, update, editable, kind, icon, children, tools }: {
  data: TableData;
  update: BlockProps<TableData>['update'];
  editable: boolean;
  kind: string;
  icon: ReactNode;
  children?: ReactNode;
  tools?: ReactNode;
}) {
  const [naming, setNaming] = useState(false);
  const [nm, setNm] = useState(data.name ?? '');
  useEffect(() => setNm(data.name ?? ''), [data.name]);
  const commitName = () => {
    const v = toIdent(nm);
    setNaming(false);
    if (v !== (data.name ?? '')) update({ name: v || undefined });
  };
  return (
    <div className="dt-head">
      <span className="dt-kind" aria-hidden>{icon}</span>
      <span className="dt-kind-label">{kind}</span>
      {editable ? (
        <input
          className="dt-title"
          value={data.title ?? ''}
          placeholder="Untitled"
          aria-label={`${kind} title`}
          onChange={(e) => update({ title: e.target.value })}
          size={Math.max(8, (data.title ?? '').length + 1)}
        />
      ) : data.title ? <span className="dt-title static">{data.title}</span> : null}
      {naming ? (
        <span className="dt-name-edit">
          <input
            autoFocus
            className="dt-name-input mono"
            value={nm}
            placeholder="name"
            aria-label="Name used in calculations"
            onChange={(e) => setNm(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => { if (e.key === 'Enter') commitName(); if (e.key === 'Escape') { setNm(data.name ?? ''); setNaming(false); } }}
          />
        </span>
      ) : data.name ? (
        <span className="dt-ref">
          <span className="dt-ref-text">— referenced in calculations as</span>
          <button className="dt-name" disabled={!editable} onClick={() => setNaming(true)} title="Name used in calculations, e.g. lookup(water, …)">{data.name}</button>
        </span>
      ) : editable ? (
        <button className="dt-addname" onClick={() => setNaming(true)} title="Give it a name so calculations can use it">+ name for calculations</button>
      ) : null}
      {children}
      <span className="spacer" />
      {tools && <span className="dt-tools">{tools}</span>}
    </div>
  );
}

/** Import CSV text into a table (replaces the contents). */
export function importCSV(text: string, prev: TableData): Partial<TableData> | null {
  const decimal = settings().decimal ?? '.';
  const delim = detectDelimiter(text, decimal);
  const grid = parseDelimited(text, delim);
  return importGrid(grid, prev, decimalFor(delim, decimal));
}

/**
 * Import a grid of cell text (CSV, TSV or a spreadsheet) into a table. `dec` is the decimal mark the numbers are
 * written with. Formula columns of `prev` are kept (their values are derived), choice columns stay choices.
 */
export function importGrid(grid: string[][], prev: TableData, dec: '.' | ','): Partial<TableData> | null {
  if (!grid.length) return null;
  const width = Math.max(...grid.map((r) => r.length));
  const first = grid[0];
  const looksNum = (v: string) => parseNumber(v, dec) != null;
  const hasHeader = grid.length > 1 && first.every((v) => v.trim() && !looksNum(v));
  const body = hasHeader ? grid.slice(1) : grid;
  const columns: TableColumn[] = [];
  for (let j = 0; j < width; j++) {
    const h = hasHeader ? parseHeader(first[j] ?? '') : { name: `Column ${j + 1}` };
    const old = prev.columns.find((c) => c.name === h.name) ?? (hasHeader ? undefined : prev.columns[j]);
    const inferred = inferType(body.map((r) => r[j] ?? ''), dec);
    // A column that was a formula stays a formula (its values are computed, the file's numbers are ignored).
    const type = old?.type === 'formula' ? 'formula' : old?.type === 'choice' && inferred === 'text' ? 'choice' : inferred;
    columns.push({ id: old?.id ?? uid(), name: h.name, type, unit: h.unit ?? (old?.type === type || old?.type === 'formula' ? old?.unit : undefined), width: old?.width, options: old?.options, formula: old?.formula, total: old?.total });
  }
  // Formula columns the file does not mention are kept (they are derived from the others).
  for (const c of prev.columns) if (c.type === 'formula' && !columns.some((x) => x.id === c.id || x.name === c.name)) columns.push({ ...c });
  const rows = body.map((r) => {
    const cells: Record<ID, string> = {};
    columns.forEach((c, j) => {
      if (c.type === 'formula') return;
      const v = (r[j] ?? '').trim();
      if (v) cells[c.id] = c.type === 'number' ? parseNumber(v, dec) ?? v : c.type === 'time' ? normTime(v) : c.type === 'date' ? normDate(v) : v;
    });
    return { id: uid(), cells };
  });
  return { columns, rows };
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** CSV / TSV / Excel tool buttons for Table and Data log. */
export function DataTools({ data, update, editable, totals = true }: { data: TableData; update: BlockProps<TableData>['update']; editable: boolean; totals?: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const xlsxFile = useRef<HTMLInputElement>(null);
  const name = slug(data.title || data.name || 'table');
  /** Confirm when there is something to lose, then replace the contents. */
  const apply = async (next: Partial<TableData> | null, fileName: string) => {
    if (!next || !next.rows?.length) { toast('That file has no rows', { tone: 'warn' }); return; }
    const hasData = data.rows.some((r) => Object.values(r.cells).some((v) => v));
    if (hasData && !(await confirmDialog({ title: 'Replace table contents?', message: `“${fileName}” has ${next.rows.length} rows and ${next.columns!.length} columns. The current rows will be replaced (history keeps the old version).`, confirm: 'Replace' }))) return;
    update(next);
    toast(`Imported ${next.rows.length} rows from ${fileName}`);
  };
  return (
    <>
      {totals && (
        <button className="btn icon sm" aria-pressed={!!data.totals} disabled={!editable} onClick={() => update({ totals: !data.totals })} title={data.totals ? 'Hide totals row' : 'Show totals row'} aria-label="Totals row">
          <Sigma size={14} />
        </button>
      )}
      {editable && (
        <>
          <button className="btn icon sm" onClick={() => file.current?.click()} title="Import CSV" aria-label="Import CSV"><Upload size={14} /></button>
          <input
            ref={file}
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              await apply(importCSV(await f.text(), data), f.name);
            }}
          />
          <button className="btn icon sm" onClick={() => xlsxFile.current?.click()} title="Import Excel (.xlsx)" aria-label="Import Excel"><FileUp size={14} /></button>
          <input
            ref={xlsxFile}
            type="file"
            accept={'.xlsx,' + XLSX_MIME}
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const { readXlsx, sheetToTableData } = await import('../../features/export/xlsx');
                const sheets = (await readXlsx(f)).filter((s) => s.rows.some((r) => r.some((v) => v != null && v !== '')));
                if (!sheets.length) { toast('That workbook has no rows', { tone: 'warn' }); return; }
                let sheet = sheets[0];
                if (sheets.length > 1) {
                  const pick = await ask({ title: 'Which sheet?', label: 'Sheet', confirm: 'Import', options: sheets.map((s, i) => ({ value: String(i), label: `${s.name} (${s.rows.length} rows)` })) });
                  if (pick == null) return;
                  sheet = sheets[Number(pick)] ?? sheets[0];
                }
                await apply(sheetToTableData(sheet, settings().decimal ?? '.', data), `${f.name} › ${sheet.name}`);
              } catch (err) {
                console.warn(err);
                toast('Could not read that workbook', { tone: 'err' });
              }
            }}
          />
        </>
      )}
      <button className="btn icon sm" onClick={() => {
        const dec = settings().decimal ?? '.';
        download(name + '.csv', '\ufeff' + tableToCSV(data, dec), 'text/csv;charset=utf-8');
      }} title={`Export CSV${(settings().decimal ?? '.') === ',' ? ' (semicolon separated, decimal comma)' : ''}`} aria-label="Export CSV"><Download size={14} /></button>
      <button className="btn icon sm" onClick={async () => {
        try {
          const { writeXlsx, tableToSheet } = await import('../../features/export/xlsx');
          download(name + '.xlsx', await writeXlsx([tableToSheet(data, settings().decimal ?? '.', 6)]), XLSX_MIME);
        } catch (err) {
          console.warn(err);
          toast('Could not build the workbook', { tone: 'err' });
        }
      }} title="Export Excel (.xlsx)" aria-label="Export Excel"><FileSpreadsheet size={14} /></button>
      <button className="btn icon sm" onClick={async () => {
        try {
          await navigator.clipboard.writeText(tableToTSV(data, settings().decimal ?? '.'));
          toast('Copied as TSV — paste into Excel or a spreadsheet');
        } catch { toast('Clipboard not available', { tone: 'warn' }); }
      }} title="Copy as TSV (for Excel)" aria-label="Copy as TSV"><ClipboardCopy size={14} /></button>
    </>
  );
}

export function TableBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<TableData>) {
  const d = block.data;
  const grid = useRef<GridHandle>(null);
  const isStatic = !!(ctx.print || ctx.embedded);
  useEffect(() => {
    if (focus == null) return;
    grid.current?.focus();
    clearFocus();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={'dt dt-table' + (isStatic ? ' static' : '')}>
      {(!isStatic || d.title || d.name) && (
        <TableHead data={d} update={update} editable={editable && !isStatic} kind="Table" icon={<Table size={14} />}
          tools={!isStatic && <DataTools data={d} update={update} editable={editable} />} />
      )}
      <Grid ref={grid} data={d} editable={editable} isStatic={isStatic} update={update} mode="table" sigFigs={page.sigFigs} />
    </div>
  );
}
