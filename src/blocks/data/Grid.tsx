// Shared spreadsheet grid for Table and Data log blocks.
// Keyboard: arrows move · Shift+arrows extend · Enter/F2 edit · type to replace · Tab/Shift+Tab across ·
// Enter moves down (Data log: across, then records a new reading) · Esc cancels · Del clears · Ctrl+C/X/V.
import {
  forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as RKE
} from 'react';
import {
  Plus, ArrowLeft, ArrowRight, ArrowUpNarrowWide, ArrowDownWideNarrow, Trash2, SquareFunction, ArrowUp, ArrowDown,
  Copy, Type, Hash, Calendar, Clock, List, AlertTriangle, BookMarked } from 'lucide-react';
import type { ColumnType, ID, TableColumn, TableData } from '../../types';
import { useSettings, toast } from '../../store';
import { pickSource } from '../../features/sources/SourcePicker';
import { SourceChip } from '../../features/sources/SourceChip';
import type { SourceRef } from '../../types';
import { Menu, Popover, type MenuEntry } from '../../ui/Popover';
import { uid } from '../../util/id';
import { math, normaliseUnits, parseQuantity, prettyUnit, fmtNum } from '../../calc/api';
import { parseDelimited, detectDelimiter, decimalFor, parseNumber, showNumber, showFloat, toDelimited, type Decimal } from './csv';
import {
  evalTable, ident, headerLabel, parseHeader, inferType, normTime, normDate, nowHMS, colWidth, isEditableCol, isNumericCol,
  columnTotal, defaultTotal, validUnit, timeSeconds, type TableEval, type TotalFn
} from './model';

type Pos = { r: number; c: number };
interface EditState { r: number; c: number; draft: string; start: string; mode: 'enter' | 'edit'; selectAll?: boolean; token: number }

export interface GridHandle {
  record: (forceNew?: boolean) => void;
  focus: () => void;
}

interface GridProps {
  data: TableData;
  editable: boolean;
  /** No interactive chrome (print, mirror, history). */
  isStatic?: boolean;
  update: (patch: Partial<TableData> | ((d: TableData) => Partial<TableData>)) => void;
  mode: 'table' | 'datalog';
  sigFigs?: number;
  /** Called after a reading is recorded (data log). */
  onRecord?: () => void;
}

export const TYPE_META: Record<ColumnType, { label: string; icon: any }> = {
  text: { label: 'Text', icon: Type },
  number: { label: 'Number', icon: Hash },
  date: { label: 'Date', icon: Calendar },
  time: { label: 'Time', icon: Clock },
  choice: { label: 'Choice', icon: List },
  formula: { label: 'Formula', icon: SquareFunction }
};

const TONES = ['accent', 'teal', 'amber', 'violet', 'green', 'red'];
let tokenSeq = 1;

const isEmptyRow = (row: { cells: Record<ID, string> }, skip?: ID) =>
  Object.entries(row.cells).every(([k, v]) => k === skip || !String(v ?? '').trim());

/** Convert typed / pasted text to the stored form for a column. */
function normaliseFor(col: TableColumn, text: string, decimal: Decimal): { value: string; unit?: string } {
  const t = text.trim();
  if (!t) return { value: '' };
  switch (col.type) {
    case 'number': {
      const n = parseNumber(t, decimal);
      if (n != null) return { value: n };
      // "12 mm" into a column in m → converted; into a unit-less column → adopts the unit
      const q = parseQuantity(t, decimal);
      if (q && q.unit) {
        if (col.unit) {
          try {
            const v = math.unit(q.value, q.unit).toNumber(normaliseUnits(col.unit));
            return { value: String(Number(v.toPrecision(12))) };
          } catch { return { value: t }; }
        }
        return { value: String(q.value), unit: q.unit }; // caller adopts the unit, or keeps the raw text
      }
      return { value: t };
    }
    case 'time': return { value: normTime(t) };
    case 'date': return { value: normDate(t) };
    default: return { value: text.replace(/\s+$/, '') };
  }
}

// memo: the grid re-renders only when its own block data (or the editing flags) change, not on every page edit.
export const Grid = memo(forwardRef<GridHandle, GridProps>(function Grid({ data, editable, isStatic, update, mode, sigFigs, onRecord }, ref) {
  const st = useSettings();
  const decimal: Decimal = st.decimal ?? '.';
  const sig = sigFigs ?? st.sigFigs ?? 4;
  const ev: TableEval = evalTable(data, decimal, Math.max(3, sig));
  const cols = data.columns;
  const rows = data.rows;
  const canEdit = editable && !isStatic;

  const [sel, setSel] = useState<Pos | null>(null);
  const [anchor, setAnchor] = useState<Pos | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [colMenu, setColMenu] = useState<{ id: ID; el: HTMLElement } | null>(null);
  const [rowMenu, setRowMenu] = useState<{ r: number; el: HTMLElement } | null>(null);
  const [totalMenu, setTotalMenu] = useState<{ c: number; el: HTMLElement } | null>(null);
  const [liveW, setLiveW] = useState<Record<ID, number>>({});
  const [flashRow, setFlashRow] = useState<ID | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const dRef = useRef(data);
  dRef.current = data;
  const editRef = useRef(edit);
  editRef.current = edit;
  /** Set edit state and its ref together, so a blur from the old editor can tell it is stale. */
  const setE = (v: EditState | null) => { editRef.current = v; setEdit(v); };
  const drag = useRef<Pos | null>(null);

  const stampCol = mode === 'datalog' && cols[0]?.type === 'time' ? cols[0] : null;
  const entryCols = cols.map((c, i) => ({ c, i })).filter(({ c, i }) => isEditableCol(c) && !(stampCol && i === 0)).map((x) => x.i);
  const firstEntry = entryCols[0] ?? 0;

  const focusWrap = () => wrap.current?.focus({ preventScroll: true });

  // ------------------------------------------------------------------ mutations

  const setCells = useCallback((changes: { r: number; c: number; v: string }[], opts: { addRows?: number } = {}) => {
    update((d) => {
      const rowsN = d.rows.slice();
      for (let i = 0; i < (opts.addRows ?? 0); i++) rowsN.push({ id: uid(), cells: {} });
      const touched = new Map<number, Record<ID, string>>();
      const columns = d.columns.slice();
      let colsChanged = false;
      for (const ch of changes) {
        const col = columns[ch.c];
        const row = rowsN[ch.r];
        if (!col || !row || col.type === 'formula') continue;
        const cells = touched.get(ch.r) ?? { ...row.cells };
        const { value, unit } = normaliseFor(col, ch.v, decimal);
        let value2 = value;
        if (unit && !col.unit) {
          // a unit typed into a unit-less number column: adopt it if no other cell holds a plain number, else keep the text as typed
          const others = rowsN.some((x, ri) => ri !== ch.r && parseNumber(x.cells[col.id] ?? '', '.') != null);
          if (!others && !columns[ch.c].unit) { columns[ch.c] = { ...columns[ch.c], unit }; colsChanged = true; }
          else if (columns[ch.c].unit !== unit) value2 = ch.v.trim();
        }
        if (col.type === 'choice' && value && !(col.options ?? []).includes(value)) {
          columns[ch.c] = { ...columns[ch.c], options: [...(columns[ch.c].options ?? []), value] };
          colsChanged = true;
        }
        if (value2) cells[col.id] = value2; else delete cells[col.id];
        touched.set(ch.r, cells);
      }
      touched.forEach((cells, r) => { rowsN[r] = { ...rowsN[r], cells }; });
      return colsChanged ? { rows: rowsN, columns } : { rows: rowsN };
    });
  }, [update, decimal]);

  const addRow = (at?: number, cells: Record<ID, string> = {}) => {
    const id = uid();
    update((d) => {
      const r = d.rows.slice();
      r.splice(at ?? r.length, 0, { id, cells });
      return { rows: r };
    });
    return id;
  };

  const record = useCallback((forceNew = false) => {
    if (!canEdit) return;
    const d = dRef.current;
    const sc = mode === 'datalog' && d.columns[0]?.type === 'time' ? d.columns[0] : null;
    const last = d.rows.at(-1);
    const stamp = sc ? { [sc.id]: nowHMS() } : {};
    let r = d.rows.length;
    const patchRun = (dd: any) => (dd.running ? {} : { running: true, startedAt: Date.now() });
    if (last && !forceNew && isEmptyRow(last, sc?.id)) {
      // Re-use an empty last row: just re-stamp it.
      r = d.rows.length - 1;
      update((dd: any) => ({ rows: dd.rows.map((x: any, i: number) => (i === dd.rows.length - 1 ? { ...x, cells: { ...x.cells, ...stamp } } : x)), ...patchRun(dd) }));
      setFlashRow(last.id);
    } else {
      const id = uid();
      update((dd: any) => ({ rows: [...dd.rows, { id, cells: stamp }], ...patchRun(dd) }));
      setFlashRow(id);
    }
    const c = d.columns.findIndex((col, i) => isEditableCol(col) && !(sc && i === 0));
    setSel({ r, c: Math.max(0, c) });
    setAnchor(null);
    if (c >= 0) setE({ r, c, draft: '', start: '', mode: 'enter', token: tokenSeq++ });
    onRecord?.();
  }, [canEdit, mode, update, onRecord]);

  useImperativeHandle(ref, () => ({
    record,
    focus: () => {
      if (!rows.length) { focusWrap(); return; }
      const c = firstEntry;
      setSel({ r: 0, c });
      if (canEdit && cols[c] && isEditableCol(cols[c])) startEdit({ r: 0, c }, 'enter', undefined, true);
      else focusWrap();
    }
  }));

  useEffect(() => {
    if (!flashRow) return;
    const t = setTimeout(() => setFlashRow(null), 900);
    return () => clearTimeout(t);
  }, [flashRow]);

  // ------------------------------------------------------------------ editing

  // Close an open editor whose cell changed underneath it (import, paste, another view).
  useEffect(() => {
    const e = editRef.current;
    if (!e) return;
    const col = cols[e.c];
    if (!col || !rows[e.r]) { setE(null); return; }
    if (rawToDraft(e.r, e.c) !== e.start) setE(null);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const rawToDraft = (r: number, c: number) => {
    const col = cols[c];
    const raw = rows[r]?.cells[col.id] ?? '';
    return col.type === 'number' && parseNumber(raw, '.') != null ? showNumber(raw, decimal) : raw;
  };

  function startEdit(p: Pos, m: 'enter' | 'edit', draft?: string, selectAll = false) {
    const col = cols[p.c];
    if (!canEdit || !col || !isEditableCol(col) || !rows[p.r]) { setE(null); focusWrap(); return; }
    setSel(p);
    setAnchor(null);
    const d0 = draft ?? rawToDraft(p.r, p.c);
    setE({ r: p.r, c: p.c, draft: d0, start: draft != null ? rawToDraft(p.r, p.c) : d0, mode: m, selectAll, token: tokenSeq++ });
  }

  const commit = (e: EditState) => {
    // Only what the user changed is written (the cell may have changed underneath, e.g. by an import).
    if (e.draft === e.start) return;
    setCells([{ r: e.r, c: e.c, v: e.draft }]);
  };

  /** Next editable cell in reading order (dir ±1), or null at the end. */
  const nextCell = (p: Pos, dir: 1 | -1): Pos | null => {
    const order = canEdit ? (mode === 'datalog' ? entryCols : cols.map((_, i) => i).filter((i) => isEditableCol(cols[i]))) : cols.map((_, i) => i);
    if (!order.length) return null;
    let idx = order.indexOf(p.c);
    let r = p.r;
    if (idx < 0) idx = dir > 0 ? -1 : order.length;
    idx += dir;
    if (idx >= order.length) { idx = 0; r++; }
    if (idx < 0) { idx = order.length - 1; r--; }
    if (r < 0 || r >= rows.length) return null;
    return { r, c: order[idx] };
  };

  function afterEditMove(e: EditState, how: 'down' | 'up' | 'next' | 'prev') {
    commit(e);
    const p = { r: e.r, c: e.c };
    if (how === 'up') { if (p.r > 0) startEdit({ r: p.r - 1, c: p.c }, 'enter', undefined, true); else { setE(null); focusWrap(); } return; }
    if (how === 'down' && mode === 'table') {
      if (p.r < rows.length - 1) { startEdit({ r: p.r + 1, c: p.c }, 'enter', undefined, true); return; }
      // last row: add a row unless this one is still empty
      const cur = { ...rows[p.r].cells, [cols[p.c].id]: e.draft };
      if (Object.values(cur).every((v) => !String(v ?? '').trim())) { setE(null); focusWrap(); return; }
      addRow();
      setSel({ r: p.r + 1, c: p.c });
      setE({ r: p.r + 1, c: p.c, draft: '', start: '', mode: 'enter', token: tokenSeq++ });
      return;
    }
    // next / prev / datalog-down: across the row
    const n = nextCell(p, how === 'prev' ? -1 : 1);
    if (n) { startEdit(n, 'enter', undefined, true); return; }
    if (how === 'prev') return;
    if (mode === 'datalog') {
      const cur = { ...rows[p.r].cells, [cols[p.c].id]: e.draft };
      if (Object.entries(cur).every(([k, v]) => k === stampCol?.id || !String(v ?? '').trim())) { setE(null); focusWrap(); return; }
      record(true);
      return;
    }
    addRow();
    const c = cols.findIndex(isEditableCol);
    setSel({ r: rows.length, c });
    setE({ r: rows.length, c, draft: '', start: '', mode: 'enter', token: tokenSeq++ });
  }

  const onEditorKey = (e: RKE<HTMLInputElement>, cur: EditState) => {
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); setE(null); focusWrap(); return; }
    if (k === 'Enter') { e.preventDefault(); afterEditMove(cur, e.shiftKey ? 'up' : 'down'); return; }
    if (k === 'Tab') { e.preventDefault(); afterEditMove(cur, e.shiftKey ? 'prev' : 'next'); return; }
    if (k === 'ArrowUp' || k === 'ArrowDown' || (cur.mode === 'enter' && (k === 'ArrowLeft' || k === 'ArrowRight'))) {
      if (e.altKey) return;
      e.preventDefault();
      commit(cur);
      setE(null);
      focusWrap();
      move(k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0, k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, false, { r: cur.r, c: cur.c });
    }
  };

  // ------------------------------------------------------------------ selection & navigation

  const range = useMemo(() => {
    if (!sel) return null;
    const a = anchor ?? sel;
    return { r0: Math.min(a.r, sel.r), r1: Math.max(a.r, sel.r), c0: Math.min(a.c, sel.c), c1: Math.max(a.c, sel.c) };
  }, [sel, anchor]);

  function move(dr: number, dc: number, extend: boolean, from = sel) {
    if (!rows.length || !cols.length) return;
    const base = from ?? { r: 0, c: 0 };
    const p = { r: Math.max(0, Math.min(rows.length - 1, base.r + dr)), c: Math.max(0, Math.min(cols.length - 1, base.c + dc)) };
    if (extend) { if (!anchor) setAnchor(base); } else setAnchor(null);
    setSel(p);
  }

  useEffect(() => {
    if (!sel || !wrap.current) return;
    const td = wrap.current.querySelector(`td[data-r="${sel.r}"][data-c="${sel.c}"]`) as HTMLElement | null;
    if (!td) return;
    // keep the cell visible inside the horizontal scroller (minus sticky columns)
    const w = wrap.current;
    const sticky = (w.querySelector('td.dg-rn') as HTMLElement)?.offsetWidth ?? 0;
    const stickyFirst = sel.c > 0 ? ((w.querySelector('tbody td[data-c="0"]') as HTMLElement)?.offsetWidth ?? 0) : 0;
    const left = td.offsetLeft - sticky - stickyFirst;
    if (left < w.scrollLeft) w.scrollLeft = left;
    else if (td.offsetLeft + td.offsetWidth > w.scrollLeft + w.clientWidth) w.scrollLeft = td.offsetLeft + td.offsetWidth - w.clientWidth;
    const r = td.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 40 || r.top < 60) td.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const onGridKey = (e: RKE<HTMLDivElement>) => {
    if (e.target !== wrap.current) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    if (!sel) {
      if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(k) && rows.length) { e.preventDefault(); setSel({ r: 0, c: 0 }); }
      return;
    }
    if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      const far = mod ? 1e6 : 1;
      move(k === 'ArrowUp' ? -far : k === 'ArrowDown' ? far : 0, k === 'ArrowLeft' ? -far : k === 'ArrowRight' ? far : 0, e.shiftKey);
      return;
    }
    if (k === 'Home') { e.preventDefault(); move(mod ? -1e6 : 0, -1e6, e.shiftKey); return; }
    if (k === 'End') { e.preventDefault(); move(mod ? 1e6 : 0, 1e6, e.shiftKey); return; }
    if (k === 'Tab') {
      const n = nextCell(sel, e.shiftKey ? -1 : 1);
      if (n) { e.preventDefault(); setAnchor(null); setSel(n); }
      return;
    }
    if (k === 'Escape') { if (anchor) setAnchor(null); else setSel(null); return; }
    if (mod && (k.toLowerCase() === 'c' || k.toLowerCase() === 'x') && range && !e.shiftKey) {
      // Copy the selected cells as TSV (Excel-friendly); the copy event below covers menus / other paths.
      e.preventDefault();
      const text = rangeTSV();
      navigator.clipboard?.writeText(text).catch(() => {});
      const n = (range.r1 - range.r0 + 1) * (range.c1 - range.c0 + 1);
      if (n > 1) toast(`${k.toLowerCase() === 'x' ? 'Cut' : 'Copied'} ${range.r1 - range.r0 + 1} × ${range.c1 - range.c0 + 1} cells`);
      if (k.toLowerCase() === 'x' && canEdit) clearRange();
      return;
    }
    if (mod && k.toLowerCase() === 'a') { e.preventDefault(); setAnchor({ r: 0, c: 0 }); setSel({ r: rows.length - 1, c: cols.length - 1 }); return; }
    if (!canEdit) return;
    if (k === 'Enter' || k === 'F2') {
      e.preventDefault();
      if (isEditableCol(cols[sel.c])) startEdit(sel, 'edit');
      else if (cols[sel.c]?.type === 'formula') setColMenu({ id: cols[sel.c].id, el: wrap.current!.querySelector(`th[data-c="${sel.c}"]`) as HTMLElement });
      return;
    }
    if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      clearRange();
      return;
    }
    if (k.length === 1 && !mod && !e.altKey) {
      if (!isEditableCol(cols[sel.c])) return;
      e.preventDefault();
      startEdit(sel, 'enter', k);
    }
  };

  const clearRange = () => {
    if (!range) return;
    const ch: { r: number; c: number; v: string }[] = [];
    for (let r = range.r0; r <= range.r1; r++) for (let c = range.c0; c <= range.c1; c++) ch.push({ r, c, v: '' });
    setCells(ch);
  };

  // ------------------------------------------------------------------ clipboard

  const rangeTSV = () => {
    if (!range) return '';
    const out: string[][] = [];
    for (let r = range.r0; r <= range.r1; r++) {
      const line: string[] = [];
      for (let c = range.c0; c <= range.c1; c++) line.push(ev.rows[r]?.[c]?.text ?? '');
      out.push(line);
    }
    return toDelimited(out, '\t');
  };

  const onCopy = (e: React.ClipboardEvent) => {
    if (document.activeElement !== wrap.current || !range) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', rangeTSV());
    const n = (range.r1 - range.r0 + 1) * (range.c1 - range.c0 + 1);
    if (n > 1) toast(`Copied ${range.r1 - range.r0 + 1} × ${range.c1 - range.c0 + 1} cells`);
  };
  const onCut = (e: React.ClipboardEvent) => {
    if (document.activeElement !== wrap.current || !range || !canEdit) return;
    onCopy(e);
    clearRange();
  };

  /** Paste delimited text with its top-left at p. Expands rows/columns as needed; header detection on empty tables. */
  const pasteAt = (p: Pos, text: string) => {
    const delim = detectDelimiter(text, decimal);
    const dec = decimalFor(delim, decimal);
    const grid = parseDelimited(text, delim);
    if (!grid.length) return;
    const width = Math.max(...grid.map((r) => r.length));
    const d = dRef.current;
    const empty = d.rows.every((r) => isEmptyRow(r));
    const isNumLike = (v: string) => parseNumber(v, dec) != null || Number.isFinite(timeSeconds(v));

    if (empty && (grid.length > 1 || width > 1)) {
      const first = grid[0];
      const body = grid.slice(1);
      const distinct = new Set(first.map((v) => v.trim())).size === first.length;
      const hasHeader = grid.length > 1 && distinct && first.every((v) => v.trim() && !isNumLike(v) && v.length <= 60) &&
        (body.some((r) => r.some(isNumLike)) || body.length > 0);
      const data = hasHeader ? body : grid;
      const columns: TableColumn[] = [];
      for (let j = 0; j < width; j++) {
        const old = d.columns[j];
        const vals = data.map((r) => r[j] ?? '');
        const type = inferType(vals, dec);
        const h = hasHeader ? parseHeader(first[j] ?? '') : null;
        const byName = h ? d.columns.find((c) => c.name === h.name) : undefined;
        const src = byName ?? old;
        const keepType = src && (src.type === 'formula' || (!hasHeader && (src.type === 'text' || src.type === type || (src.type === 'choice' && type === 'text'))) || (byName && byName.type === type));
        columns.push({
          id: src?.id ?? uid(),
          name: h?.name || src?.name || `Column ${j + 1}`,
          type: keepType ? src!.type : type,
          unit: h?.unit ?? (src && keepType ? src.unit : undefined),
          width: src?.width,
          options: src?.options,
          formula: src?.type === 'formula' ? src.formula : undefined,
          total: src?.total
        });
      }
      // Formula columns the paste does not cover stay (they are derived from the others).
      for (const c of d.columns) if (c.type === 'formula' && !columns.some((x) => x.id === c.id)) columns.push({ ...c });
      const newRows = data.map((r) => {
        const cells: Record<ID, string> = {};
        columns.forEach((col, j) => {
          if (col.type === 'formula') return;
          const v = (r[j] ?? '').trim();
          if (!v) return;
          cells[col.id] = col.type === 'number' ? (parseNumber(v, dec) ?? v) : col.type === 'time' ? normTime(v) : col.type === 'date' ? normDate(v) : v;
        });
        return { id: uid(), cells };
      });
      columns.forEach((col) => {
        if (col.type === 'choice') col.options = [...new Set([...(col.options ?? []), ...newRows.map((r) => r.cells[col.id]).filter(Boolean)])];
      });
      update({ columns, rows: newRows });
      setSel({ r: 0, c: 0 });
      setAnchor(null);
      setE(null);
      toast(`Pasted ${newRows.length} row${newRows.length === 1 ? '' : 's'} × ${columns.length} column${columns.length === 1 ? '' : 's'}${hasHeader ? ' (first row used as headers)' : ''}`);
      focusWrap();
      return;
    }

    // Paste into place, growing the table.
    update((dd) => {
      const columns = dd.columns.slice();
      for (let j = columns.length; j < p.c + width; j++) {
        const vals = grid.map((r) => r[j - p.c] ?? '');
        columns.push({ id: uid(), name: `Column ${j + 1}`, type: inferType(vals, dec) });
      }
      const rowsN = dd.rows.slice();
      while (rowsN.length < p.r + grid.length) rowsN.push({ id: uid(), cells: {} });
      grid.forEach((line, i) => {
        const r = p.r + i;
        const cells = { ...rowsN[r].cells };
        line.forEach((v, j) => {
          const col = columns[p.c + j];
          if (!col || col.type === 'formula') return;
          const t = v.trim();
          let val: string;
          if (col.type === 'number') val = t ? (parseNumber(t, dec) ?? normaliseFor(col, t, dec).value) : '';
          else val = normaliseFor(col, v, dec).value;
          if (col.type === 'choice' && val && !(col.options ?? []).includes(val)) {
            const ci = p.c + j;
            columns[ci] = { ...columns[ci], options: [...(columns[ci].options ?? []), val] };
          }
          if (val) cells[col.id] = val; else delete cells[col.id];
        });
        rowsN[r] = { ...rowsN[r], cells };
      });
      return { columns, rows: rowsN };
    });
    setSel({ r: p.r + grid.length - 1, c: p.c + width - 1 });
    setAnchor(grid.length * width > 1 ? p : null);
    setE(null);
    if (grid.length * width > 1) toast(`Pasted ${grid.length} × ${width} cells`);
    focusWrap();
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (!canEdit) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const inEditor = document.activeElement !== wrap.current;
    const multi = /[\t\n]/.test(text.replace(/\r?\n$/, '')) || (detectDelimiter(text, decimal) !== '\t' && parseDelimited(text, detectDelimiter(text, decimal))[0]?.length > 1);
    if (inEditor && !multi) return; // plain paste into the cell editor
    e.preventDefault();
    const at = inEditor && edit ? { r: edit.r, c: edit.c } : range ? { r: range.r0, c: range.c0 } : { r: 0, c: 0 };
    pasteAt(at, text);
  };

  // ------------------------------------------------------------------ columns & rows

  const patchCol = (id: ID, patch: Partial<TableColumn>) =>
    update((d) => {
      const old = d.columns.find((c) => c.id === id);
      let columns = d.columns.map((c) => (c.id === id ? { ...c, ...patch } : c));
      // Renaming a column keeps formulas that reference it working.
      if (old && patch.name != null && ident(patch.name) !== ident(old.name)) {
        const from = ident(old.name), to = ident(patch.name);
        const re = new RegExp(`(?<![\\w.])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'g');
        columns = columns.map((c) => (c.type === 'formula' && c.formula ? { ...c, formula: c.formula.replace(re, to) } : c));
      }
      return { columns };
    });

  const addColumn = (at?: number) => {
    const id = uid();
    update((d) => {
      const c = d.columns.slice();
      const used = new Set(d.columns.map((x) => x.name));
      let n = d.columns.length + 1;
      while (used.has(`Column ${n}`)) n++;
      c.splice(at ?? c.length, 0, { id, name: `Column ${n}`, type: 'number' });
      return { columns: c };
    });
    setTimeout(() => {
      const th = wrap.current?.querySelector(`th[data-col="${id}"]`) as HTMLElement | null;
      if (th) setColMenu({ id, el: th });
    }, 30);
  };

  const sortBy = (ci: number, dir: 1 | -1) => {
    const t = evalTable(dRef.current, '.', 6);
    const idx = dRef.current.rows.map((_, i) => i);
    const col = cols[ci];
    const numeric = isNumericCol(col) || col.type === 'time' || col.type === 'date';
    idx.sort((a, b) => {
      const A = t.rows[a][ci], B = t.rows[b][ci];
      if (numeric) {
        const x = A.num, y = B.num;
        if (!Number.isFinite(x) && !Number.isFinite(y)) return 0;
        if (!Number.isFinite(x)) return 1;
        if (!Number.isFinite(y)) return -1;
        return (x - y) * dir;
      }
      if (!A.raw && !B.raw) return 0;
      if (!A.raw) return 1;
      if (!B.raw) return -1;
      return A.raw.localeCompare(B.raw, undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
    update((d) => ({ rows: idx.map((i) => d.rows[i]) }));
  };

  const startResize = (e: React.PointerEvent, col: TableColumn) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX, w0 = liveW[col.id] ?? colWidth(col);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let w = w0;
    const mv = (ev: PointerEvent) => { w = Math.max(56, Math.min(640, Math.round(w0 + ev.clientX - x0))); setLiveW((s) => ({ ...s, [col.id]: w })); };
    const up = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (w !== w0) patchCol(col.id, { width: w });
      setTimeout(() => setLiveW((s) => { const n = { ...s }; delete n[col.id]; return n; }), 0);
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  // ------------------------------------------------------------------ render

  const widths = cols.map((c) => liveW[c.id] ?? colWidth(c));
  const rnW = 40;
  const tableMin = rnW + widths.reduce((a, b) => a + b, 0) + (canEdit ? 44 : 0);
  const totals = !!data.totals;

  const cellClass = (r: number, c: number) => {
    let cls = 'dg-cell t-' + cols[c].type;
    if (range && r >= range.r0 && r <= range.r1 && c >= range.c0 && c <= range.c1) cls += range.r0 !== range.r1 || range.c0 !== range.c1 ? ' in-range' : '';
    if (sel && sel.r === r && sel.c === c) cls += ' sel';
    if (c === 0) cls += ' first';
    return cls;
  };

  return (
    <div className={'dg-outer' + (canEdit ? ' can-edit' : '')}>
      <div
        ref={wrap}
        className={'dg-wrap' + (sel ? ' has-sel' : '')}
        tabIndex={0}
        role="grid"
        aria-rowcount={rows.length + 1}
        aria-colcount={cols.length}
        aria-label={(data.title || data.name || (mode === 'datalog' ? 'Data log' : 'Table')) + ' — arrow keys move, Enter edits'}
        onKeyDown={onGridKey}
        onCopy={onCopy}
        onCut={onCut}
        onPaste={onPaste}
        onScroll={(e) => e.currentTarget.classList.toggle('scrolled', e.currentTarget.scrollLeft > 2)}
        onBlur={(e) => {
          if (!wrap.current?.contains(e.relatedTarget as Node) && !edit && !colMenu && !rowMenu) setAnchor(null);
        }}
      >
        <table className="dg" style={{ minWidth: tableMin }}>
          <colgroup>
            <col style={{ width: rnW }} />
            {widths.map((w, i) => <col key={cols[i].id} style={{ width: w }} />)}
            {canEdit && <col />}
          </colgroup>
          <thead>
            <tr>
              <th className="dg-rn dg-corner" aria-hidden />
              {ev.cols.map((co, c) => {
                const col = co.col;
                const Icon = TYPE_META[col.type]?.icon ?? Type;
                return (
                  <th
                    key={col.id}
                    data-col={col.id}
                    data-c={c}
                    className={'dg-th t-' + col.type + (c === 0 ? ' first' : '') + (colMenu?.id === col.id ? ' open' : '')}
                    title={col.type === 'formula' ? `${col.name} = ${col.formula ?? ''}` : undefined}
                  >
                    <button
                      className="dg-th-btn"
                      disabled={!canEdit}
                      onClick={(e) => setColMenu({ id: col.id, el: e.currentTarget.parentElement as HTMLElement })}
                      aria-label={`Column ${col.name}${canEdit ? ' — open column menu' : ''}`}
                    >
                      <Icon size={12} className="dg-th-icon" aria-hidden />
                      <span className="dg-th-name">{col.name}</span>
                      {co.unit && <span className="dg-th-unit">[{prettyUnit(normaliseUnits(co.unit))}]</span>}
                      {co.error && col.type === 'formula' && <AlertTriangle size={12} className="dg-th-err" aria-label={co.error} />}
                    </button>
                    {canEdit && <div className="dg-resize" onPointerDown={(e) => startResize(e, col)} aria-hidden />}
                  </th>
                );
              })}
              {canEdit && (
                <th className="dg-addcol-th">
                  <button className="dg-addcol" onClick={() => addColumn()} title="Add column" aria-label="Add column"><Plus size={14} /></button>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={row.id} className={(flashRow === row.id ? 'flash ' : '') + (sel?.r === r ? 'sel-row' : '')}>
                <td className="dg-rn">
                  <button
                    className="dg-rn-btn"
                    disabled={!canEdit}
                    onClick={(e) => setRowMenu({ r, el: e.currentTarget })}
                    aria-label={`Row ${r + 1}${canEdit ? ' — row menu' : ''}`}
                  >
                    <span className="tnum">{r + 1}</span>
                  </button>
                </td>
                {cols.map((col, c) => {
                  const out = ev.rows[r][c];
                  const editing = edit && edit.r === r && edit.c === c;
                  return (
                    <td
                      key={col.id}
                      data-r={r}
                      data-c={c}
                      role="gridcell"
                      aria-selected={sel?.r === r && sel?.c === c}
                      className={cellClass(r, c) + (out.invalid ? ' invalid' : '') + (out.error ? ' err' : '') + (editing ? ' editing' : '')}
                      onPointerDown={(e) => {
                        if (editing || e.button !== 0) return;
                        if (e.pointerType === 'mouse') {
                          if (e.shiftKey && sel) { e.preventDefault(); if (!anchor) setAnchor(sel); setSel({ r, c }); return; }
                          drag.current = { r, c };
                          setAnchor(null);
                          setSel({ r, c });
                        }
                      }}
                      onPointerEnter={(e) => {
                        if (!drag.current || e.buttons !== 1) return;
                        if (drag.current.r !== r || drag.current.c !== c) {
                          if (edit) { commit(edit); setE(null); }
                          setAnchor(drag.current);
                          setSel({ r, c });
                          window.getSelection()?.removeAllRanges();
                        }
                      }}
                      onClick={(e) => {
                        const dragged = anchor && (anchor.r !== r || anchor.c !== c);
                        const d0 = drag.current;
                        drag.current = null;
                        if (editing || e.shiftKey) return;
                        if (dragged && d0 && (d0.r !== r || d0.c !== c)) { focusWrap(); return; }
                        if (edit) commit(edit);
                        if (canEdit && isEditableCol(col)) startEdit({ r, c }, 'edit');
                        else { setE(null); setAnchor(null); setSel({ r, c }); focusWrap(); }
                      }}
                      title={out.error ?? (out.invalid ? `Not a valid ${col.type}` : undefined)}
                    >
                      {!editing && data.cellSources?.[rows[r].id]?.[col.id]?.length ? (
                        <span className="dg-src" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                          {data.cellSources[rows[r].id][col.id].map((ref: SourceRef, k: number) => <SourceChip key={k} sourceId={ref.sourceId} locator={ref.locator} />)}
                        </span>
                      ) : null}
                      {editing ? (
                        <CellEditor
                          key={edit.token}
                          state={edit}
                          col={col}
                          onChange={(draft) => setEdit((s) => (s && s.token === edit.token ? { ...s, draft } : s))}
                          onKey={onEditorKey}
                          onBlurCommit={(cur) => {
                            if (editRef.current?.token !== cur.token) return;
                            commit(cur);
                            setE(null);
                          }}
                          onPaste={onPaste}
                          field={st.fieldMode}
                        />
                      ) : (
                        <CellView col={col} out={out} />
                      )}
                    </td>
                  );
                })}
                {canEdit && <td className="dg-pad" aria-hidden />}
              </tr>
            ))}
            {!rows.length && (
              <tr className="dg-empty-row">
                <td className="dg-rn" />
                <td colSpan={cols.length + (canEdit ? 1 : 0)} className="dg-empty">
                  {mode === 'datalog' ? 'No readings yet — press Record reading to stamp the time and start a row.' : 'Empty table — paste cells from Excel or CSV, or add a row.'}
                </td>
              </tr>
            )}
          </tbody>
          {totals && rows.length > 0 && (
            <tfoot>
              <tr>
                <td className="dg-rn dg-total-label">Σ</td>
                {ev.cols.map((co, c) => {
                  const fn: TotalFn = co.col.total ?? defaultTotal(co.col, co.unit);
                  const numeric = isNumericCol(co.col);
                  const t = numeric ? columnTotal(ev, c, fn) : NaN;
                  return (
                    <td key={co.col.id} className={'dg-total' + (c === 0 ? ' first' : '') + (numeric ? ' num' : '')}>
                      {numeric ? (
                        <button className="dg-total-btn" disabled={!canEdit} onClick={(e) => setTotalMenu({ c, el: e.currentTarget })} title="Change total function">
                          <span className="dg-total-fn">{fn === 'none' ? '—' : fn}</span>
                          {Number.isFinite(t) && <span className="tnum">{showFloat(fmtNum(t, Math.max(4, sig)), decimal)}</span>}
                          {Number.isFinite(t) && co.unit && <span className="dg-total-unit">{prettyUnit(normaliseUnits(co.unit))}</span>}
                        </button>
                      ) : c === 0 ? <span className="dg-total-word">Total</span> : null}
                    </td>
                  );
                })}
                {canEdit && <td className="dg-pad" />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {canEdit && mode === 'table' && (
        <button className="dg-addrow" onClick={() => {
          addRow();
          const c = Math.max(0, cols.findIndex(isEditableCol));
          setSel({ r: rows.length, c });
          setAnchor(null);
          setE({ r: rows.length, c, draft: '', start: '', mode: 'enter', token: tokenSeq++ });
        }}>
          <Plus size={13} /> Row
        </button>
      )}

      {colMenu && (() => {
        const ci = cols.findIndex((c) => c.id === colMenu.id);
        if (ci < 0) return null;
        return (
          <ColumnMenu
            anchor={colMenu.el}
            col={cols[ci]}
            index={ci}
            count={cols.length}
            ev={ev}
            onClose={() => { setColMenu(null); }}
            patch={(p) => patchCol(cols[ci].id, p)}
            move={(dir) => update((d) => {
              const c = d.columns.slice();
              const j = ci + dir;
              if (j < 0 || j >= c.length) return {};
              [c[ci], c[j]] = [c[j], c[ci]];
              return { columns: c };
            })}
            sort={(dir) => sortBy(ci, dir)}
            remove={() => {
              if (cols.length <= 1) { toast('A table needs at least one column', { tone: 'warn' }); return; }
              const id = cols[ci].id;
              update((d) => ({ columns: d.columns.filter((c) => c.id !== id), rows: d.rows.map((r) => { const cells = { ...r.cells }; delete cells[id]; return { ...r, cells }; }) }));
              setColMenu(null);
              setSel(null);
            }}
          />
        );
      })()}

      {rowMenu && (
        <Menu
          anchor={rowMenu.el}
          onClose={() => setRowMenu(null)}
          width={210}
          items={[
            { heading: `Row ${rowMenu.r + 1}` },
            { label: 'Insert row above', icon: ArrowUp, onSelect: () => addRow(rowMenu.r) },
            { label: 'Insert row below', icon: ArrowDown, onSelect: () => addRow(rowMenu.r + 1) },
            { label: 'Duplicate row', icon: Copy, onSelect: () => addRow(rowMenu.r + 1, { ...rows[rowMenu.r].cells }) },
            '-',
            // "Says who?" for one value (spec §6.2: a source chip follows any table cell).
            ...((): MenuEntry[] => {
              const cell = sel && sel.r === rowMenu.r ? sel : null;
              const colId = cell ? cols[cell.c]?.id : undefined;
              const rowId = rows[rowMenu.r]?.id;
              const has = !!(colId && rowId && data.cellSources?.[rowId]?.[colId]?.length);
              return [
                {
                  label: cell ? `Source for “${cols[cell.c]?.name}” in this row…` : 'Source for a cell… (select a cell first)', icon: BookMarked, disabled: !cell,
                  onSelect: async () => {
                    if (!cell || !colId || !rowId) return;
                    const r = await pickSource(rowMenu.el);
                    if (r) update((d) => ({ cellSources: { ...(d.cellSources ?? {}), [rowId]: { ...(d.cellSources?.[rowId] ?? {}), [colId]: [r] } } }));
                  }
                },
                ...(has ? [{
                  label: 'Remove cell source', icon: Trash2,
                  onSelect: () => update((d) => { const cs = { ...(d.cellSources ?? {}) }; const row = { ...(cs[rowId!] ?? {}) }; delete row[colId!]; if (Object.keys(row).length) cs[rowId!] = row; else delete cs[rowId!]; return { cellSources: cs }; })
                } as MenuEntry] : []),
                '-' as MenuEntry
              ];
            })(),
            {
              label: 'Delete row', icon: Trash2, danger: true, onSelect: () => {
                const id = rows[rowMenu.r].id;
                const removed = rows[rowMenu.r];
                const at = rowMenu.r;
                update((d) => ({ rows: d.rows.filter((r) => r.id !== id) }));
                setSel(null);
                toast('Row deleted', { action: { label: 'Undo', run: () => update((d) => { const r = d.rows.slice(); r.splice(at, 0, removed); return { rows: r }; }) } });
              }
            }
          ] as MenuEntry[]}
        />
      )}

      {totalMenu && (
        <Menu
          anchor={totalMenu.el}
          onClose={() => setTotalMenu(null)}
          width={170}
          items={[
            { heading: 'Total' },
            ...(['sum', 'avg', 'min', 'max', 'none'] as TotalFn[]).map((fn) => ({
              label: { sum: 'Sum', avg: 'Average', min: 'Minimum', max: 'Maximum', none: 'None' }[fn],
              onSelect: () => patchCol(cols[totalMenu.c].id, { total: fn })
            }))
          ]}
        />
      )}
    </div>
  );
}));

// ------------------------------------------------------------------ cells

function CellView({ col, out }: { col: TableColumn; out: { raw: string; text: string; error?: string; invalid?: boolean } }) {
  if (out.error) return <span className="dg-err"><AlertTriangle size={11} aria-hidden /> {out.error.length > 26 ? 'Error' : out.error}</span>;
  if (col.type === 'choice' && out.raw) {
    const i = (col.options ?? []).indexOf(out.raw);
    return <span className={'dg-pill' + (i < 0 ? ' hollow' : ' tone-' + TONES[i % TONES.length])}>{out.raw}</span>;
  }
  return <span className="dg-v">{out.text}</span>;
}

function CellEditor({ state, col, onChange, onKey, onBlurCommit, onPaste, field }: {
  state: EditState;
  col: TableColumn;
  onChange: (v: string) => void;
  onKey: (e: RKE<HTMLInputElement>, s: EditState) => void;
  onBlurCommit: (s: EditState) => void;
  onPaste: (e: React.ClipboardEvent) => void;
  field: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const sRef = useRef(state);
  sRef.current = state;
  const [hi, setHi] = useState(0);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setAnchorEl(el.parentElement);
    el.focus({ preventScroll: true });
    if (state.selectAll) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const options = col.type === 'choice' ? (col.options ?? []) : [];
  const q = state.draft.trim().toLowerCase();
  const matches = options.filter((o) => !q || o.toLowerCase().includes(q) || state.selectAll);
  const placeholder = col.type === 'time' ? 'hh:mm:ss · now' : col.type === 'date' ? 'yyyy-mm-dd · today' : col.type === 'number' && col.unit ? prettyUnit(normaliseUnits(col.unit)) : '';

  return (
    <>
      <input
        ref={ref}
        className={'dg-input t-' + col.type}
        value={state.draft}
        placeholder={placeholder}
        spellCheck={col.type === 'text'}
        autoComplete="off"
        enterKeyHint="next"
        inputMode={col.type === 'number' && field ? 'decimal' : undefined}
        aria-label={`Edit ${col.name}`}
        onChange={(e) => { onChange(e.target.value); setHi(0); }}
        onKeyDown={(e) => {
          if (options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && matches.length) {
            e.preventDefault();
            setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
            return;
          }
          if (options.length && (e.key === 'Enter' || e.key === 'Tab') && matches[hi] && q && !options.some((o) => o.toLowerCase() === q)) {
            onKey(e, { ...sRef.current, draft: matches[hi] });
            return;
          }
          onKey(e, sRef.current);
        }}
        onBlur={() => onBlurCommit(sRef.current)}
        onPaste={onPaste}
      />
      {options.length > 0 && anchorEl && (
        <Popover anchor={anchorEl} onClose={() => {}} closeOnEsc={false} width={Math.max(160, anchorEl.offsetWidth)} className="dg-options-pop">
        <div className="dg-options" role="listbox" onPointerDown={(e) => e.preventDefault()}>
          {matches.map((o, i) => (
            <button
              key={o}
              role="option"
              aria-selected={i === hi}
              className={'dg-opt' + (i === hi ? ' hi' : '')}
              onClick={() => onKey({ key: 'Enter', preventDefault() {}, stopPropagation() {}, shiftKey: false } as any, { ...sRef.current, draft: o })}
            >
              <span className={'dg-pill tone-' + TONES[options.indexOf(o) % TONES.length]}>{o}</span>
            </button>
          ))}
          {q && !options.some((o) => o.toLowerCase() === q) && <div className="dg-opt-new xs muted">Enter adds “{state.draft.trim()}”</div>}
        </div>
        </Popover>
      )}
    </>
  );
}

// ------------------------------------------------------------------ column menu

function ColumnMenu({ anchor, col, index, count, ev, onClose, patch, move, sort, remove }: {
  anchor: HTMLElement; col: TableColumn; index: number; count: number; ev: TableEval;
  onClose: () => void; patch: (p: Partial<TableColumn>) => void; move: (dir: -1 | 1) => void; sort: (dir: 1 | -1) => void; remove: () => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(col.name);
  useEffect(() => { setTimeout(() => { nameRef.current?.focus(); nameRef.current?.select(); }, 20); }, []);
  const co = ev.cols[index];
  const firstErr = col.type === 'formula' ? co?.error ?? ev.rows.find((r) => r[index]?.error)?.[index]?.error : undefined;
  const unitOk = validUnit(col.unit ?? '');
  const others = ev.cols.filter((_, i) => i !== index);

  const setType = (t: ColumnType) => {
    const p: Partial<TableColumn> = { type: t };
    if (t === 'choice' && !(col.options ?? []).length) {
      p.options = [...new Set(ev.rows.map((r) => r[index].raw).filter(Boolean))].slice(0, 30);
    }
    if (t === 'formula' && !col.formula) {
      const nums = others.filter((o) => isNumericCol(o.col));
      p.formula = nums.length >= 2 ? `${nums[1].ident} - ${nums[0].ident}` : nums[0] ? `${nums[0].ident} * 2` : '';
    }
    patch(p);
  };

  const commitName = () => { const n = name.trim(); if (n && n !== col.name) patch({ name: n }); };

  return (
    <Popover anchor={anchor} onClose={() => { commitName(); onClose(); }} width={300} className="dg-colmenu">
      <div className="dg-cm">
        <div className="dg-cm-row">
          <input
            ref={nameRef}
            className="input dg-cm-name"
            value={name}
            aria-label="Column name"
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => { if (e.key === 'Enter') { commitName(); onClose(); } }}
          />
        </div>
        <div className="xs muted dg-cm-ident">In formulas: <code className="icode">{ident(name || col.name)}</code></div>
        <div className="dg-cm-types" role="radiogroup" aria-label="Column type">
          {(Object.keys(TYPE_META) as ColumnType[]).map((t) => {
            const I = TYPE_META[t].icon;
            return (
              <button key={t} role="radio" aria-checked={col.type === t} className={'dg-cm-type' + (col.type === t ? ' on' : '')} onClick={() => setType(t)}>
                <I size={13} /> {TYPE_META[t].label}
              </button>
            );
          })}
        </div>
        {col.type === 'formula' && (
          <div className="field">
            <label>Formula (per row)</label>
            <input
              className={'input mono' + (firstErr ? ' bad' : '')}
              value={col.formula ?? ''}
              placeholder="e.g. T_out - T_in"
              spellCheck={false}
              onChange={(e) => patch({ formula: e.target.value })}
            />
            {firstErr ? <div className="dg-cm-err xs"><AlertTriangle size={11} /> {firstErr}</div> : null}
            <div className="dg-cm-idents">
              {others.map((o) => (
                <button key={o.col.id} className="chip hollow mono" onClick={() => patch({ formula: ((col.formula ?? '').trim() + ' ' + o.ident).trim() })}>{o.ident}</button>
              ))}
            </div>
          </div>
        )}
        {(col.type === 'number' || col.type === 'formula') && (
          <div className="field">
            <label>Unit{col.type === 'formula' ? ' (convert results to)' : ''}</label>
            <input
              className={'input mono' + (unitOk ? '' : ' bad')}
              value={col.unit ?? ''}
              placeholder={col.type === 'formula' && co?.unit ? prettyUnit(co.unit) + ' (from data)' : 'e.g. L/s, °C, kN'}
              spellCheck={false}
              onChange={(e) => patch({ unit: e.target.value })}
            />
            {!unitOk && <div className="dg-cm-err xs"><AlertTriangle size={11} /> Unknown unit</div>}
          </div>
        )}
        {col.type === 'choice' && (
          <div className="field">
            <label>Options (one per line)</label>
            <textarea
              className="textarea"
              rows={Math.min(6, Math.max(2, (col.options ?? []).length + 1))}
              defaultValue={(col.options ?? []).join('\n')}
              onBlur={(e) => patch({ options: [...new Set(e.target.value.split(/\n|;/).map((s) => s.trim()).filter(Boolean))] })}
            />
          </div>
        )}
        <div className="dg-cm-row2">
          <label className="xs muted">Width</label>
          <input
            className="input dg-cm-w tnum"
            type="number"
            min={56}
            max={640}
            value={col.width ?? colWidth(col)}
            onChange={(e) => patch({ width: Math.max(56, Math.min(640, +e.target.value || 0)) })}
          />
          <span className="xs muted">px</span>
        </div>
        <div className="menu-sep" />
        <div className="dg-cm-actions">
          <button className="btn sm" onClick={() => sort(1)} title="Sort ascending"><ArrowUpNarrowWide size={14} /> Sort A→Z</button>
          <button className="btn sm" onClick={() => sort(-1)} title="Sort descending"><ArrowDownWideNarrow size={14} /> Z→A</button>
          <span className="spacer" />
          <button className="btn icon sm" disabled={index === 0} onClick={() => move(-1)} title="Move left" aria-label="Move left"><ArrowLeft size={14} /></button>
          <button className="btn icon sm" disabled={index === count - 1} onClick={() => move(1)} title="Move right" aria-label="Move right"><ArrowRight size={14} /></button>
          <button className="btn icon sm danger" onClick={remove} title="Delete column" aria-label="Delete column"><Trash2 size={14} /></button>
        </div>
      </div>
    </Popover>
  );
}
