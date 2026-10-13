// Page → LaTeX article (+ figures). Prose is escaped, math is passed through, calculations become align* rows,
// tables use booktabs, drawings and images travel as files under figures/.
import JSZip from 'jszip';
import type {
  AudioData, Block, CalcData, CalloutData, ChecklistData, ChemistryData, CodeData, DiagramData, EquationData, FileData, ID, ImageData,
  MirrorData, Notebook, Page, PlotData, PropertyCardData, QuoteData, SectionData, SketchData, StampData, TableData, TextData
} from '../../types';
import { useStore, settings, getFile, flush, toast, findBlock } from '../../store';
import { evaluatePage, evalInline, valueTex, type CalcLine, type PageCalc } from '../../calc/engine';
import { fmtNum } from '../../calc/api';
import { parseInline } from '../../editor/inline';
import { blockToText } from '../../editor/markdown';
import { evalTable, columnTotal, defaultTotal, isNumericCol } from '../../blocks/data/model';
import { buildPlot, splitFns } from '../../blocks/data/plotData';
import { pageReferences, citationText } from '../print/references';
import { kindName } from '../../kinds';
import { isoDate, isoDateTime } from '../../util/dates';
import { download, slug, fmtBytes } from '../../util/misc';
import { fileExt } from './files';

export interface LatexOut { tex: string; assets: Map<string, Blob | string> }

// ------------------------------------------------------------------ escaping

const SPECIAL: Record<string, string> = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#', '_': '\\_',
  '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  '°': '\\textdegree{}', 'µ': '\\textmu{}', '→': '$\\rightarrow$', '≤': '$\\le$', '≥': '$\\ge$', '×': '$\\times$', '−': '$-$',
  '±': '$\\pm$', 'Δ': '$\\Delta$', '≈': '$\\approx$', '≠': '$\\ne$', '…': '\\ldots{}'
};
const SPECIAL_RE = /[\\{}&%$#_~^°µ→≤≥×−±Δ≈≠…]/g;

/** Escape LaTeX specials in prose (never inside math). */
export const texEscape = (s: string) => String(s ?? '').replace(SPECIAL_RE, (c) => SPECIAL[c]);
const esc = texEscape;

/** A label-safe form of a block id. */
const labelOf = (id: ID) => id.replace(/[^A-Za-z0-9]/g, '');

// ------------------------------------------------------------------ context

interface Ctx {
  page: Page;
  pc: PageCalc | null;
  dec: '.' | ',';
  sig: number;
  keys: Map<ID, string>; // sourceId → bib key
  assets: Map<string, Blob | string>;
  svgs: Map<string, string> | null; // drawings rendered once per page
  flags: { chem: boolean; svg: boolean; code: boolean };
  depth: number; // mirror recursion guard
}

const safeEval = (page: Page): PageCalc | null => { try { return evaluatePage(page); } catch { return null; } };

// ------------------------------------------------------------------ inline markdown

const CALLOUT_LABEL: Record<string, string> = { note: 'Note', assumption: 'Assumption', question: 'Open question', decision: 'Decision', warning: 'Warning', verify: 'To verify' };

function inline(src: string, ctx: Ctx): string {
  return parseInline(src ?? '').map((seg) => {
    switch (seg.t) {
      case 'text': return esc(seg.s);
      case 'b': return `\\textbf{${esc(seg.s)}}`;
      case 'i': return `\\emph{${esc(seg.s)}}`;
      case 'code': return `\\texttt{${esc(seg.s)}}`;
      case 's': return `\\sout{${esc(seg.s)}}`;
      case 'mark': return `\\hl{${esc(seg.s)}}`;
      case 'math': return `$${seg.s}$`;
      case 'link': return esc(seg.alias ?? seg.title);
      case 'url': return `\\url{${seg.s}}`; // \url takes % and # raw
      case 'tag': return esc('#' + seg.s);
      case 'cite': {
        const k = ctx.keys.get(seg.id);
        return k ? `${esc(seg.label)}~\\cite{${k}}` : esc(seg.label);
      }
      case 'qty': {
        const r = ctx.pc ? evalInline(ctx.pc, seg.s) : null;
        return r?.display ? esc(r.display) : `\\textcolor{red}{${esc(seg.s)}}`;
      }
      case 'bref': {
        const own = ctx.page.blocks.find((b) => b.id === seg.id);
        if (own?.type === 'equation' && own.data?.numbered) return `Eq.~\\ref{eq:${labelOf(own.id)}}`;
        const hit = own ? { block: own } : findBlock(seg.id);
        const text = hit ? blockToText(hit.block).replace(/\s+/g, ' ').trim() : '';
        return esc(text ? (text.length > 80 ? text.slice(0, 79) + '…' : text) : '(missing block)');
      }
    }
  }).join('');
}

/** Multi-line prose: paragraphs separated by blank lines, line breaks kept. */
const prose = (s: string, ctx: Ctx) => (s ?? '').split(/\n{2,}/).map((p) => p.split('\n').map((l) => inline(l, ctx)).join('\\\\\n')).join('\n\n');

// ------------------------------------------------------------------ blocks

const HEADINGS: Record<string, string> = { h1: 'section*', h2: 'subsection*', h3: 'subsubsection*', h4: 'paragraph*', h5: 'subparagraph*', h6: 'subparagraph*' };

// Languages the listings package knows (lowercase key as stored → listings name).
const LST_LANG: Record<string, string> = {
  python: 'Python', c: 'C', cpp: 'C++', 'c++': 'C++', java: 'Java', matlab: 'Matlab', octave: 'Octave', r: 'R', sql: 'SQL', bash: 'bash', sh: 'bash',
  fortran: 'Fortran', html: 'HTML', xml: 'XML', ruby: 'Ruby', perl: 'Perl', php: 'PHP', vhdl: 'VHDL', verilog: 'Verilog', tex: 'TeX', latex: 'TeX',
  pascal: 'Pascal', lisp: 'Lisp', haskell: 'Haskell', ada: 'Ada', awk: 'Awk', make: 'make', csharp: 'C', 'c#': '[Sharp]C', go: 'Go', lua: 'Lua', rust: 'Rust'
};

function calcTex(b: Block<CalcData>, ctx: Ctx): string {
  const lines = ctx.pc?.blocks.get(b.id);
  if (!lines) return `\\begin{verbatim}\n${b.data.source}\n\\end{verbatim}`;
  const rows: string[] = [];
  const before: string[] = []; // comments ahead of the first row (\intertext cannot open an align*)
  let pending: string[] = []; // comments that precede the next row
  const push = (row: string) => { rows.push(pending.map((c) => `\\intertext{${c}}\n  `).join('') + row); pending = []; };
  const get = <K extends keyof CalcLine>(l: CalcLine, k: K): CalcLine[K] | undefined => { try { return l[k]; } catch { return undefined; } };
  for (const l of lines) {
    if (l.kind === 'blank') continue;
    if (l.kind === 'comment') { (rows.length ? pending : before).push(esc(l.comment ?? '')); continue; }
    const lhs = l.lhsTex ?? '';
    const tex = get(l, 'tex') ?? esc(l.body ?? '');
    const note = l.comment ? `\\qquad\\text{\\small ${esc(l.comment)}}` : '';
    if (l.error || l.blockedBy) {
      push(`${lhs} &= ${tex}\\qquad\\textcolor{red}{\\text{${esc(l.error ?? `depends on ${l.blockedBy}`)}}}${note}`);
      continue;
    }
    if (l.kind === 'check') {
      const ok = l.check?.ok;
      push(`&\\quad ${tex}\\qquad ${ok ? '\\text{OK}' : '\\textcolor{red}{\\text{NOT OK}}'}${note}`);
      continue;
    }
    const value = l.num != null ? valueTex(l.num, l.unit || undefined) : `\\text{${esc(l.display ?? '')}}`;
    const frozen = l.frozen != null && l.live ? `\\quad\\text{\\small (pinned; live ${esc(l.live)})}` : '';
    // Inputs are their own value: one row. Derived lines: formula, then the result on the next row.
    if (l.isInput || tex === value) push(`${lhs} &= ${value}${frozen}${note}`);
    else push(`${lhs} &= ${tex}${note} \\\\\n  &= ${value}${frozen}`);
  }
  const text = (c: string[]) => (c.length ? `\\noindent\\emph{${c.join(' ')}}` : '');
  const head = text(before), tail = text(pending);
  const body = rows.length ? `\\begin{align*}\n  ${rows.join(' \\\\\n  ')}\n\\end{align*}` : '';
  return [head, body, tail].filter(Boolean).join('\n');
}

function tableTex(d: TableData, ctx: Ctx, title = d.title): string {
  const ev = evalTable(d, ctx.dec, ctx.sig);
  if (!ev.cols.length) return '';
  const align = ev.cols.map((co) => (isNumericCol(co.col) || co.col.type === 'time' ? 'r' : 'l')).join('');
  const head = ev.cols.map((co) => `\\textbf{${esc(co.col.name)}}${co.unit ? ` (${esc(co.unit)})` : ''}`).join(' & ');
  const body = ev.rows.map((r) => r.map((cell, ci) => {
    const c = ev.cols[ci].col;
    if (c.type === 'formula') return cell.error ? '--' : esc(cell.text);
    return esc(c.type === 'number' && !cell.invalid ? cell.text : cell.raw);
  }).join(' & ') + ' \\\\');
  const lines = [`\\begin{tabular}{@{}${align}@{}}`, '\\toprule', head + ' \\\\', '\\midrule', ...body];
  if (d.totals) {
    const first = ev.cols.findIndex((co) => !isNumericCol(co.col));
    lines.push('\\midrule', ev.cols.map((co, ci) => {
      const fn = co.col.total ?? defaultTotal(co.col, co.unit);
      const t = columnTotal(ev, ci, fn);
      return Number.isFinite(t) ? `\\textbf{${fn} ${esc(fmtNum(t, 4))}}` : ci === first ? '\\textbf{Total}' : '';
    }).join(' & ') + ' \\\\');
  }
  lines.push('\\bottomrule', '\\end{tabular}');
  const cap = title ? `\\textbf{${esc(title)}}${d.name ? ` (\\texttt{${esc(d.name)}})` : ''}\\par\\smallskip\n` : '';
  return `\\begin{center}\n${cap}${lines.join('\n')}\n\\end{center}`;
}

function figure(path: string, caption: string, ctx: Ctx, comment = ''): string {
  const cap = caption.trim() ? `\n  \\caption{${inline(caption, ctx)}}` : '';
  return `${comment ? comment + '\n' : ''}\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=\\linewidth]{${path}}${cap}\n\\end{figure}`;
}

/** Rasterise an SVG with a canvas (browsers only; null when unavailable). */
async function svgToPng(svg: string): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const w = img.naturalWidth || 720, h = img.naturalHeight || 320;
    const c = document.createElement('canvas');
    c.width = w * 2;
    c.height = h * 2;
    const g = c.getContext('2d');
    if (!g) return null;
    g.scale(2, 2);
    g.drawImage(img, 0, 0);
    return await new Promise<Blob | null>((res) => c.toBlob((b) => res(b), 'image/png'));
  } catch { return null; }
}

async function drawingTex(b: Block<SketchData | DiagramData>, ctx: Ctx): Promise<string> {
  if (!ctx.svgs) {
    ctx.svgs = new Map();
    try {
      const { renderDrawingSvgs } = await import('./html');
      ctx.svgs = await renderDrawingSvgs([ctx.page]);
    } catch { /* fall through to the static renderer */ }
  }
  const name = `${b.type}-${b.id}.svg`;
  let svg = ctx.svgs.get(name);
  if (!svg) {
    try { svg = (await import('../../blocks/ink/svg')).inkBlockSvg(b, ctx.page) ?? undefined; } catch { /* no drawing */ }
  }
  const caption = b.data.caption ?? '';
  if (!svg) return caption ? `\\emph{${esc(b.type === 'sketch' ? 'Sketch' : 'Diagram')}: ${inline(caption, ctx)}}` : `% ${b.type} ${b.id}: could not be rendered`;
  ctx.assets.set('figures/' + name, svg);
  const png = await svgToPng(svg);
  if (png) {
    ctx.assets.set(`figures/${b.type}-${b.id}.png`, png);
    return figure(`figures/${b.type}-${b.id}.png`, caption, ctx, `% figures/${name} holds the vector original (\\usepackage{svg} + \\includesvg, or convert it to PDF)`);
  }
  ctx.flags.svg = true;
  return figure(`figures/${name}`, caption, ctx, '% SVG: compile with \\usepackage{svg} and \\includesvg, or convert the file to PDF/PNG first');
}

async function imageTex(d: ImageData, ctx: Ctx): Promise<string> {
  const ids: ID[] = [];
  if (d.fileId) ids.push(d.fileId);
  for (const f of d.fileIds ?? []) if (!ids.includes(f)) ids.push(f);
  const parts: string[] = [];
  for (const id of ids) {
    const f = await getFile(id).catch(() => undefined);
    if (!f) { parts.push(`% image ${id}: file not found`); continue; }
    const path = `figures/${id}.${fileExt(f)}`;
    ctx.assets.set(path, f.blob);
    parts.push(figure(path, (ids.length > 1 ? d.captions?.[id] : undefined) ?? d.caption ?? '', ctx));
  }
  if (!parts.length && d.caption) parts.push(`\\emph{${inline(d.caption, ctx)}}`);
  return parts.join('\n\n');
}

async function plotTex(b: Block<PlotData>, ctx: Ctx): Promise<string> {
  const d = b.data;
  try {
    if (typeof document !== 'undefined') {
      const { blockToPng } = await import('./index');
      const png = await blockToPng(ctx.page, b.id);
      if (png) {
        const path = `figures/plot-${b.id}.png`;
        ctx.assets.set(path, png);
        return figure(path, d.title ?? '', ctx);
      }
    }
  } catch { /* fall back to the data */ }
  const m = buildPlot(d, ctx.page, ctx.dec);
  if (!m.series.length) return `\\emph{Plot${d.title ? ': ' + esc(d.title) : ''}${d.mode === 'function' ? ` of $${splitFns(d.fn).join(';\\ ')}$` : ''}}`;
  const n = Math.max(...m.series.map((s) => s.pts.length));
  const cap = 60;
  const rows: string[] = [];
  for (let i = 0; i < Math.min(n, cap); i++) {
    const x = m.series[0].pts[i]?.x;
    rows.push([x != null && Number.isFinite(x) ? esc(m.rowsX?.[m.series[0].pts[i].i] ?? m.fmtX(x)) : '', ...m.series.map((s) => { const y = s.pts[i]?.y; return y != null && Number.isFinite(y) ? esc(fmtNum(y, 4)) : ''; })].join(' & ') + ' \\\\');
  }
  const head = [`\\textbf{${esc(m.xLabel || 'x')}}`, ...m.series.map((s) => `\\textbf{${esc(s.label)}}${s.unit ? ` (${esc(s.unit)})` : ''}`)].join(' & ');
  return `\\begin{center}\n\\textbf{${esc(d.title || 'Plot data')}}\\par\\smallskip\n\\begin{tabular}{@{}${'r'.repeat(m.series.length + 1)}@{}}\n\\toprule\n${head} \\\\\n\\midrule\n${rows.join('\n')}\n\\bottomrule\n\\end{tabular}${n > cap ? `\\par\\small first ${cap} of ${n} points` : ''}\n\\end{center}`;
}

function propertyTex(d: PropertyCardData, ctx: Ctx): string {
  const rows = d.props.map((p) => `\\texttt{${esc(`${d.name}.${p.key}`)}} & ${esc(p.label ?? '')} & ${esc(p.value)} \\\\`);
  const note = d.note ? `\\par\\small\\emph{${esc(d.note)}${d.reference ? ' --- ' + esc(d.reference) : ''}}` : '';
  return `\\begin{center}\n\\textbf{${esc(d.title)}} (\\texttt{${esc(d.name)}}, ${esc(d.category)})\\par\\smallskip\n\\begin{tabular}{@{}llr@{}}\n\\toprule\n\\textbf{Key} & \\textbf{Property} & \\textbf{Value} \\\\\n\\midrule\n${rows.join('\n')}\n\\bottomrule\n\\end{tabular}${note}\n\\end{center}`;
}

async function blockTex(b: Block, ctx: Ctx): Promise<string> {
  switch (b.type) {
    case 'text': {
      const d = b.data as TextData;
      const h = HEADINGS[d.variant];
      if (h) return `\\${h}{${inline(d.text, ctx)}}`;
      return prose(d.text, ctx);
    }
    case 'section': return `\\section{${esc((b.data as SectionData).title)}}`;
    case 'checklist': {
      const d = b.data as ChecklistData;
      const items = d.items.filter((it) => it.text.trim() || it.done).map((it) => {
        const meta = [it.owner, it.due].filter((x): x is string => !!x).map(esc).join(', ');
        return `  \\item[${it.done ? '$\\boxtimes$' : '$\\square$'}] ${inline(it.text, ctx)}${meta ? ` {\\small (${meta})}` : ''}`;
      });
      const sign = d.signoff ? `\n\\noindent\\emph{Signed off by ${esc(d.signoff.by)}, ${esc(isoDateTime(d.signoff.at))}}` : '';
      return items.length ? `\\begin{itemize}\n${items.join('\n')}\n\\end{itemize}${sign}` : sign.trim();
    }
    case 'callout': {
      const d = b.data as CalloutData;
      return `\\begin{quote}\\textbf{${esc(CALLOUT_LABEL[d.type] ?? 'Note')}${d.resolved ? ' (closed)' : ''}:} ${prose(d.text, ctx)}\\end{quote}`;
    }
    case 'code': {
      const d = b.data as CodeData;
      const lang = LST_LANG[(d.language ?? '').toLowerCase()];
      if (!lang) return `\\begin{verbatim}\n${d.code}\n\\end{verbatim}`;
      ctx.flags.code = true;
      return `\\begin{lstlisting}[language=${lang}]\n${d.code}\n\\end{lstlisting}`;
    }
    case 'quote': {
      const d = b.data as QuoteData;
      const src = d.sourceId ? useStore.getState().sources[d.sourceId] : undefined;
      const key = d.sourceId ? ctx.keys.get(d.sourceId) : undefined;
      const by = [src ? esc(src.title) : '', d.locator ? esc(d.locator) : ''].filter(Boolean).join(', ');
      const tail = by || key ? `\\\\\n\\hfill--- ${by}${key ? ` \\cite{${key}}` : ''}` : '';
      return `\\begin{quote}\n${prose(d.text, ctx)}${tail}\n\\end{quote}`;
    }
    case 'equation': {
      const d = b.data as EquationData;
      const note = d.label ? `% ${d.label}\n` : '';
      return d.numbered ? `${note}\\begin{equation}\\label{eq:${labelOf(b.id)}}\n  ${d.latex}\n\\end{equation}` : `${note}\\[\n  ${d.latex}\n\\]`;
    }
    case 'calc': return calcTex(b as Block<CalcData>, ctx);
    case 'table': case 'datalog': return tableTex(b.data as TableData, ctx);
    case 'plot': return plotTex(b as Block<PlotData>, ctx);
    case 'property': return propertyTex(b.data as PropertyCardData, ctx);
    case 'chemistry': {
      ctx.flags.chem = true;
      const lines = String((b.data as ChemistryData).text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
      return lines.length ? `\\begin{center}\n${lines.map((l) => `\\ce{${l}}`).join(' \\\\\n')}\n\\end{center}` : '';
    }
    case 'sketch': case 'diagram': return drawingTex(b as Block<SketchData | DiagramData>, ctx);
    case 'image': return imageTex(b.data as ImageData, ctx);
    case 'stamp': {
      const d = b.data as StampData;
      const what = d.kind === 'signature' ? `Signed: ${d.by ?? '---'}` : d.kind === 'place' && d.place ? `Place: ${d.place.label ?? `${d.place.lat.toFixed(5)}, ${d.place.lon.toFixed(5)}`}` : d.kind[0].toUpperCase() + d.kind.slice(1);
      return `\\noindent\\emph{${esc(what)} --- ${esc(isoDateTime(d.at))}}${d.text ? `\\par\n${prose(d.text, ctx)}` : ''}`;
    }
    case 'audio': {
      const d = b.data as AudioData;
      const dur = d.duration ? ` (${Math.floor(d.duration / 60)}:${String(Math.floor(d.duration % 60)).padStart(2, '0')})` : '';
      return `\\noindent\\emph{Voice memo${dur}}${d.caption ? ` --- ${inline(d.caption, ctx)}` : ''}`;
    }
    case 'file': {
      const d = b.data as FileData;
      return `\\noindent\\emph{Attached file: ${esc(d.name || 'file')}${d.size != null ? ` (${esc(fmtBytes(d.size))})` : ''}}`;
    }
    case 'mirror': {
      const d = b.data as MirrorData;
      if (!d.blockId || ctx.depth > 2) return '\\emph{(mirrored block)}';
      const own = ctx.page.blocks.find((x) => x.id === d.blockId);
      const hit = own ? { page: ctx.page, block: own } : findBlock(d.blockId);
      if (!hit) return '\\emph{(mirror of a missing block)}';
      const sub: Ctx = hit.page === ctx.page ? { ...ctx, depth: ctx.depth + 1 } : { ...ctx, page: hit.page, pc: safeEval(hit.page), depth: ctx.depth + 1 };
      const out = await blockTex(hit.block, sub);
      return hit.page === ctx.page ? out : `% mirrored from “${esc(hit.page.title)}”\n${out}`;
    }
  }
  return `% ${b.type} block`;
}

// ------------------------------------------------------------------ bibliography

function bibKeys(page: Page): Map<ID, string> {
  const used = new Set<string>();
  const keys = new Map<ID, string>();
  for (const r of pageReferences(page)) {
    const s = r.source;
    const words = (s?.title ?? '').match(/[A-Za-z]{4,}/g) ?? [];
    const lead = s?.authors ?? s?.publisher ?? s?.identifier;
    const sur = (lead ? lead.split(/[,;& ]/)[0] : words[0] ?? '').replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'src';
    let k = (s?.bibKey?.trim() || `${sur}${s?.year ?? ''}${((lead ? words[0] : words[1]) ?? '').toLowerCase()}`).replace(/[^A-Za-z0-9:_-]/g, '');
    const base = k;
    let n = 1;
    while (used.has(k)) k = `${base}${String.fromCharCode(96 + ++n)}`;
    used.add(k);
    keys.set(r.sourceId, k);
  }
  return keys;
}

// ------------------------------------------------------------------ document

/** Whole page as a LaTeX article. `standalone: false` returns only the body (for \input). */
export async function pageToLatex(page: Page, opts: { notebook?: Notebook; standalone?: boolean } = {}): Promise<LatexOut> {
  const s = useStore.getState();
  const nb = opts.notebook ?? s.notebooks[page.notebookId];
  const st = settings();
  const ctx: Ctx = {
    page, pc: safeEval(page), dec: st.decimal ?? '.', sig: page.sigFigs ?? st.sigFigs ?? 4, keys: bibKeys(page),
    assets: new Map(), svgs: null, flags: { chem: false, svg: false, code: false }, depth: 0
  };

  // Header fields and notebook properties.
  const fields: [string, string][] = [['Kind', kindName(page.kind)], ['Status', `${page.status}, rev. ${page.rev}`]];
  for (const [k, v] of Object.entries(page.header ?? {})) if (v) fields.push([k, v]);
  for (const [k, v] of Object.entries(page.props ?? {})) if (v && !k.startsWith('uninote.')) fields.push([nb?.properties?.find((p) => p.key === k)?.label ?? k, v]);
  if (page.tags.length) fields.push(['Tags', page.tags.map((t) => '#' + t).join(' ')]);
  const meta = `\\begin{tabular}{@{}ll@{}}\n${fields.map(([k, v]) => `\\textbf{${esc(k)}} & ${inline(v, ctx)} \\\\`).join('\n')}\n\\end{tabular}`;

  // Blocks; consecutive bullet / numbered items merge into one list.
  const parts: string[] = [];
  let list: { env: 'itemize' | 'enumerate'; items: string[] } | null = null;
  const flushList = () => { if (list) { parts.push(`\\begin{${list.env}}\n${list.items.join('\n')}\n\\end{${list.env}}`); list = null; } };
  for (const b of page.blocks) {
    const d = b.data as TextData;
    if (b.type === 'text' && (d.variant === 'bullet' || d.variant === 'numbered')) {
      const env = d.variant === 'bullet' ? 'itemize' : 'enumerate';
      if (!list || list.env !== env) { flushList(); list = { env, items: [] }; }
      list.items.push(`  \\item ${'  '.repeat(d.indent ?? 0)}${inline(d.text, ctx)}`);
      continue;
    }
    flushList();
    try {
      const t = await blockTex(b, ctx);
      if (t.trim()) parts.push(t);
    } catch (e) {
      console.warn('latex export failed for', b.type, e);
      parts.push(`% ${b.type} block could not be exported\n${esc(blockToText(b))}`);
    }
  }
  flushList();

  // Reference list from the page's citations.
  const refs = pageReferences(page);
  if (refs.length) {
    const width = String(refs.length).length;
    parts.push(`\\begin{thebibliography}{${'9'.repeat(width)}}\n${refs.map((r) => `\\bibitem{${ctx.keys.get(r.sourceId)}} ${esc(citationText(r.source))}${r.locators.length ? ` (${esc(r.locators.join('; '))})` : ''}`).join('\n')}\n\\end{thebibliography}`);
  }

  const body = [meta, ...parts].join('\n\n');
  if (opts.standalone === false) return { tex: body + '\n', assets: ctx.assets };

  const pre = [
    `% ${esc(page.title || 'Untitled')} — exported from UniNote on ${isoDate()}`,
    '\\documentclass[11pt,a4paper]{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage{textcomp}',
    '\\usepackage[margin=2cm]{geometry}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{siunitx}',
    '\\usepackage{booktabs}',
    '\\usepackage{graphicx}',
    '\\usepackage{xcolor}',
    '\\usepackage{soul}',
    '\\usepackage[normalem]{ulem}',
    ctx.flags.code ? '\\usepackage{listings}\n\\lstset{basicstyle=\\ttfamily\\small,breaklines=true,columns=fullflexible}' : '\\usepackage{verbatim}',
    ctx.flags.chem ? '\\usepackage[version=4]{mhchem}' : '',
    ctx.flags.svg ? '% \\usepackage{svg}  % drawings are SVG files: enable this (needs Inkscape) or convert them' : '',
    '\\usepackage[hidelinks]{hyperref}',
    '',
    `\\title{${esc(page.title || 'Untitled')}}`,
    `\\author{${esc(st.author || '')}}`,
    `\\date{${esc(isoDate(page.updatedAt || Date.now()))}}`,
    '',
    '\\begin{document}',
    '\\maketitle',
    ''
  ].filter((l) => l !== '').join('\n');
  return { tex: `${pre}\n\n${body}\n\n\\end{document}\n`, assets: ctx.assets };
}

/** Page → <slug>.tex, or a .zip of main.tex + figures/ when there are assets. */
export async function exportPageLatex(page: Page): Promise<void> {
  await flush();
  const p = useStore.getState().pages[page.id] ?? page;
  const { tex, assets } = await pageToLatex(p);
  if (!assets.size) {
    download(slug(p.title) + '.tex', tex, 'application/x-tex');
    toast('Exported LaTeX');
    return;
  }
  const zip = new JSZip();
  zip.file('main.tex', tex);
  for (const [path, data] of assets) zip.file(path, data);
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  download(`${slug(p.title)}-latex.zip`, blob, 'application/zip');
  toast(`Exported LaTeX with ${assets.size} figure file${assets.size === 1 ? '' : 's'}`);
}
