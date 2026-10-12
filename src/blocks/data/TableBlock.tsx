import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Table, Sigma, Upload, Download, ClipboardCopy } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { TableData, TableColumn, ID } from '../../types';
import { settings, toast } from '../../store';
import { confirmDialog } from '../../ui/Dialogs';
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
  const dec = decimalFor(delim, decimal);
  const grid = parseDelimited(text, delim);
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

/** CSV / TSV tool buttons for Table and Data log. */
export function DataTools({ data, update, editable, totals = true }: { data: TableData; update: BlockProps<TableData>['update']; editable: boolean; totals?: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const name = slug(data.title || data.name || 'table');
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
              const text = await f.text();
              const next = importCSV(text, data);
              if (!next) { toast('That file has no rows', { tone: 'warn' }); return; }
              const hasData = data.rows.some((r) => Object.values(r.cells).some((v) => v));
              if (hasData && !(await confirmDialog({ title: 'Replace table contents?', message: `“${f.name}” has ${next.rows!.length} rows and ${next.columns!.length} columns. The current rows will be replaced (history keeps the old version).`, confirm: 'Replace' }))) return;
              update(next);
              toast(`Imported ${next.rows!.length} rows from ${f.name}`);
            }}
          />
        </>
      )}
      <button className="btn icon sm" onClick={() => {
        const dec = settings().decimal ?? '.';
        download(name + '.csv', '﻿' + tableToCSV(data, dec), 'text/csv;charset=utf-8');
      }} title={`Export CSV${(settings().decimal ?? '.') === ',' ? ' (semicolon separated, decimal comma)' : ''}`} aria-label="Export CSV"><Download size={14} /></button>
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
