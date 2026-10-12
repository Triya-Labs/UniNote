// Print preview: the page laid out on real sheets (A4 / Letter / A3) with a title block on every sheet,
// "Sheet n of N", a revision table, status stamp and the reference list at the end. window.print() prints
// exactly these sheets (see print.css).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Eye, EyeOff, MessageSquare, ImagePlus, Trash2, ZoomIn, ZoomOut, Maximize, FileCode2, FileDown } from 'lucide-react';
import type { Block, Comment, Notebook, Page, Revision } from '../../types';
import { useStore, setUI, putPage, updateNotebook, getRevisions } from '../../store';
import { kindDef, kindName } from '../../kinds';
import { isoDate, isoDateTime } from '../../util/dates';
import { StaticBlock, numbering } from './StaticBlocks';
import { pageReferences, refListTitle } from './references';
import { TitleBlock, RevisionTable, ReferenceList, StatusStamp, revisionRows } from './sheet';
import './print.css';

export type Paper = 'A4' | 'Letter' | 'A3';
export const PAPER_MM: Record<Paper, [number, number]> = { A4: [210, 297], Letter: [215.9, 279.4], A3: [297, 420] };
export const mmToPx = (mm: number) => (mm * 96) / 25.4;

/** Height (mm) of the per-sheet title block and footer. */
const TBK_MM = 31;
const RUNHEAD_MM = 9;
const FOOT_MM = 7;
const GAP_MM = 4;

export function PrintView() {
  const pageId = useStore((s) => s.ui.printPageId);
  const page = useStore((s) => (pageId ? s.pages[pageId] : undefined));
  if (!pageId || !page) return null;
  return createPortal(<PrintPreview page={page} />, document.body);
}

interface UnitDef {
  key: string;
  node: ReactNode;
  keepWhole?: boolean;
  newSheet?: boolean;
  heading?: boolean;
}

interface Measure { h: number; atoms: [number, number][] }

interface Slot { key: string; from: number; to: number; full: boolean; scale?: number; cont?: boolean }

function PrintPreview({ page }: { page: Page }) {
  const nb = useStore((s) => s.notebooks[page.notebookId]) as Notebook | undefined;
  const sources = useStore((s) => s.sources);
  const conf = nb?.print ?? { paper: 'A4' as Paper, margins: 15 };
  const paper: Paper = (conf.paper as Paper) ?? 'A4';
  const margins = conf.margins ?? 15;
  const logo = conf.logo;
  const [comments, setComments] = useState(false);
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [fit, setFit] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const formal = !!kindDef(page.kind)?.printTitleBlock;

  useEffect(() => { getRevisions(page.id).then(setRevisions); }, [page.id, page.statusLog.length]);

  const setConf = (patch: Partial<NonNullable<Notebook['print']>>) => {
    if (nb) updateNotebook(nb.id, { print: { paper, margins, ...(logo ? { logo } : {}), ...patch } });
  };

  const close = useCallback(() => setUI({ printPageId: null }), []);

  const doPrint = useCallback(() => {
    const old = document.title;
    const no = page.header['Calc no.'] || page.header['Experiment no.'] || '';
    document.title = [no, page.title || 'Untitled', `Rev ${page.rev}`].filter(Boolean).join(' — ');
    const restore = () => { document.title = old; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1500);
  }, [page]);

  // Keyboard: Esc closes, Ctrl+P prints the prepared sheets.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); e.stopPropagation(); doPrint(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, doPrint]);

  // ---------------------------------------------------------------- geometry
  const [pw, ph] = PAPER_MM[paper];
  const contentWmm = pw - 2 * margins;
  const headMm = formal ? TBK_MM : RUNHEAD_MM;
  const contentHmm = ph - 2 * margins - headMm - FOOT_MM - 2 * GAP_MM;
  const contentW = mmToPx(contentWmm);
  const contentH = mmToPx(contentHmm);

  // ---------------------------------------------------------------- units
  const pp: Page = page; // live page (showWorking toggled via putPage)
  const refs = useMemo(() => pageReferences(page, sources), [page, sources]);
  const revRows = useMemo(() => revisionRows(page, revisions), [page, revisions]);
  const units: UnitDef[] = useMemo(() => {
    const { eq, list } = numbering(pp.blocks);
    const byBlock = new Map<string, Comment[]>();
    for (const c of pp.comments) if (c.blockId) byBlock.set(c.blockId, [...(byBlock.get(c.blockId) ?? []), c]);
    const out: UnitDef[] = [];
    out.push({ key: 'intro', node: <Intro page={pp} nb={nb} formal={formal} revRows={revRows} /> });
    pp.blocks.forEach((b: Block, i) => {
      const cs = comments ? byBlock.get(b.id) ?? [] : [];
      out.push({
        key: b.id,
        keepWhole: !!b.keepWhole || ['sketch', 'diagram', 'image', 'plot', 'equation', 'callout', 'stamp', 'property'].includes(b.type),
        newSheet: b.type === 'section' && !!b.data?.newSheet,
        heading: b.type === 'section' || (b.type === 'text' && /^h[1-6]$/.test(b.data?.variant)),
        node: (
          <>
            <div className={'sb-block ps-block' + (b.type === 'section' ? ' ps-section' : '')} data-type={b.type}>
              <StaticBlock block={b} page={pp} ctx={{ index: i, equationNumbers: eq, listNumber: list.get(b.id) }} print />
            </div>
            {cs.length > 0 && <PrintComments list={cs} />}
          </>
        )
      });
    });
    if (comments) {
      const pageLevel = pp.comments.filter((c) => !c.blockId);
      if (pageLevel.length) out.push({ key: 'page-comments', node: <div className="ps-pc"><h2>Review comments</h2><PrintComments list={pageLevel} /></div> });
    }
    if (refs.length) {
      out.push({ key: 'refs', node: <ReferenceList refs={refs} title={refListTitle(pp)} /> });
    }
    return out;
  }, [pp, nb, formal, revRows, comments, refs]);

  // ---------------------------------------------------------------- measure
  const measureRef = useRef<HTMLDivElement>(null);
  const [measures, setMeasures] = useState<Record<string, Measure>>({});
  const remeasure = useCallback(() => {
    const root = measureRef.current;
    if (!root) return;
    const out: Record<string, Measure> = {};
    root.querySelectorAll<HTMLElement>(':scope > [data-unit]').forEach((el) => {
      const r = el.getBoundingClientRect();
      const h = Math.ceil(el.offsetHeight);
      out[el.dataset.unit!] = { h, atoms: h > 120 ? collectAtoms(el, r.top) : [] };
    });
    setMeasures((prev) => (sameMeasures(prev, out) ? prev : out));
  }, []);

  useLayoutEffect(() => { remeasure(); }, [units, contentW, remeasure]);
  useEffect(() => {
    const root = measureRef.current;
    if (!root) return;
    let t: any;
    const ro = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(remeasure, 60); });
    root.querySelectorAll(':scope > [data-unit]').forEach((el) => ro.observe(el));
    const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(remeasure, 120); });
    mo.observe(root, { subtree: true, childList: true, attributes: true });
    // images and fonts settle late
    const late = setTimeout(remeasure, 600);
    document.fonts?.ready.then(() => remeasure());
    return () => { ro.disconnect(); mo.disconnect(); clearTimeout(t); clearTimeout(late); };
  }, [units, remeasure]);

  // ---------------------------------------------------------------- paginate
  const sheets = useMemo(() => paginate(units, measures, contentH), [units, measures, contentH]);

  // ---------------------------------------------------------------- zoom to fit
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFit(Math.min(1.1, Math.max(0.2, (el.clientWidth - 40) / mmToPx(pw)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [pw]);
  const z = zoom === 'fit' ? fit : zoom;

  const unitMap = useMemo(() => new Map(units.map((u) => [u.key, u])), [units]);
  const sheetStyle = { width: `${pw}mm`, height: `${ph - 0.25}mm`, padding: `${margins}mm` };

  return (
    <div className="pv-root" role="dialog" aria-modal="true" aria-label="Print preview">
      <style>{`@page { size: ${pw}mm ${ph}mm; margin: 0; }`}</style>
      <div className="pv-toolbar">
        <button className="btn icon" onClick={close} aria-label="Close print preview" title="Close (Esc)"><X size={17} /></button>
        <div className="pv-title">
          <b>Print preview</b>
          <span className="xs muted">{page.title || 'Untitled'} · {sheets.length} sheet{sheets.length === 1 ? '' : 's'}</span>
        </div>
        <span className="spacer" />
        <div className="pv-controls">
          <div className="seg" role="group" aria-label="Paper size">
            {(['A4', 'Letter', 'A3'] as Paper[]).map((p) => (
              <button key={p} aria-pressed={paper === p} onClick={() => setConf({ paper: p })}>{p}</button>
            ))}
          </div>
          <label className="pv-field" title="Margins">
            <span className="xs muted">Margins</span>
            <select className="select" value={margins} onChange={(e) => setConf({ margins: Number(e.target.value) })}>
              {[8, 10, 12, 15, 20, 25].map((m) => <option key={m} value={m}>{m} mm</option>)}
            </select>
          </label>
          <button className={'btn sm' + (page.showWorking ? ' active' : '')} aria-pressed={!!page.showWorking}
            onClick={() => putPage(page.id, { showWorking: !page.showWorking }, { touch: false })} title="Show the working in calculations">
            {page.showWorking ? <Eye size={14} /> : <EyeOff size={14} />} Working
          </button>
          <button className={'btn sm' + (comments ? ' active' : '')} aria-pressed={comments} onClick={() => setComments(!comments)} title="Include review comments">
            <MessageSquare size={14} /> Comments
          </button>
          <LogoButton logo={logo} onChange={(l) => setConf({ logo: l })} disabled={!nb} />
          <div className="pv-zoom hide-phone">
            <button className="btn icon sm" onClick={() => setZoom(Math.max(0.3, +(z - 0.1).toFixed(2)))} aria-label="Zoom out"><ZoomOut size={14} /></button>
            <button className="btn sm tnum" onClick={() => setZoom(zoom === 'fit' ? 1 : 'fit')} title="Fit / 100%">{zoom === 'fit' ? <Maximize size={13} /> : null}{Math.round(z * 100)}%</button>
            <button className="btn icon sm" onClick={() => setZoom(Math.min(2, +(z + 0.1).toFixed(2)))} aria-label="Zoom in"><ZoomIn size={14} /></button>
          </div>
        </div>
        <ExportButtons page={page} />
        <button className="btn primary" onClick={doPrint}><Printer size={15} /> Print<span className="hide-phone">&nbsp;/ Save as PDF</span></button>
      </div>

      <div className="pv-scroll" ref={scrollRef}>
        <div className="pv-sheets" style={{ zoom: z } as any}>
          {sheets.map((slots, si) => (
            <section key={si} className={'pv-sheet' + (formal ? ' formal' : '')} data-theme="paper" style={sheetStyle} aria-label={`Sheet ${si + 1} of ${sheets.length}`}>
              {formal ? (
                <TitleBlock page={page} notebook={nb} sheet={si + 1} sheets={sheets.length} logo={logo} />
              ) : (
                <div className="ps-runhead">
                  {logo && <img src={logo} alt="" className="ps-runlogo" />}
                  <span className="ps-runtitle">{page.title || 'Untitled'}</span>
                  <span className="spacer" />
                  <span className="muted">{nb?.icon} {nb?.title}</span>
                  {page.statusLog.length > 0 && <StatusStamp page={page} />}
                </div>
              )}
              <div className="ps-content" style={{ height: contentH, width: contentW }}>
                {slots.map((s) => {
                  const u = unitMap.get(s.key);
                  if (!u) return null;
                  if (s.full && !s.scale) return <div key={s.key} className="ps-unit">{u.node}</div>;
                  if (s.scale) {
                    const m = measures[s.key];
                    return (
                      <div key={s.key} className="ps-slice" style={{ height: (m?.h ?? 0) * s.scale }}>
                        <div style={{ width: contentW, transform: `scale(${s.scale})`, transformOrigin: 'top left' }}><div className="ps-unit">{u.node}</div></div>
                      </div>
                    );
                  }
                  return (
                    <div key={s.key + ':' + s.from} className={'ps-slice' + (s.cont ? ' cont' : '')} style={{ height: s.to - s.from }}>
                      <div style={{ transform: `translateY(${-s.from}px)` }}><div className="ps-unit">{u.node}</div></div>
                    </div>
                  );
                })}
              </div>
              <div className="ps-foot">
                <span>UniNote · {nb?.title ?? ''} · printed {isoDateTime(Date.now())}</span>
                <span className="spacer" />
                {page.status !== 'issued' && <span className="ps-uncontrolled">{page.status === 'draft' ? 'Draft — not for construction' : 'Uncontrolled copy'}</span>}
                <span className="ps-foot-sheet tnum">Sheet {si + 1} of {sheets.length}</span>
              </div>
            </section>
          ))}
        </div>
      </div>

      {/* Off-screen measuring column at the sheet's content width */}
      <div className="pv-measure" data-theme="paper" ref={measureRef} style={{ width: contentW }} aria-hidden>
        {units.map((u) => <div key={u.key} data-unit={u.key} className="ps-unit">{u.node}</div>)}
      </div>
    </div>
  );
}

function Intro({ page, nb, formal, revRows }: { page: Page; nb?: Notebook; formal: boolean; revRows: ReturnType<typeof revisionRows> }) {
  const known = formal ? ['project', 'subject', 'calc no.', 'by', 'date'] : [];
  const extra = Object.entries(page.header).filter(([k, v]) => v && !known.includes(k.toLowerCase()));
  return (
    <div className="ps-intro">
      <div className="ps-intro-head">
        <div>
          <div className="ps-kicker">{kindName(page.kind)}{nb && !nb.system ? ` · ${nb.title}` : ''}</div>
          <h1 className="ps-h1">{page.title || 'Untitled'}</h1>
        </div>
        {(formal || page.statusLog.length > 0) && <StatusStamp page={page} big />}
      </div>
      {extra.length > 0 && (
        <div className="ps-fields">
          {extra.map(([k, v]) => <div key={k} className="ps-fieldcell"><span className="tbk-label">{k}</span><span>{v}</span></div>)}
        </div>
      )}
      {page.tags.length > 0 && <div className="ps-tags">{page.tags.map((t) => <span key={t}>#{t}</span>)}</div>}
      {(formal || page.statusLog.length > 0) && <RevisionTable rows={revRows} />}
      {!formal && <div className="ps-dates xs">Created {isoDate(page.createdAt)} · Last edited {isoDateTime(page.updatedAt)}</div>}
    </div>
  );
}

function PrintComments({ list }: { list: Comment[] }) {
  return (
    <div className="ps-comments">
      {list.map((c) => (
        <div key={c.id} className={'ps-comment' + (c.resolved ? ' resolved' : '')}>
          <MessageSquare size={10} />
          <b>{c.author}</b>
          <span className="tnum">{isoDate(c.at)}</span>
          <span className="ps-comment-text">{c.text}</span>
          {c.resolved && <span className="ps-comment-res">resolved</span>}
          {c.replies?.map((r) => <div key={r.id} className="ps-reply"><b>{r.author}:</b> {r.text}</div>)}
        </div>
      ))}
    </div>
  );
}

function LogoButton({ logo, onChange, disabled }: { logo?: string; onChange: (l: string | undefined) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/*" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) onChange(await shrinkImage(f));
      }} />
      {logo ? (
        <span className="pv-logo">
          <img src={logo} alt="Logo" />
          <button className="btn icon sm" onClick={() => onChange(undefined)} aria-label="Remove logo" title="Remove logo"><Trash2 size={13} /></button>
        </span>
      ) : (
        <button className="btn sm" disabled={disabled} onClick={() => ref.current?.click()} title="Company logo for every sheet (saved on the notebook)"><ImagePlus size={14} /> Logo</button>
      )}
    </>
  );
}

function ExportButtons({ page }: { page: Page }) {
  const run = async (kind: 'html' | 'md') => {
    const m = await import('../export');
    if (kind === 'html') m.exportPageHtml(page); else m.exportPageMarkdown(page);
  };
  return (
    <div className="pv-export hide-phone">
      <button className="btn sm" onClick={() => run('html')} title="Single offline HTML file"><FileCode2 size={14} /> HTML</button>
      <button className="btn sm" onClick={() => run('md')} title="Markdown with attachments"><FileDown size={14} /> Markdown</button>
    </div>
  );
}

/** Downscale an image file to a compact PNG data URL. */
async function shrinkImage(f: File, maxW = 600, maxH = 240): Promise<string> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ------------------------------------------------------------------ pagination

const ATOM_TAGS = new Set(['svg', 'canvas', 'img', 'tr', 'video', 'audio', 'figure', 'li']);

/** Boxes that must not be cut through (lines, rows, images), relative to the unit's top. */
function collectAtoms(root: HTMLElement, top: number): [number, number][] {
  const out: [number, number][] = [];
  const walk = (el: Element) => {
    for (const c of Array.from(el.children)) {
      const tag = c.tagName.toLowerCase();
      const r = c.getBoundingClientRect();
      if (r.height <= 0) continue;
      const atomic = ATOM_TAGS.has(tag) || c.classList.contains('katex-display') || c.classList.contains('katex') || c.children.length === 0 || (c as HTMLElement).dataset?.keep != null;
      if (atomic) out.push([Math.floor(r.top - top), Math.ceil(r.bottom - top)]);
      else walk(c);
    }
  };
  walk(root);
  return out.sort((a, b) => a[0] - b[0]);
}

/** Largest y in (from, limit] that does not cut through an atom. */
function bestCut(m: Measure, from: number, limit: number): number | null {
  const cands = new Set<number>();
  for (const [t] of m.atoms) if (t > from + 24 && t <= limit) cands.add(t);
  const sorted = [...cands].sort((a, b) => b - a);
  for (const y of sorted) {
    if (!m.atoms.some(([t, b]) => t < y - 1 && b > y + 1)) return y;
  }
  return null;
}

function sameMeasures(a: Record<string, Measure>, b: Record<string, Measure>) {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of kb) {
    if (!a[k] || Math.abs(a[k].h - b[k].h) > 1 || a[k].atoms.length !== b[k].atoms.length) return false;
  }
  return true;
}

export function paginate(units: UnitDef[], measures: Record<string, Measure>, cap: number): Slot[][] {
  const sheets: Slot[][] = [[]];
  let used = 0;
  const newSheet = () => { sheets.push([]); used = 0; };
  const cur = () => sheets[sheets.length - 1];
  units.forEach((u, i) => {
    const m = measures[u.key] ?? { h: 0, atoms: [] };
    const h = m.h;
    if (u.newSheet && used > 0) newSheet();
    const room = cap - used;
    if (h <= room) {
      // keep headings with what follows
      const next = units[i + 1] && measures[units[i + 1].key];
      if (u.heading && next && used > 0 && h + Math.min(next.h, 64) > room) newSheet();
      cur().push({ key: u.key, from: 0, to: h, full: true });
      used += h;
      return;
    }
    if (u.keepWhole || h <= cap) {
      // Would fit on a fresh sheet (or must stay whole): split only long flowing blocks when lots of room is left.
      const canSplit = !u.keepWhole && h > 260 && room > cap * 0.3 && m.atoms.length > 3;
      if (!canSplit) {
        if (used > 0) newSheet();
        const scale = h > cap ? cap / h : undefined;
        cur().push({ key: u.key, from: 0, to: h, full: true, scale });
        used += scale ? cap : h;
        return;
      }
    }
    // Flowing block taller than the space left: slice it at clean line/row boundaries.
    let from = 0;
    let guard = 0;
    while (h - from > cap - used && guard++ < 200) {
      const limit = from + (cap - used);
      let cut = bestCut(m, from, limit);
      if (cut == null) {
        if (used > 0) { newSheet(); continue; }
        cut = limit; // nothing clean on a whole sheet: hard cut
      }
      cur().push({ key: u.key, from, to: cut, full: false, cont: true });
      from = cut;
      newSheet();
    }
    cur().push({ key: u.key, from, to: h, full: from === 0 });
    used += h - from;
  });
  if (sheets.length > 1 && !sheets[sheets.length - 1].length) sheets.pop();
  return sheets;
}
