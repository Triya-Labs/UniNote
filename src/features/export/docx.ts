// Word (.docx) out and in.
//   Out: one page → a Word document built with the `docx` library (loaded on demand so it is code-split): title,
//        header fields, every block as native paragraphs / tables / images, and the reference list.
//   In:  a .docx → HTML with mammoth → Markdown (our own small converter, because mammoth's Markdown writer drops
//        tables) → the Markdown importer, so a Word file lands as the same blocks a Markdown file would.
import type {
  AudioData, Block, CalcData, CalloutData, ChecklistData, ChemistryData, CodeData, DiagramData, EquationData, FileData, ID,
  ImageData as ImageBlockData, MirrorData, Notebook, Page, PlotData, PropertyCardData, QuoteData, SectionData, SketchData,
  StampData, TableData, TextData
} from '../../types';
import { parseInline, inlineToText } from '../../editor/inline';
import { evaluatePage, evalInline, splitLine, nameUni, type CalcLine, type PageCalc } from '../../calc/engine';
import { fmtNum } from '../../calc/api';
import { evalTable, defaultTotal, columnTotal } from '../../blocks/data/model';
import { buildPlot, splitFns, fmtG } from '../../blocks/data/plotData';
import { chemToUnicode } from '../../blocks/data/chem';
import { CALLOUTS } from '../../blocks/core/misc';
import { pageReferences, citationText, refListTitle } from '../print/references';
import { kindName } from '../../kinds';
import {
  useStore, getFile, putFile, createPage, putPage, settings, vaultNotebooks, systemNotebook, currentPageId, toast, findBlock, statusLabel
} from '../../store';
import { isoDate, isoDateTime } from '../../util/dates';
import { fmtBytes } from '../../util/misc';
import { makeBlock } from '../../blocks/defaults';
import { parseMarkdown } from './markdown';
import { toRaster, svgToRaster, fitWidth, blobToArrayBuffer, type Raster } from './raster';

type Docx = typeof import('docx');
type Para = InstanceType<Docx['Paragraph']>;
type Tbl = InstanceType<Docx['Table']>;
type Row = InstanceType<Docx['TableRow']>;
type Child = Para | Tbl;
type Run = InstanceType<Docx['TextRun']> | InstanceType<Docx['ImageRun']> | InstanceType<Docx['ExternalHyperlink']>;
type RunOpts = NonNullable<ConstructorParameters<Docx['TextRun']>[0]> extends infer O ? Exclude<O, string> : never;

const MONO = 'Consolas';
const GREY = '666666';
const RED = 'C0392B';
const MAX_IMG = 600; // px; the text column is ~640 px at 96 dpi
const TONE_FILL: Record<string, string> = { accent: 'EEF2FF', violet: 'F1EAFB', teal: 'E4F4F2', green: 'E8F5E9', red: 'FDECEA', amber: 'FFF4DC' };
const NUM_REF = 'uninote-numbered';

interface Ctx {
  d: Docx;
  page: Page;
  pc: PageCalc | null;
  /** sourceId → [n] in the reference list. */
  refs: Map<ID, number>;
  /** equation block id → number. */
  eq: Map<ID, number>;
  /** Drawings of this page as SVG strings, rendered once on first use. */
  svgs: Promise<Map<string, string>> | null;
  /** Numbered-list instance so each run of numbered paragraphs restarts at 1. */
  listInstance: number;
  lastNumbered: boolean;
  depth: number; // mirror nesting
}

const ctxCache = new WeakMap<Page, Ctx>();

function makeCtx(d: Docx, page: Page, depth = 0): Ctx {
  const hit = ctxCache.get(page);
  if (hit) return hit;
  let pc: PageCalc | null = null;
  try { pc = evaluatePage(page); } catch (e) { console.warn('calc evaluation failed for export', e); }
  const refs = new Map<ID, number>();
  try { for (const r of pageReferences(page)) refs.set(r.sourceId, r.n); } catch { /* no sources */ }
  const eq = new Map<ID, number>();
  let n = 0;
  for (const b of page.blocks) if (b.type === 'equation' && b.data?.numbered) eq.set(b.id, ++n);
  const ctx: Ctx = { d, page, pc, refs, eq, svgs: null, listInstance: 0, lastNumbered: false, depth };
  ctxCache.set(page, ctx);
  return ctx;
}

// ------------------------------------------------------------------ small builders

const run = (d: Docx, text: string, o: RunOpts = {}) => new d.TextRun({ text, ...o });
const para = (d: Docx, children: Run[] | string, o: Omit<NonNullable<ConstructorParameters<Docx['Paragraph']>[0]>, 'children' | 'text'> = {}): Para =>
  new d.Paragraph({ children: typeof children === 'string' ? [run(d, children)] : children, ...o });
const note = (d: Docx, text: string, o: RunOpts = {}) => para(d, [run(d, text, { color: GREY, size: 18, ...o })], { spacing: { after: 60 } });

/** A table cell holding one paragraph (or prepared children). */
function cell(d: Docx, content: string | Run[] | Child[], o: { fill?: string; span?: number; width?: number; align?: 'left' | 'right' | 'center'; run?: RunOpts } = {}) {
  const prepared = typeof content !== 'string' && content.length > 0 && (content[0] instanceof d.Paragraph || content[0] instanceof d.Table);
  const align = o.align === 'right' ? d.AlignmentType.RIGHT : o.align === 'center' ? d.AlignmentType.CENTER : d.AlignmentType.LEFT;
  const children: Child[] = prepared ? (content as Child[]) : [para(d, typeof content === 'string' ? [run(d, content, o.run)] : (content as Run[]), { alignment: align, spacing: { after: 0 } })];
  return new d.TableCell({
    children,
    columnSpan: o.span,
    width: o.width != null ? { size: o.width, type: d.WidthType.PERCENTAGE } : undefined,
    shading: o.fill ? { fill: o.fill, type: d.ShadingType.CLEAR, color: 'auto' } : undefined,
    margins: { top: 50, bottom: 50, left: 90, right: 90 }
  });
}

const table = (d: Docx, rows: Row[]): Tbl => new d.Table({ width: { size: 100, type: d.WidthType.PERCENTAGE }, rows });
const headerRow = (d: Docx, labels: string[], widths?: number[]) =>
  new d.TableRow({ tableHeader: true, children: labels.map((l, i) => cell(d, l, { fill: 'F2F2F2', width: widths?.[i], run: { bold: true } })) });

/** A calc identifier as base + subscript runs (σ_allow → σ with a subscript). */
function nameRuns(d: Docx, name: string, o: RunOpts = {}): Run[] {
  const u = nameUni(name);
  const out: Run[] = [run(d, u.base, { italics: true, ...o })];
  if (u.sub) out.push(run(d, u.sub, { subScript: true, ...o }));
  return out;
}

/** Inline markup → runs. Math stays as italic LaTeX source; citations become [n]; quantities show their value. */
function inlineRuns(ctx: Ctx, text: string, base: RunOpts = {}): Run[] {
  const { d } = ctx;
  const out: Run[] = [];
  for (const s of parseInline(text ?? '')) {
    switch (s.t) {
      case 'text': out.push(run(d, s.s, base)); break;
      case 'b': out.push(run(d, s.s, { ...base, bold: true })); break;
      case 'i': out.push(run(d, s.s, { ...base, italics: true })); break;
      case 's': out.push(run(d, s.s, { ...base, strike: true })); break;
      case 'mark': out.push(run(d, s.s, { ...base, highlight: 'yellow' })); break;
      case 'code': out.push(run(d, s.s, { ...base, font: MONO, shading: { fill: 'F2F2F2', type: d.ShadingType.CLEAR, color: 'auto' } })); break;
      case 'math': out.push(run(d, s.s, { ...base, italics: true })); break;
      case 'link': out.push(run(d, s.alias ?? s.title, base)); break;
      case 'tag': out.push(run(d, '#' + s.s, { ...base, color: GREY })); break;
      case 'url': out.push(new d.ExternalHyperlink({ link: s.s, children: [run(d, s.s, { ...base, style: 'Hyperlink' })] })); break;
      case 'cite': {
        const n = ctx.refs.get(s.id);
        out.push(run(d, n ? `[${n}]` : s.label, base));
        break;
      }
      case 'qty': {
        const r = ctx.pc ? evalInline(ctx.pc, s.s) : null;
        out.push(run(d, r?.display ?? `{{${s.s}}}`, r?.display ? base : { ...base, color: GREY }));
        break;
      }
      case 'bref': {
        const hit = findBlock(s.id);
        let label = 'missing block';
        if (hit) {
          const hb = hit.block;
          if (hb.type === 'equation') { const n = hit.page.blocks.filter((b) => b.type === 'equation' && b.data.numbered).findIndex((b) => b.id === s.id); label = n >= 0 ? `Eq. ${n + 1}` : 'Equation'; }
          else if (hb.type === 'section') label = '§ ' + hb.data.title;
          else label = (inlineToText(hb.data.text ?? hb.data.caption ?? hb.data.title ?? '') || hb.type).slice(0, 60);
        }
        out.push(run(d, label, { ...base, color: hit ? undefined : GREY }));
        break;
      }
    }
  }
  return out;
}

function imageRun(d: Docx, r: Raster, alt?: string) {
  const t = fitWidth(r.width, r.height, MAX_IMG);
  return new d.ImageRun({ type: r.type, data: r.data, transformation: t, altText: alt ? { name: alt, description: alt, title: alt } : undefined });
}

const caption = (ctx: Ctx, text: string): Para[] => (text?.trim() ? [para(ctx.d, inlineRuns(ctx, text, { italics: true, color: GREY, size: 20 }), { spacing: { after: 160 } })] : []);

// ------------------------------------------------------------------ blocks

const HEADINGS = (d: Docx) => [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3, d.HeadingLevel.HEADING_4, d.HeadingLevel.HEADING_5, d.HeadingLevel.HEADING_6];

function textBlock(ctx: Ctx, dd: TextData): Child[] {
  const { d } = ctx;
  const indent = Math.max(0, Math.min(4, dd.indent ?? 0));
  const v = dd.variant ?? 'p';
  const runs = inlineRuns(ctx, dd.text);
  if (/^h[1-6]$/.test(v)) return [para(d, runs, { heading: HEADINGS(d)[Number(v[1]) - 1] })];
  if (v === 'bullet') return [para(d, runs, { bullet: { level: indent } })];
  if (v === 'numbered') {
    if (!ctx.lastNumbered) ctx.listInstance++;
    return [para(d, runs, { numbering: { reference: NUM_REF, level: indent, instance: ctx.listInstance } })];
  }
  return [para(d, runs, { indent: indent ? { left: 720 * indent } : undefined, spacing: { after: 120 } })];
}

function checklistBlock(ctx: Ctx, dd: ChecklistData): Child[] {
  const { d } = ctx;
  const out: Child[] = [];
  for (const it of dd.items ?? []) {
    const meta = [it.owner, it.due ? `due ${it.due}` : ''].filter(Boolean).join(', ');
    const runs: Run[] = [run(d, it.done ? '☑ ' : '☐ '), ...inlineRuns(ctx, it.text, it.done ? { strike: true, color: GREY } : {})];
    if (meta) runs.push(run(d, ` (${meta})`, { color: GREY, size: 18 }));
    out.push(para(d, runs, { indent: { left: 360 + 720 * (it.indent ?? 0), hanging: 360 }, spacing: { after: 40 } }));
  }
  if (dd.signoff) out.push(note(d, `Signed off by ${dd.signoff.by} on ${isoDateTime(dd.signoff.at)}`, { italics: true }));
  return out;
}

function calloutBlock(ctx: Ctx, dd: CalloutData): Child[] {
  const { d } = ctx;
  const c = CALLOUTS[dd.type] ?? CALLOUTS.note;
  const label = c.label + (dd.resolved ? ' (closed)' : '') + ': ';
  const p = para(d, [run(d, label, { bold: true }), ...inlineRuns(ctx, dd.text)], { spacing: { after: 0 } });
  return [table(d, [new d.TableRow({ children: [cell(d, [p], { fill: TONE_FILL[c.tone] ?? 'F2F2F2' })] })]), para(d, [], { spacing: { after: 60 } })];
}

function codeBlock(ctx: Ctx, dd: CodeData): Child[] {
  const { d } = ctx;
  const lines = String(dd.code ?? '').split('\n');
  const body = lines.map((l, i) => para(d, [run(d, l || ' ', { font: MONO, size: 18 })], { shading: { fill: 'F6F6F6', type: d.ShadingType.CLEAR, color: 'auto' }, spacing: { after: i === lines.length - 1 ? 120 : 0 } }));
  return [note(d, dd.language && dd.language !== 'text' ? dd.language : 'code'), ...body];
}

function quoteBlock(ctx: Ctx, dd: QuoteData): Child[] {
  const { d } = ctx;
  const src = dd.sourceId ? useStore.getState().sources[dd.sourceId] : undefined;
  const n = dd.sourceId ? ctx.refs.get(dd.sourceId) : undefined;
  const attrib = [src ? (n ? `[${n}] ${src.title}` : src.title) : '', dd.locator].filter(Boolean).join(', ');
  const out: Child[] = [para(d, inlineRuns(ctx, dd.text, { italics: true }), { indent: { left: 720, right: 720 }, spacing: { after: attrib ? 0 : 120 } })];
  if (attrib) out.push(para(d, [run(d, '— ' + attrib, { color: GREY, size: 18 })], { indent: { left: 720 }, spacing: { after: 120 } }));
  return out;
}

function equationBlock(ctx: Ctx, b: Block<EquationData>): Child[] {
  const { d } = ctx;
  const n = ctx.eq.get(b.id);
  const tex = run(d, b.data.latex ?? '', { font: MONO });
  if (!n) return [para(d, [tex], { alignment: d.AlignmentType.CENTER, spacing: { before: 120, after: 120 } })];
  // Centre tab for the formula, right tab for the number: the usual look of a numbered equation.
  const width = 9638; // A4 text width at 2 cm margins, twips
  return [para(d, [new d.TextRun({ children: [new d.Tab()], font: MONO }), tex, new d.TextRun({ children: [new d.Tab(), `(${n})`] })], {
    tabStops: [{ type: d.TabStopType.CENTER, position: width / 2 }, { type: d.TabStopType.RIGHT, position: width }],
    spacing: { before: 120, after: 120 }
  })];
}

function calcBlock(ctx: Ctx, b: Block<CalcData>): Child[] {
  const { d } = ctx;
  const working = b.data.working ?? !!ctx.page.showWorking;
  const src = String(b.data.source ?? '').split('\n');
  let lines: CalcLine[] | undefined = ctx.pc?.blocks.get(b.id);
  if (!lines) {
    // No evaluation available: show the lines as written.
    lines = src.map((raw, i): CalcLine => {
      const sp = splitLine(raw);
      const m = /^\s*([A-Za-z_Ͱ-Ͽ][\wͰ-Ͽ]*)\s*=(?!=)/.exec(sp.body);
      const kind = !raw.trim() ? 'blank' : !sp.code.trim() ? 'comment' : m ? 'assign' : 'expr';
      return { i, raw, kind, name: m?.[1], body: m ? sp.body.slice(m[0].length).trim() : sp.body.trim(), comment: sp.comment, display: b.data.frozen?.[m?.[1] ?? ''], deps: [], refs: [], cards: [], tables: [], isInput: false, sourced: false };
    });
  }
  const rows: Row[] = [headerRow(d, ['Name', 'Expression', 'Result'], [22, 48, 30])];
  for (const l of lines) {
    if (l.kind === 'blank') continue;
    if (l.kind === 'comment') {
      rows.push(new d.TableRow({ children: [cell(d, [run(d, l.comment || l.raw.trim(), { italics: true, color: GREY })], { span: 3 })] }));
      continue;
    }
    const expr: Run[] = [run(d, (l.body ?? '') + (l.target ? ` → ${l.target}` : ''), { font: MONO, size: 19 })];
    if (l.comment) expr.push(run(d, '  # ' + l.comment, { italics: true, color: GREY, size: 18 }));
    let res: Run[];
    if (l.error) res = [run(d, '⚠ ' + l.error, { color: RED, size: 19 })];
    else if (l.blockedBy) res = [run(d, `depends on an error in ${l.blockedBy}`, { color: RED, size: 19 })];
    else if (l.kind === 'check' && l.check) res = [run(d, l.check.ok ? '✓ OK' : '✗ NOT OK', { bold: true, color: l.check.ok ? '1E8449' : RED }), run(d, `  (${l.check.lhs} ${l.check.op} ${l.check.rhs})`, { color: GREY, size: 18 })];
    else res = [run(d, l.display ?? '', { bold: !l.isInput }), ...(l.frozen != null ? [run(d, '  (frozen)', { color: GREY, size: 18 })] : [])];
    rows.push(new d.TableRow({ children: [cell(d, l.name ? nameRuns(d, l.name) : [run(d, '')]), cell(d, expr), cell(d, res, { align: 'right' })] }));
    if (working && !l.isInput && l.substText && !l.error && !l.blockedBy && l.kind !== 'check') {
      rows.push(new d.TableRow({ children: [cell(d, ''), cell(d, [run(d, '= ' + l.substText, { font: MONO, size: 18, color: GREY })], { span: 2 })] }));
    }
  }
  return [table(d, rows), para(d, [], { spacing: { after: 60 } })];
}

function dataTable(ctx: Ctx, dd: TableData): Child[] {
  const { d } = ctx;
  const st = settings();
  const ev = evalTable(dd, st.decimal, ctx.page.sigFigs ?? st.sigFigs ?? 4);
  const out: Child[] = [];
  if (dd.title || dd.name) out.push(para(d, [run(d, dd.title ?? '', { bold: true }), ...(dd.name ? [run(d, `  (${dd.name})`, { font: MONO, color: GREY, size: 18 })] : [])], { spacing: { after: 60 }, keepNext: true }));
  const numeric = ev.cols.map((co) => co.col.type === 'number' || co.col.type === 'formula' || co.col.type === 'time');
  const rows: Row[] = [headerRow(d, ev.cols.map((co) => (co.unit ? `${co.col.name} (${co.unit})` : co.col.name)))];
  ev.rows.forEach((r) => {
    rows.push(new d.TableRow({ children: r.map((c, ci) => (c.error ? cell(d, [run(d, c.error, { color: RED, size: 18 })]) : cell(d, c.text, { align: numeric[ci] ? 'right' : 'left' }))) }));
  });
  if (dd.totals) {
    rows.push(new d.TableRow({ children: ev.cols.map((co, ci) => {
      const fn = co.col.total ?? defaultTotal(co.col, co.unit);
      const t = columnTotal(ev, ci, fn);
      return cell(d, Number.isFinite(t) ? `${fn} ${fmtNum(t, 4)}` : ci === 0 ? 'Total' : '', { fill: 'F7F7F7', align: numeric[ci] ? 'right' : 'left', run: { bold: true } });
    }) }));
  }
  out.push(table(d, rows), para(d, [], { spacing: { after: 60 } }));
  return out;
}

async function plotBlock(ctx: Ctx, b: Block<PlotData>): Promise<Child[]> {
  const { d } = ctx;
  const dd = b.data;
  const title = dd.title ? [para(d, [run(d, dd.title, { bold: true })], { spacing: { after: 60 }, keepNext: true })] : [];
  try {
    // Rasterising the live chart goes through a foreignObject, which some browsers refuse: fall back to the data.
    const { blockToPng } = await import('./index');
    const png = await blockToPng(ctx.page, b.id);
    const r = png ? await toRaster(png) : null;
    if (r) return [...title, para(d, [imageRun(d, r, dd.title || 'Plot')], { spacing: { after: 120 } })];
  } catch (e) {
    console.warn('plot image failed, exporting data instead', e);
  }
  try {
    const m = buildPlot(dd, ctx.page);
    if (dd.mode === 'function' || !m.series.length) {
      const what = dd.mode === 'function' ? `f(x) = ${splitFns(dd.fn).join('; ')} over [${dd.domain?.join(', ') ?? ''}]` : `${m.yLabel} against ${m.xLabel}`;
      return [...title, note(d, `Plot: ${what}${m.error ? ` — ${m.error}` : ''}`, { italics: true })];
    }
    const xs = [...new Set(m.series.flatMap((s) => s.pts.map((p) => p.x)))].sort((a, b) => a - b).slice(0, 60);
    const rows: Row[] = [headerRow(d, [m.xLabel || 'x', ...m.series.map((s) => s.label + (s.unit ? ` (${s.unit})` : ''))])];
    for (const x of xs) {
      rows.push(new d.TableRow({ children: [cell(d, m.fmtX(x), { align: 'right' }), ...m.series.map((s) => { const p = s.pts.find((q) => q.x === x); return cell(d, p && Number.isFinite(p.y) ? fmtG(p.y) : '', { align: 'right' }); })] }));
    }
    return [...title, note(d, `Plot data: ${m.yLabel || 'y'} against ${m.xLabel || 'x'}`), table(d, rows), para(d, [], { spacing: { after: 60 } })];
  } catch {
    return [...title, note(d, 'Plot', { italics: true })];
  }
}

function propertyBlock(ctx: Ctx, dd: PropertyCardData): Child[] {
  const { d } = ctx;
  const out: Child[] = [para(d, [run(d, dd.title, { bold: true }), run(d, `  (${dd.name}, ${dd.category})`, { color: GREY, size: 18 })], { spacing: { after: 60 }, keepNext: true })];
  const rows: Row[] = [headerRow(d, ['Property', 'Value'], [55, 45])];
  for (const p of dd.props ?? []) rows.push(new d.TableRow({ children: [cell(d, [run(d, p.label || p.key), run(d, `  ${dd.name}.${p.key}`, { font: MONO, color: GREY, size: 17 })]), cell(d, p.value, { align: 'right' })] }));
  out.push(table(d, rows));
  const foot = [dd.note, dd.reference].filter(Boolean).join(' — ');
  out.push(foot ? note(d, foot, { italics: true }) : para(d, [], { spacing: { after: 60 } }));
  return out;
}

function stampBlock(ctx: Ctx, dd: StampData): Child[] {
  const { d } = ctx;
  const label = dd.kind === 'signature' ? `Signed: ${dd.by ?? '—'}` : dd.kind === 'addendum' ? 'Addendum' : dd.kind === 'place' ? 'Location' : dd.kind === 'date' ? 'Date' : 'Time';
  const place = dd.place ? ` · ${dd.place.label ?? `${dd.place.lat.toFixed(5)}, ${dd.place.lon.toFixed(5)}`}` : '';
  const out: Child[] = [para(d, [run(d, `${label} — ${isoDateTime(dd.at)}${dd.by && dd.kind !== 'signature' ? ` · ${dd.by}` : ''}${place}`, { italics: true, color: GREY })], { spacing: { after: 80 } })];
  if (dd.text?.trim()) out.push(para(d, inlineRuns(ctx, dd.text), { spacing: { after: 120 } }));
  return out;
}

async function drawingBlock(ctx: Ctx, b: Block<SketchData | DiagramData>): Promise<Child[]> {
  const { d } = ctx;
  const cap = b.data.caption ?? '';
  try {
    ctx.svgs ??= import('./html').then((m) => m.renderDrawingSvgs([ctx.page]));
    const svg = (await ctx.svgs).get(`${b.type}-${b.id}.svg`);
    const r = svg ? await svgToRaster(svg) : null;
    if (r) return [para(d, [imageRun(d, r, inlineToText(cap) || (b.type === 'sketch' ? 'Sketch' : 'Diagram'))], { spacing: { after: cap ? 40 : 120 } }), ...caption(ctx, cap)];
  } catch (e) {
    console.warn('drawing export failed', e);
  }
  if (b.type === 'diagram') {
    const dd = b.data as DiagramData;
    const byId = new Map((dd.nodes ?? []).map((n) => [n.id, n]));
    const name = (id: ID) => (byId.get(id)?.label || byId.get(id)?.kind || '?').replace(/\n/g, ' ');
    const edges = (dd.edges ?? []).map((e) => para(d, [run(d, `${name(e.from)} → ${name(e.to)}${e.label ? ` (${e.label})` : ''}`)], { bullet: { level: 0 } }));
    return [note(d, `[Diagram: ${dd.stencil}${cap ? ' — ' + inlineToText(cap) : ''}]`, { italics: true }), ...edges];
  }
  return [note(d, `[Sketch${cap ? ': ' + inlineToText(cap) : ''}]`, { italics: true })];
}

async function imageBlock(ctx: Ctx, dd: ImageBlockData): Promise<Child[]> {
  const { d } = ctx;
  const ids: ID[] = [];
  if (dd.fileId) ids.push(dd.fileId);
  for (const f of dd.fileIds ?? []) if (!ids.includes(f)) ids.push(f);
  const out: Child[] = [];
  for (const id of ids) {
    const sub = ids.length > 1 ? dd.captions?.[id] ?? '' : '';
    let rec: Awaited<ReturnType<typeof getFile>> | undefined;
    try { rec = await getFile(id); } catch { /* db unavailable */ }
    const r = rec ? await toRaster(rec.blob, dd.aspects?.[id]).catch(() => null) : null;
    if (r) out.push(para(d, [imageRun(d, r, inlineToText(sub || dd.caption) || rec?.name)], { spacing: { after: 40 } }));
    else out.push(note(d, `[Image: ${rec?.name ?? id}${rec ? '' : ' — file missing'}]`, { italics: true }));
    out.push(...caption(ctx, sub));
  }
  if (!ids.length && !dd.caption) return [];
  out.push(...caption(ctx, dd.caption));
  return out;
}

async function renderBlock(ctx: Ctx, b: Block): Promise<Child[]> {
  const { d } = ctx;
  ctx.lastNumbered = b.type === 'text' && b.data?.variant === 'numbered' ? ctx.lastNumbered : false;
  try {
    switch (b.type) {
      case 'text': { const out = textBlock(ctx, b.data as TextData); ctx.lastNumbered = b.data.variant === 'numbered'; return out; }
      case 'checklist': return checklistBlock(ctx, b.data as ChecklistData);
      case 'callout': return calloutBlock(ctx, b.data as CalloutData);
      case 'code': return codeBlock(ctx, b.data as CodeData);
      case 'quote': return quoteBlock(ctx, b.data as QuoteData);
      case 'equation': return equationBlock(ctx, b as Block<EquationData>);
      case 'calc': return calcBlock(ctx, b as Block<CalcData>);
      case 'table': case 'datalog': return dataTable(ctx, b.data as TableData);
      case 'plot': return plotBlock(ctx, b as Block<PlotData>);
      case 'property': return propertyBlock(ctx, b.data as PropertyCardData);
      case 'chemistry': { const t = String((b.data as ChemistryData).text ?? ''); return [para(d, [run(d, (() => { try { return chemToUnicode(t); } catch { return t; } })())], { spacing: { after: 120 } })]; }
      case 'section': { const t = (b.data as SectionData).title; return [t ? para(d, [run(d, t)], { heading: d.HeadingLevel.HEADING_2 }) : para(d, [], { border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: 'BBBBBB' } }, spacing: { after: 160 } })]; }
      case 'stamp': return stampBlock(ctx, b.data as StampData);
      case 'sketch': case 'diagram': return drawingBlock(ctx, b as Block<SketchData | DiagramData>);
      case 'image': return imageBlock(ctx, b.data as ImageBlockData);
      case 'audio': {
        const dd = b.data as AudioData;
        const dur = dd.duration ? `${Math.floor(dd.duration / 60)}:${String(Math.floor(dd.duration % 60)).padStart(2, '0')}` : '';
        return [para(d, [run(d, `🎙 Voice memo${dur ? ` (${dur})` : ''}${dd.caption ? ' — ' : ''}`), ...inlineRuns(ctx, dd.caption ?? '')], { spacing: { after: 120 } })];
      }
      case 'file': {
        const dd = b.data as FileData;
        const src = dd.sourceId ? useStore.getState().sources[dd.sourceId] : undefined;
        return [para(d, [run(d, `📎 ${dd.name || 'Attachment'}${dd.size != null ? ` (${fmtBytes(dd.size)})` : ''}${src ? ` — ${src.title}` : ''}`)], { spacing: { after: 120 } })];
      }
      case 'mirror': {
        const dd = b.data as MirrorData;
        const hit = dd.blockId ? findBlock(dd.blockId) : null;
        if (!hit || ctx.depth > 2) return [note(d, hit ? '[Mirror]' : '[Mirror of a missing block]', { italics: true })];
        const origin = hit.page.id === ctx.page.id ? ctx : makeCtx(d, hit.page, ctx.depth + 1);
        return [...(await renderBlock(origin, hit.block)), note(d, `Mirrored from “${hit.page.title || 'Untitled'}”`, { italics: true })];
      }
    }
  } catch (e) {
    console.warn('docx export failed for', b.type, e);
  }
  const t = [b.data?.text, b.data?.caption, b.data?.title].filter(Boolean).join(' ');
  return [note(d, `[${b.type}${t ? ': ' + inlineToText(String(t)) : ''}]`, { italics: true })];
}

// ------------------------------------------------------------------ the document

/** Word document for one page. */
export async function buildPageDocx(page: Page, opts: { notebook?: Notebook } = {}): Promise<Blob> {
  const d = await import('docx');
  const nb = opts.notebook ?? useStore.getState().notebooks[page.notebookId];
  const ctx = makeCtx(d, page);
  const children: Child[] = [];
  const title = page.title || 'Untitled';

  children.push(para(d, [run(d, title)], { heading: d.HeadingLevel.HEADING_1 }));
  children.push(note(d, [kindName(page.kind), nb && !nb.system ? `${nb.icon} ${nb.title}`.trim() : ''].filter(Boolean).join(' · ')));

  // Header fields and typed properties as a compact key / value table.
  const labels = new Map((nb?.properties ?? []).map((p) => [p.key, p.label]));
  const kv: [string, string][] = [
    ...Object.entries(page.header ?? {}).filter(([, v]) => v),
    ...Object.entries(page.props ?? {}).filter(([k, v]) => v && !k.startsWith('uninote.')).map(([k, v]): [string, string] => [labels.get(k) ?? k, v])
  ];
  if (kv.length) {
    children.push(table(d, kv.map(([k, v]) => new d.TableRow({ children: [cell(d, k, { fill: 'F7F7F7', width: 30, run: { bold: true, size: 20 } }), cell(d, inlineRuns(ctx, v, { size: 20 }), { width: 70 })] }))));
    children.push(para(d, [], { spacing: { after: 60 } }));
  }
  if (page.tags?.length) children.push(note(d, page.tags.map((t) => '#' + t).join('  ')));
  const last = page.statusLog?.at(-1);
  if (last) children.push(note(d, [statusLabel(last.state), `Rev ${last.rev}`, last.by, isoDate(last.at)].filter(Boolean).join(' · '), { bold: true }));
  children.push(para(d, [], { spacing: { after: 120 } }));

  for (const b of page.blocks) children.push(...(await renderBlock(ctx, b)));

  // References, in order of first citation.
  let refs: ReturnType<typeof pageReferences> = [];
  try { refs = pageReferences(page); } catch { /* ignore */ }
  if (refs.length) {
    children.push(para(d, [run(d, refListTitle(page))], { heading: d.HeadingLevel.HEADING_2 }));
    for (const r of refs) {
      children.push(para(d, [run(d, `[${r.n}] `, { bold: true }), run(d, citationText(r.source)), ...(r.locators.length ? [run(d, ` — ${r.locators.join('; ')}`, { color: GREY })] : [])], { indent: { left: 567, hanging: 567 }, spacing: { after: 80 } }));
    }
  }

  const doc = new d.Document({
    creator: 'UniNote',
    title,
    description: `${kindName(page.kind)} exported from UniNote on ${isoDate()}`,
    keywords: page.tags?.join(', '),
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: {
      config: [{
        reference: NUM_REF,
        levels: [0, 1, 2, 3, 4].map((level) => ({
          level, format: d.LevelFormat.DECIMAL, text: `%${level + 1}.`, alignment: d.AlignmentType.START,
          style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } }
        }))
      }]
    },
    sections: [{ properties: { page: { margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 } } }, children }]
  });
  return d.Packer.toBlob(doc);
}

// ------------------------------------------------------------------ import: .docx → Markdown

async function loadMammoth(): Promise<any> {
  // The prebuilt browser bundle needs no Node shims (fs / path), so it is the build that loads both under Vite and
  // under vitest's jsdom; the package's main entry pulls in `fs`. It ships no typings, hence the ignore.
  // @ts-ignore
  const m = await import('mammoth/mammoth.browser.js');
  return m.default ?? m;
}

const IMG_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/webp': 'webp', 'image/tiff': 'tiff', 'image/svg+xml': 'svg', 'image/x-emf': 'emf', 'image/x-wmf': 'wmf' };

const mdEscapeCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();

/** Inline HTML → Markdown inline markup. */
function inlineMd(node: Node): string {
  if (node.nodeType === 3) return (node.textContent ?? '').replace(/\s+/g, ' ');
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  const inner = () => Array.from(el.childNodes).map(inlineMd).join('');
  switch (el.tagName.toLowerCase()) {
    case 'strong': case 'b': { const t = inner(); return t.trim() ? `**${t.trim()}**` + (t.endsWith(' ') ? ' ' : '') : t; }
    case 'em': case 'i': { const t = inner(); return t.trim() ? `*${t.trim()}*` + (t.endsWith(' ') ? ' ' : '') : t; }
    case 'code': return '`' + (el.textContent ?? '') + '`';
    case 'del': case 's': case 'strike': { const t = inner(); return t.trim() ? `~~${t.trim()}~~` : t; }
    case 'br': return ' ';
    case 'img': { const src = el.getAttribute('src') ?? ''; return src ? `![${el.getAttribute('alt') ?? ''}](${src})` : ''; }
    case 'a': { const href = el.getAttribute('href') ?? ''; const t = inner(); return href && !href.startsWith('#') ? `[${t || href}](${href})` : t; }
    case 'sup': return `^${inner()}`;
    case 'sub': return `_${inner()}`;
    default: return inner();
  }
}

/** A list (nested lists indent by two spaces, which the Markdown importer reads as one indent level). */
function listMd(el: Element, out: string[], depth: number) {
  const ordered = el.tagName.toLowerCase() === 'ol';
  let i = 0;
  for (const li of Array.from(el.children)) {
    if (li.tagName.toLowerCase() !== 'li') continue;
    const nested = Array.from(li.children).filter((c) => /^(ul|ol)$/i.test(c.tagName));
    const own = Array.from(li.childNodes).filter((c) => !nested.includes(c as Element)).map(inlineMd).join('').trim();
    out.push(`${'  '.repeat(depth)}${ordered ? `${++i}.` : '-'} ${own}\n`);
    for (const sub of nested) listMd(sub, out, depth + 1);
  }
  if (!depth) out.push('\n');
}

/** Block-level HTML (what mammoth emits) → Markdown. Tables become pipe tables; images stay on their own line. */
function blocksMd(parent: Node, out: string[], depth = 0) {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 3) { const t = (node.textContent ?? '').trim(); if (t) out.push(t + '\n\n'); continue; }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    const hm = /^h([1-6])$/.exec(tag);
    if (hm) { out.push('#'.repeat(Number(hm[1])) + ' ' + inlineMd(el).trim() + '\n\n'); continue; }
    switch (tag) {
      case 'p': {
        const imgs = Array.from(el.querySelectorAll('img'));
        const text = inlineMd(el).trim();
        // A paragraph that is only images: one image per line so each becomes an image block.
        if (imgs.length && !text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim()) { for (const im of imgs) out.push(inlineMd(im) + '\n\n'); }
        else if (text) out.push(text + '\n\n');
        break;
      }
      case 'ul': case 'ol': listMd(el, out, depth); break;
      case 'table': {
        const rows = Array.from(el.querySelectorAll('tr')).filter((tr) => tr.closest('table') === el);
        if (!rows.length) break;
        const cells = (tr: Element) => Array.from(tr.children).filter((c) => /^(td|th)$/i.test(c.tagName)).map((c) => mdEscapeCell(Array.from(c.childNodes).map((x) => (x.nodeType === 1 && /^(p|div|h[1-6])$/i.test((x as Element).tagName) ? inlineMd(x) + ' ' : inlineMd(x))).join('')));
        const matrix = rows.map(cells);
        const width = Math.max(...matrix.map((r) => r.length));
        const pad = (r: string[]) => [...r, ...Array(width - r.length).fill('')];
        const [head, ...body] = matrix.map(pad);
        out.push(`| ${head.map((c) => c || ' ').join(' | ')} |\n| ${head.map(() => '---').join(' | ')} |\n`);
        for (const r of body) out.push(`| ${r.map((c) => c || ' ').join(' | ')} |\n`);
        out.push('\n');
        break;
      }
      case 'pre': out.push('```\n' + (el.textContent ?? '').replace(/\n$/, '') + '\n```\n\n'); break;
      case 'blockquote': { const inner: string[] = []; blocksMd(el, inner); out.push(inner.join('').trim().split('\n').map((l) => '> ' + l).join('\n') + '\n\n'); break; }
      case 'hr': out.push('---\n\n'); break;
      case 'img': out.push(inlineMd(el) + '\n\n'); break;
      case 'div': case 'section': case 'article': case 'body': blocksMd(el, out, depth); break;
      default: { const t = inlineMd(el).trim(); if (t) out.push(t + '\n\n'); }
    }
  }
}

/** Pure conversion: a .docx blob → Markdown plus the images it embeds (named `attachments/<n>.<ext>`). */
export async function docxToMarkdown(file: Blob): Promise<{ markdown: string; images: { name: string; blob: Blob }[] }> {
  const mammoth = await loadMammoth();
  const images: { name: string; blob: Blob }[] = [];
  let n = 0;
  const convertImage = mammoth.images.imgElement(async (img: { contentType: string; readAsArrayBuffer: () => Promise<ArrayBuffer> }) => {
    const buf = await img.readAsArrayBuffer();
    const mime = (img.contentType || 'application/octet-stream').toLowerCase();
    const name = `attachments/${++n}.${IMG_EXT[mime] ?? 'bin'}`;
    images.push({ name, blob: new Blob([buf], { type: mime }) });
    return { src: name };
  });
  const arrayBuffer = await blobToArrayBuffer(file);
  const res = await mammoth.convertToHtml({ arrayBuffer }, { convertImage, ignoreEmptyParagraphs: true });
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${res.value}</body>`, 'text/html');
  const out: string[] = [];
  blocksMd(doc.body, out);
  const markdown = out.join('').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return { markdown, images };
}

// ------------------------------------------------------------------ import: Markdown → page

/** Same convention as the command palette's "New page": the open page's notebook, else the first ordinary one. */
function defaultNotebook(): ID | undefined {
  const s = useStore.getState();
  const cur = currentPageId(s);
  const nb = cur ? s.notebooks[s.pages[cur]?.notebookId] : undefined;
  return nb && !nb.system ? nb.id : vaultNotebooks(s).find((n) => !n.system)?.id ?? systemNotebook('scratch', s)?.id;
}

/** Import a Word file as a new page (opened afterwards). Images are stored as files; tables become table blocks. */
export async function importDocxFile(file: File, notebookId?: ID): Promise<ID | null> {
  let conv: Awaited<ReturnType<typeof docxToMarkdown>>;
  try {
    conv = await docxToMarkdown(file);
  } catch (e) {
    console.warn('docx import failed', e);
    toast(`Could not read “${file.name}” as a Word document`, { tone: 'err' });
    return null;
  }
  const parsed = parseMarkdown(conv.markdown);
  const nb = notebookId ?? defaultNotebook();
  if (!nb) { toast('No notebook to import into', { tone: 'err' }); return null; }

  // Asset paths → stored files, as the Markdown-zip importer does; unreferenced images are appended at the end.
  const byPath = new Map(conv.images.map((i) => [i.name, i]));
  const used = new Set<string>();
  const blocks: Block[] = [];
  let stored = 0;
  for (const b of parsed.blocks) {
    const asset = parsed.assets.find((a) => a.blockId === b.id);
    if (!asset) { blocks.push(b); continue; }
    const img = byPath.get(asset.path);
    if (img) {
      used.add(img.name);
      const fileId = await putFile(img.blob, img.name.split('/').pop() || 'image');
      stored++;
      if (b.type === 'image') blocks.push({ ...b, data: { ...b.data, fileId } });
      else blocks.push({ ...b, data: { ...b.data, fileId, size: img.blob.size, mime: img.blob.type } });
    } else {
      blocks.push({ ...b, type: 'text', data: { text: `${b.type === 'image' ? 'Image' : 'File'}: ${b.data.caption || b.data.name || ''} (${asset.path})`.trim(), variant: 'p' } });
    }
  }
  for (const img of conv.images) {
    if (used.has(img.name)) continue;
    const fileId = await putFile(img.blob, img.name.split('/').pop() || 'image');
    stored++;
    blocks.push(makeBlock('image', { fileId }));
  }

  const title = parsed.title ?? file.name.replace(/\.docx?$/i, '');
  const id = createPage({ notebookId: nb, title, blocks, header: parsed.header, props: parsed.props, open: true });
  if (!id) return null; // read-only tab: createPage already warned
  if (parsed.tags.length) putPage(id, { tags: parsed.tags.map((t) => t.toLowerCase()) }, { touch: false });
  toast(`Imported “${title}” — ${blocks.length} block${blocks.length === 1 ? '' : 's'}${stored ? `, ${stored} image${stored === 1 ? '' : 's'}` : ''}`);
  return id;
}
