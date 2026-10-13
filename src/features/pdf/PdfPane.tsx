import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  X, ZoomIn, ZoomOut, MoveHorizontal, Search, ChevronUp, ChevronDown, TextSelect, Highlighter, Crop, Library, Quote,
  FileWarning, Download, Loader2, Copy, ArrowRight, Trash2, BookOpenText, PenLine
} from 'lucide-react';
import type { FileRec, InkStroke, Source } from '../../types';
import { useStore, setUI, getFile, addSource, updateSource, putFile, toast, openPage, navigate } from '../../store';
import { db } from '../../db';
import { InkSurface } from '../ink/InkSurface';
import { penWake, isReplayedPointerDown } from '../ink/penStore';
import {
  inkDesignSize, inkUnit, fracRectToInk, capRenderScale, strokesInRect, drawStrokesOnCanvas, inkColorResolver,
  compactInk, inkIsEmpty, pdfInkKey, MAX_THUMB_EDGE
} from './pdfInk';
import { uid } from '../../util/id';
import { clamp, download } from '../../util/misc';
import { Menu } from '../../ui/Popover';
import { openPdfFile, ensureFileText, pdfLib, guessPdfMeta } from './pdfjs';
import { addFigure, addQuote, excerptTarget, tidyPdfText } from './excerpt';
import { sourceForFile } from '../sources/citations';
import { shortLabel } from '../sources/model';
import './pdf.css';

type Mode = 'select' | 'excerpt' | 'clip';
type HL = NonNullable<Source['highlights']>[number];
type Ink = Record<number, InkStroke[]>;
const INK_SAVE_MS = 400;
const GAP = 14; // px between pages
const PAD = 16; // px around pages

/** The built-in PDF reader, shown in the split pane beside a page. */
export function PdfPane({ fileId, page, sourceId }: { fileId: string; page?: number; sourceId?: string }) {
  const split = useStore((s) => s.ui.split); // identity changes on every "open at page" request
  const src = useStore((s) => (sourceId && s.sources[sourceId]) || sourceForFile(fileId, s)) as Source | undefined;
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [rec, setRec] = useState<FileRec | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [boxW, setBoxW] = useState(0);
  const [cur, setCur] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [mode, setMode] = useState<Mode>('select');
  const [texts, setTexts] = useState<string[] | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hitIdx, setHitIdx] = useState(0);
  const [sel, setSel] = useState<null | { text: string; x: number; y: number; parts: { page: number; rects: number[][] }[] }>(null);
  const [hlMenu, setHlMenu] = useState<null | { anchor: HTMLElement; h: HL }>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const pending = useRef<number | null>(page ?? null);
  const penActive = useStore((s) => s.ui.penActive);
  const canWriteInk = useStore((s) => !s.ui.locked);
  // Ink over the pages: page number → strokes in page-relative units (PDF_INK_W wide). Kept here while the pane is
  // open; saved (debounced) on the Library source when there is one, else in db.meta under pdfink:<fileId>.
  const [inkOn, setInkOn] = useState(false);
  const [ink, setInk] = useState<Ink>({});
  const inkRef = useRef<Ink>({});
  const inkLoaded = useRef(false);
  const inkTimer = useRef<any>(null);
  const inkActive = inkOn && mode !== 'clip';

  // ---------------------------------------------------------------- load
  useEffect(() => {
    let dead = false;
    setDoc(null); setErr(null); setSizes([]); setTexts(null);
    getFile(fileId).then((r) => !dead && setRec(r ?? null));
    openPdfFile(fileId)
      .then(async (d) => {
        if (dead) return;
        const p1 = await d.getPage(1);
        const v = p1.getViewport({ scale: 1 });
        if (dead) return;
        setSizes(Array.from({ length: d.numPages }, () => ({ w: v.width, h: v.height })));
        setDoc(d);
        // Refine sizes of pages that differ (landscape inserts etc.).
        for (let i = 2; i <= d.numPages && i <= 400; i++) {
          const pg = await d.getPage(i);
          const vv = pg.getViewport({ scale: 1 });
          if (dead) return;
          if (Math.abs(vv.width - v.width) > 1 || Math.abs(vv.height - v.height) > 1) {
            setSizes((s) => s.map((x, k) => (k === i - 1 ? { w: vv.width, h: vv.height } : x)));
          }
        }
        // Text for search, stored once on the file (FileRec.text).
        ensureFileText(fileId, d).then((t) => !dead && setTexts(t)).catch(() => {});
      })
      .catch((e) => !dead && setErr(e?.message || 'This PDF could not be opened.'));
    return () => { dead = true; };
  }, [fileId]);

  // Remember where reading stopped.
  useEffect(() => {
    if (!src || !doc) return;
    const t = setTimeout(() => { if (src.lastPage !== cur) updateSource(src.id, { lastPage: cur }); }, 1500);
    return () => clearTimeout(t);
  }, [cur, src?.id, doc]);

  // ---------------------------------------------------------------- ink persistence
  const saveInk = useCallback(() => {
    clearTimeout(inkTimer.current); inkTimer.current = null;
    if (!inkLoaded.current) return;
    const value = compactInk(inkRef.current);
    const st = useStore.getState();
    const s = (sourceId && st.sources[sourceId]) || sourceForFile(fileId, st);
    if (s) updateSource(s.id, { ink: value });
    else db.meta.put({ key: pdfInkKey(fileId), value }).catch(() => {});
  }, [fileId, sourceId]);

  useEffect(() => {
    let dead = false;
    inkLoaded.current = false;
    inkRef.current = {}; setInk({}); setInkOn(false);
    (async () => {
      const st = useStore.getState();
      const s = (sourceId && st.sources[sourceId]) || sourceForFile(fileId, st);
      let loaded: Ink | undefined = s?.ink && !inkIsEmpty(s.ink) ? s.ink : undefined;
      if (!loaded) {
        try { loaded = (await db.meta.get(pdfInkKey(fileId)))?.value as Ink | undefined; } catch { loaded = undefined; }
      }
      if (dead) return;
      inkRef.current = loaded ?? {};
      setInk(inkRef.current);
      inkLoaded.current = true;
    })();
    return () => { dead = true; if (inkTimer.current) saveInk(); };
  }, [fileId]); // eslint-disable-line

  // A source created later (first excerpt / clip) takes the ink over from db.meta.
  useEffect(() => { if (inkLoaded.current && src?.id && !inkIsEmpty(inkRef.current) && inkIsEmpty(src.ink)) saveInk(); }, [src?.id]); // eslint-disable-line

  const setPageInk = useCallback((n: number, strokes: InkStroke[]) => {
    inkRef.current = { ...inkRef.current, [n]: strokes };
    setInk(inkRef.current);
    clearTimeout(inkTimer.current);
    inkTimer.current = setTimeout(saveInk, INK_SAVE_MS);
  }, [saveInk]);

  // The Ink toggle opens the palette (colours, eraser, lasso, undo live there); closing the palette ends inking.
  const toggleInk = (on = !inkOn) => {
    setInkOn(on);
    if (on) { if (mode === 'clip') setMode('select'); if (!penActive) setUI({ penActive: true }); }
  };
  const wasPenActive = useRef(penActive);
  useEffect(() => { if (wasPenActive.current && !penActive) setInkOn(false); wasPenActive.current = penActive; }, [penActive]);

  // A pen touching a page draws, with no mode to enter first: wake the page's ink layer and keep the first stroke.
  const onPagesPointerDownCapture = (e: React.PointerEvent) => {
    if (e.pointerType !== 'pen' || inkActive || !canWriteInk || mode === 'clip' || isReplayedPointerDown(e.nativeEvent)) return;
    const host = (e.target as Element).closest<HTMLElement>('.pdf-page');
    if (!host) return;
    penWake(e.nativeEvent, host, () => toggleInk(true));
  };
  // iPad: a stylus touching a page must not scroll it (the ink layer takes over).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ts = (e: TouchEvent) => {
      const t: any = e.touches[0];
      if (t && t.touchType === 'stylus' && canWriteInk && mode !== 'clip' && (e.target as Element).closest('.pdf-page')) e.preventDefault();
    };
    el.addEventListener('touchstart', ts, { passive: false });
    return () => el.removeEventListener('touchstart', ts);
  }, [doc, mode, canWriteInk]);

  // ---------------------------------------------------------------- geometry
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, [doc]);

  const maxW = useMemo(() => Math.max(1, ...sizes.map((s) => s.w)), [sizes]);
  const fitScale = boxW ? clamp((boxW - PAD * 2) / maxW, 0.25, 4) : 1;
  const scale = zoom === 'fit' ? fitScale : zoom;
  const offsets = useMemo(() => {
    const o: number[] = [];
    let y = PAD;
    for (const s of sizes) { o.push(y); y += s.h * scale + GAP; }
    o.push(y);
    return o;
  }, [sizes, scale]);

  const goTo = useCallback((n: number, smooth = false) => {
    const el = scroller.current;
    if (!el || !offsets.length) return;
    const k = clamp(n, 1, sizes.length);
    el.scrollTo({ top: offsets[k - 1] - 8, behavior: smooth ? 'smooth' : 'auto' });
    setCur(k); setPageInput(String(k));
  }, [offsets, sizes.length]);

  // Jump when asked (chip "Open PDF at p. N" → new split object), once the document is laid out.
  useEffect(() => { pending.current = (split as any)?.page ?? page ?? src?.lastPage ?? null; }, [split]);
  useEffect(() => {
    if (!doc || !boxW || pending.current == null) return;
    const n = pending.current;
    pending.current = null;
    requestAnimationFrame(() => goTo(n));
  }, [doc, boxW, split, goTo]);

  // Keep the reading position when zooming.
  const prevScale = useRef(scale);
  useEffect(() => {
    const el = scroller.current;
    if (!el || prevScale.current === scale) return;
    const ratio = scale / prevScale.current;
    prevScale.current = scale;
    el.scrollTop = el.scrollTop * ratio;
  }, [scale]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const y = el.scrollTop + el.clientHeight * 0.35;
    let k = 1;
    while (k < offsets.length - 1 && offsets[k] <= y) k++;
    if (k !== cur) { setCur(k); setPageInput(String(k)); }
    if (sel) setSel(null);
  };

  // ---------------------------------------------------------------- find
  const hits = useMemo(() => {
    const out: { page: number }[] = [];
    const needle = q.trim().toLowerCase();
    if (!needle || !texts) return out;
    texts.forEach((t, i) => {
      const hay = t.toLowerCase().replace(/\s+/g, ' ');
      let at = hay.indexOf(needle);
      while (at >= 0) { out.push({ page: i + 1 }); at = hay.indexOf(needle, at + needle.length); }
    });
    return out;
  }, [q, texts]);
  useEffect(() => { setHitIdx(0); if (hits.length && hits[0].page !== cur) goTo(hits[0].page); }, [hits]);
  const stepHit = (d: number) => {
    if (!hits.length) return;
    const i = (hitIdx + d + hits.length) % hits.length;
    if (hits[i].page !== hits[hitIdx]?.page) goTo(hits[i].page);
    setHitIdx(i);
  };

  // ---------------------------------------------------------------- source & excerpts
  const ensureSource = async (): Promise<Source> => {
    const st = useStore.getState();
    const existing = (sourceId && st.sources[sourceId]) || sourceForFile(fileId, st);
    if (existing) return existing;
    const r = rec ?? (await getFile(fileId));
    const g = r ? await guessPdfMeta(r.blob, r.name) : { title: 'PDF document', pages: 0 } as any;
    const id = addSource({ kind: 'document', docType: 'paper', title: g.title || r?.name || 'PDF document', authors: g.authors, year: g.year, doi: g.doi, fileId });
    toast(`Added “${g.title || r?.name}” to the Library`, { action: { label: 'Review', run: () => navigate({ name: 'library', sourceId: id }) } });
    setUI((u) => (u.split && u.split.kind === 'pdf' && u.split.fileId === fileId ? { split: { ...u.split, sourceId: id } } : {}));
    return useStore.getState().sources[id];
  };

  const makeExcerpt = async (s = sel) => {
    if (!s || !s.text) return;
    const target = excerptTarget();
    if (!target) return;
    const source = await ensureSource();
    const pages = s.parts.map((p) => p.page);
    const a = Math.min(...pages), b = Math.max(...pages);
    const locator = a === b ? `p. ${a}` : `pp. ${a}–${b}`;
    const blockId = addQuote(target, s.text, source.id, locator);
    const fresh = useStore.getState().sources[source.id];
    const hl: HL[] = s.parts.map((p) => ({ id: uid(), page: p.page, rects: p.rects, text: s.text, at: Date.now(), blockId: blockId ?? undefined, pageId: target }));
    updateSource(source.id, { highlights: [...(fresh?.highlights ?? []), ...hl] });
    window.getSelection()?.removeAllRanges();
    setSel(null);
    const title = useStore.getState().pages[target]?.title || 'Untitled';
    toast(`Excerpt added to “${title}” · ${locator}`);
  };

  const readSelection = (): typeof sel => {
    const s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount || !scroller.current) return null;
    const range = s.getRangeAt(0);
    if (!scroller.current.contains(range.commonAncestorContainer)) return null;
    const text = tidyPdfText(s.toString());
    if (!text) return null;
    const pageEls = [...scroller.current.querySelectorAll<HTMLElement>('.pdf-page')];
    const parts = new Map<number, number[][]>();
    let last: DOMRect | null = null;
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const pe = pageEls.find((p) => { const b = p.getBoundingClientRect(); return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom; });
      if (!pe) continue;
      const b = pe.getBoundingClientRect();
      const n = Number(pe.dataset.page);
      if (!parts.has(n)) parts.set(n, []);
      parts.get(n)!.push([(r.left - b.left) / b.width, (r.top - b.top) / b.height, r.width / b.width, r.height / b.height].map((v) => Math.round(v * 10000) / 10000));
      last = r;
    }
    if (!parts.size || !last) return null;
    return { text, x: last.right, y: last.bottom, parts: [...parts].map(([page, rects]) => ({ page, rects: mergeRects(rects) })) };
  };

  // Show the floating "Excerpt" button when a selection ends (mouse, pen or touch).
  useEffect(() => {
    let t: any;
    const check = (auto: boolean) => {
      const s = readSelection();
      if (!s) { setSel(null); return; }
      if (auto && mode === 'excerpt') makeExcerpt(s);
      else setSel(s);
    };
    const up = (e: PointerEvent) => {
      if (!scroller.current?.contains(e.target as Node)) return;
      clearTimeout(t); t = setTimeout(() => check(true), 10);
    };
    const selChange = () => { clearTimeout(t); t = setTimeout(() => check(false), 450); };
    window.addEventListener('pointerup', up);
    document.addEventListener('selectionchange', selChange);
    return () => { clearTimeout(t); window.removeEventListener('pointerup', up); document.removeEventListener('selectionchange', selChange); };
  });

  // ---------------------------------------------------------------- clip a figure
  const clip = async (n: number, r: number[]) => {
    if (!doc) return;
    const target = excerptTarget();
    if (!target) return;
    try {
      const pg = await doc.getPage(n);
      const base = pg.getViewport({ scale: 1 });
      let s = Math.max(2, scale * 2);
      s = capRenderScale(s, 1, base.width, base.height, { maxEdge: MAX_THUMB_EDGE });
      const vp = pg.getViewport({ scale: s });
      const full = document.createElement('canvas');
      full.width = Math.ceil(vp.width); full.height = Math.ceil(vp.height);
      const fctx = full.getContext('2d')!;
      fctx.fillStyle = '#fff'; fctx.fillRect(0, 0, full.width, full.height);
      await pg.render({ canvasContext: fctx, viewport: vp }).promise;
      // Ink that lies inside the clipped rectangle goes into the figure.
      const design = inkDesignSize(base.width, base.height);
      const inked = strokesInRect(inkRef.current[n] ?? [], fracRectToInk(r, design));
      if (inked.length) drawStrokesOnCanvas(fctx, inked, full.width, full.height, design, inkColorResolver(scroller.current?.querySelector('.pdf-ink') ?? scroller.current));
      const [x, y, w, h] = [r[0] * full.width, r[1] * full.height, r[2] * full.width, r[3] * full.height].map(Math.round);
      const out = document.createElement('canvas');
      out.width = Math.max(1, w); out.height = Math.max(1, h);
      out.getContext('2d')!.drawImage(full, x, y, w, h, 0, 0, w, h);
      const blob: Blob = await new Promise((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error('PNG failed'))), 'image/png'));
      const source = await ensureSource();
      const fid = await putFile(blob, `figure-p${n}.png`);
      const locator = `p. ${n}`;
      const blockId = addFigure(target, fid, `Fig. from ${shortLabel(source)}, ${locator}`, source.id, locator);
      const fresh = useStore.getState().sources[source.id];
      updateSource(source.id, { highlights: [...(fresh?.highlights ?? []), { id: uid(), page: n, rects: [r], text: '', at: Date.now(), blockId: blockId ?? undefined, pageId: target }] });
      toast(`Figure added to “${useStore.getState().pages[target]?.title || 'Untitled'}” · ${locator}`);
    } catch (e: any) {
      toast('Could not clip that region: ' + (e?.message ?? e), { tone: 'err' });
    }
  };

  // ---------------------------------------------------------------- keys
  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const typing = (e.target as HTMLElement).closest('input,textarea');
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); setFindOpen(true); setTimeout(() => findRef.current?.select(), 20); }
    else if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.2); }
    else if (mod && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.2); }
    else if (mod && e.key === '0') { e.preventDefault(); setZoom('fit'); }
    else if (!typing && !mod && (e.key === 'ArrowRight' || e.key === 'PageDown') && e.altKey) { e.preventDefault(); goTo(cur + 1, true); }
    else if (!typing && !mod && (e.key === 'ArrowLeft' || e.key === 'PageUp') && e.altKey) { e.preventDefault(); goTo(cur - 1, true); }
    else if (e.key === 'Escape') {
      if (sel) { setSel(null); window.getSelection()?.removeAllRanges(); e.stopPropagation(); }
      else if (findOpen) { setFindOpen(false); setQ(''); e.stopPropagation(); }
      else if (mode !== 'select') { setMode('select'); e.stopPropagation(); }
      else if (inkOn) { setInkOn(false); e.stopPropagation(); }
    }
  };
  const zoomBy = (f: number) => setZoom((z) => clamp(Math.round((z === 'fit' ? fitScale : z) * f * 100) / 100, 0.3, 5));
  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  };

  const name = src?.title || rec?.name || 'PDF';
  const highlights = src?.highlights ?? [];
  const n = sizes.length;
  const findQ = findOpen ? q.trim() : '';

  return (
    <div className="pdf-pane" tabIndex={-1} onKeyDown={onKey} data-mode={mode} data-ink={inkActive ? 'on' : undefined}>
      <div className="pdf-bar" role="toolbar" aria-label="PDF reader">
        <button className="btn icon sm" onClick={() => setUI({ split: null })} aria-label="Close reader" title="Close reader"><X size={16} /></button>
        <div className="pdf-title" title={name}>
          <BookOpenText size={14} />
          <span className="ellipsis">{name}</span>
        </div>
        <span className="spacer" />
        <div className="pdf-pager" title="Page">
          <input
            className="input bare tnum"
            value={pageInput}
            aria-label="Page number"
            inputMode="numeric"
            onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => { if (e.key === 'Enter') { goTo(Number(pageInput) || 1); (e.target as HTMLInputElement).blur(); } }}
            onBlur={() => setPageInput(String(cur))}
            style={{ width: `${Math.max(2, String(n).length) + 1}ch` }}
          />
          <span className="muted tnum">/ {n || '–'}</span>
        </div>
        <div className="pdf-zoom">
          <button className="btn icon sm" onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out" title="Zoom out (Ctrl −)"><ZoomOut size={15} /></button>
          <button className="btn sm pdf-zoom-val tnum" onClick={() => setZoom('fit')} title="Fit width (Ctrl 0)" aria-pressed={zoom === 'fit'}>
            {zoom === 'fit' ? <MoveHorizontal size={14} /> : null}{Math.round(scale * 100)}%
          </button>
          <button className="btn icon sm" onClick={() => zoomBy(1.2)} aria-label="Zoom in" title="Zoom in (Ctrl +)"><ZoomIn size={15} /></button>
        </div>
        <button className="btn icon sm" aria-pressed={findOpen} onClick={() => { setFindOpen((f) => !f); setTimeout(() => findRef.current?.focus(), 20); }} aria-label="Find in document" title="Find (Ctrl F)"><Search size={15} /></button>
        <div className="seg pdf-modes" role="group" aria-label="Tool">
          <button aria-pressed={mode === 'select'} onClick={() => setMode('select')} title="Select text — an Excerpt button appears"><TextSelect size={14} /><span className="pdf-ml">Select</span></button>
          <button aria-pressed={mode === 'excerpt'} onClick={() => setMode('excerpt')} title="Highlighter — every selection becomes an excerpt"><Highlighter size={14} /><span className="pdf-ml">Excerpt</span></button>
          <button aria-pressed={mode === 'clip'} onClick={() => setMode('clip')} title="Clip — box a figure to add it as an image"><Crop size={14} /><span className="pdf-ml">Clip</span></button>
        </div>
        <button
          className="btn sm pdf-ink-btn"
          aria-pressed={inkOn}
          disabled={!canWriteInk}
          onClick={() => toggleInk()}
          title={inkOn ? 'Ink is on — strokes stay with this PDF page (Esc to stop)' : 'Ink — draw over the pages with the pen palette. A stylus draws without turning this on.'}
          aria-label="Ink over the PDF"
        >
          <PenLine size={14} /><span className="pdf-ml">Ink</span>
        </button>
        {src && <button className="btn icon sm" onClick={() => navigate({ name: 'library', sourceId: src.id })} aria-label="Open in Library" title="Open in Library"><Library size={15} /></button>}
      </div>

      {findOpen && (
        <div className="pdf-find">
          <Search size={14} className="muted" />
          <input
            ref={findRef}
            className="input bare"
            placeholder={texts ? 'Find in document…' : 'Reading the text…'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); stepHit(e.shiftKey ? -1 : 1); } }}
            aria-label="Find in document"
          />
          <span className="xs muted tnum pdf-find-count" aria-live="polite">
            {q.trim() ? (hits.length ? `${hitIdx + 1} of ${hits.length}` : 'No matches') : ''}
          </span>
          <button className="btn icon sm" onClick={() => stepHit(-1)} disabled={!hits.length} aria-label="Previous match"><ChevronUp size={15} /></button>
          <button className="btn icon sm" onClick={() => stepHit(1)} disabled={!hits.length} aria-label="Next match"><ChevronDown size={15} /></button>
          <button className="btn icon sm" onClick={() => { setFindOpen(false); setQ(''); }} aria-label="Close find"><X size={14} /></button>
        </div>
      )}

      {mode === 'select' && inkActive && (
        <div className="pdf-hint">
          <PenLine size={13} /> Drawing on the PDF — ink stays with this page and comes along when you clip a figure.
          <button className="btn sm" onClick={() => setInkOn(false)}>Done</button>
        </div>
      )}
      {mode !== 'select' && (
        <div className="pdf-hint">
          {mode === 'excerpt' ? <><Highlighter size={13} /> Select a passage — it lands as an excerpt on the page beside.</> : <><Crop size={13} /> Drag a box around a figure — it lands as an image with its source.</>}
          <button className="btn sm" onClick={() => setMode('select')}>Done</button>
        </div>
      )}

      <div className="pdf-scroll" ref={scroller} onScroll={onScroll} onWheel={onWheel}>
        {err ? (
          <div className="pdf-state">
            <FileWarning size={28} />
            <div className="serif" style={{ fontSize: 18 }}>This PDF could not be opened</div>
            <div className="small muted">{err}</div>
            {rec && <button className="btn outline sm" onClick={() => download(rec.name, rec.blob)}><Download size={14} /> Download the file</button>}
          </div>
        ) : !doc ? (
          <div className="pdf-state"><Loader2 size={22} className="spin" /> <span className="small muted">Opening {rec?.name ?? 'PDF'}…</span></div>
        ) : (
          <div className="pdf-pages" style={{ height: offsets[offsets.length - 1] + PAD, width: maxW * scale + PAD * 2 }} onPointerDownCapture={onPagesPointerDownCapture}>
            {sizes.map((s, i) => (
              <PdfPage
                key={i}
                doc={doc}
                n={i + 1}
                top={offsets[i]}
                w={s.w * scale}
                h={s.h * scale}
                pageW={s.w}
                pageH={s.h}
                scale={scale}
                fileId={fileId}
                inkActive={inkActive}
                inkEditable={canWriteInk}
                ink={ink[i + 1]}
                onInk={setPageInk}
                root={scroller.current}
                findQ={findQ}
                current={findQ && hits[hitIdx]?.page === i + 1 ? hits.slice(0, hitIdx).filter((x) => x.page === i + 1).length : -1}
                mode={mode}
                highlights={highlights}
                onClip={clip}
                onHl={(anchor, h) => setHlMenu({ anchor, h })}
              />
            ))}
          </div>
        )}
      </div>

      {sel && mode !== 'clip' && (
        <div className="pdf-selpop" style={{ left: clamp(sel.x - 70, 8, window.innerWidth - 220), top: clamp(sel.y + 8, 8, window.innerHeight - 60) }} onPointerDown={(e) => e.preventDefault()}>
          <button className="btn primary sm" onClick={() => makeExcerpt()}><Quote size={14} /> Excerpt</button>
          <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(sel.text); toast('Copied'); setSel(null); }} aria-label="Copy text"><Copy size={14} /></button>
        </div>
      )}

      {hlMenu && (
        <Menu
          anchor={hlMenu.anchor}
          onClose={() => setHlMenu(null)}
          items={[
            { heading: hlMenu.h.text ? `“${hlMenu.h.text.slice(0, 48)}${hlMenu.h.text.length > 48 ? '…' : ''}”` : `Figure clip · p. ${hlMenu.h.page}` },
            ...(hlMenu.h.pageId && useStore.getState().pages[hlMenu.h.pageId]
              ? [{ label: 'Go to the excerpt', icon: ArrowRight, sub: useStore.getState().pages[hlMenu.h.pageId]?.title, onSelect: () => openPage(hlMenu.h.pageId!, hlMenu.h.blockId) }]
              : []),
            { label: 'Remove highlight', icon: Trash2, danger: true, onSelect: () => src && updateSource(src.id, { highlights: (src.highlights ?? []).filter((x) => x.id !== hlMenu.h.id) }) }
          ]}
        />
      )}
    </div>
  );
}

/** Merge rects on the same line that touch, so a highlight is a few clean bars rather than many fragments. */
function mergeRects(rects: number[][]): number[][] {
  const sorted = rects.slice().sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out: number[][] = [];
  for (const r of sorted) {
    const l = out[out.length - 1];
    if (l && Math.abs(l[1] - r[1]) < l[3] * 0.5 && r[0] <= l[0] + l[2] + 0.01) {
      const x2 = Math.max(l[0] + l[2], r[0] + r[2]);
      const y2 = Math.max(l[1] + l[3], r[1] + r[3]);
      l[1] = Math.min(l[1], r[1]);
      l[2] = x2 - l[0];
      l[3] = y2 - l[1];
    } else out.push(r.slice());
  }
  return out.map((r) => r.map((v) => Math.round(v * 10000) / 10000));
}

// ------------------------------------------------------------------ one page

interface PageProps {
  doc: PDFDocumentProxy;
  n: number;
  top: number;
  w: number;
  h: number;
  /** Page size at scale 1 (points). */
  pageW: number;
  pageH: number;
  scale: number;
  fileId: string;
  /** The ink layer takes pen / mouse input. */
  inkActive: boolean;
  inkEditable: boolean;
  ink?: InkStroke[];
  onInk: (n: number, strokes: InkStroke[]) => void;
  root: HTMLElement | null;
  findQ: string;
  /** Index of the current find match on this page, or -1. */
  current: number;
  mode: Mode;
  highlights: HL[];
  onClip: (n: number, rect: number[]) => void;
  onHl: (anchor: HTMLElement, h: HL) => void;
}

const EMPTY_INK: InkStroke[] = [];

const PdfPage = memo(function PdfPage({ doc, n, top, w, h, pageW, pageH, scale, fileId, inkActive, inkEditable, ink = EMPTY_INK, onInk, root, findQ, current, mode, highlights, onClip, onHl }: PageProps) {
  const ref = useRef<HTMLDivElement>(null);
  const canvasBox = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(0); // bumps when the text layer is rebuilt
  const [drag, setDrag] = useState<null | { x0: number; y0: number; x1: number; y1: number }>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root, rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near) {
      canvasBox.current?.replaceChildren();
      textRef.current?.replaceChildren();
      return;
    }
    let dead = false;
    let task: RenderTask | null = null;
    let tl: any = null;
    let canvas: HTMLCanvasElement | null = null;
    (async () => {
      const page = await doc.getPage(n);
      if (dead) return;
      const vp = page.getViewport({ scale });
      const base = page.getViewport({ scale: 1 });
      // Device pixels per CSS px, capped so the canvas never exceeds the pixel budget (iOS Safari refuses it).
      const dprWant = Math.min(window.devicePixelRatio || 1, 2.5);
      const dpr = capRenderScale(scale, dprWant, base.width, base.height) / scale;
      canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = vp.width + 'px';
      canvas.style.height = vp.height + 'px';
      const ctx = canvas.getContext('2d', { alpha: false })!;
      task = page.render({ canvasContext: ctx, viewport: vp, transform: Math.abs(dpr - 1) > 1e-6 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      await task.promise;
      if (dead) return;
      canvasBox.current?.replaceChildren(canvas); // swap only when ready: no flash while zooming
      const lib = await pdfLib();
      if (dead || !textRef.current) return;
      const holder = document.createElement('div');
      holder.className = 'textLayer';
      tl = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: holder, viewport: vp });
      await tl.render();
      if (dead) return;
      const end = document.createElement('div');
      end.className = 'endOfContent';
      holder.append(end);
      textRef.current.replaceChildren(holder);
      setReady((r) => r + 1);
    })().catch((e) => { if (!/Cancel|Abort/.test(e?.name ?? '')) console.warn('pdf page', n, e); });
    return () => {
      dead = true; task?.cancel(); tl?.cancel?.();
      // Release the bitmap at once (a detached canvas keeps its backing store until GC, which Safari delays).
      if (canvas) { canvas.width = 0; canvas.height = 0; }
    };
  }, [near, scale, doc, n]);

  // Find: draw a box over every occurrence of the query in the text layer.
  const [found, setFound] = useState<number[][]>([]);
  useEffect(() => {
    const layer = textRef.current;
    const pageEl = ref.current;
    const needle = findQ.toLowerCase();
    if (!layer || !pageEl || !needle) { setFound([]); return; }
    const pb = pageEl.getBoundingClientRect();
    const out: number[][] = [];
    layer.querySelectorAll('span').forEach((sp) => {
      const node = sp.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) return;
      const text = (node.textContent ?? '').toLowerCase();
      let at = text.indexOf(needle);
      while (at >= 0) {
        const r = document.createRange();
        r.setStart(node, at);
        r.setEnd(node, at + needle.length);
        for (const c of r.getClientRects()) {
          out.push([(c.left - pb.left) / pb.width, (c.top - pb.top) / pb.height, c.width / pb.width, c.height / pb.height]);
        }
        at = text.indexOf(needle, at + needle.length);
      }
    });
    setFound(out);
  }, [findQ, ready, w]);

  // Bring the current match into view.
  useEffect(() => {
    const r = found[current];
    if (!r || !root) return;
    const y = top + r[1] * h;
    if (y < root.scrollTop + 40 || y > root.scrollTop + root.clientHeight - 60) root.scrollTo({ top: y - root.clientHeight / 3, behavior: 'smooth' });
  }, [current, found]);

  const mine = highlights.filter((x) => x.page === n);
  const design = useMemo(() => inkDesignSize(pageW, pageH), [pageW, pageH]);
  const onInkChange = useCallback((strokes: InkStroke[]) => onInk(n, strokes), [onInk, n]);

  const rel = (e: React.PointerEvent) => {
    const b = ref.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - b.left) / b.width, 0, 1), y: clamp((e.clientY - b.top) / b.height, 0, 1) };
  };

  return (
    <div
      ref={ref}
      className="pdf-page"
      data-page={n}
      style={{ top, left: `max(${PAD}px, calc(50% - ${w / 2}px))`, width: w, height: h, ['--scale-factor' as any]: scale }}
    >
      <div className="pdf-canvas" ref={canvasBox} />
      {!near && <div className="pdf-page-ph tnum">{n}</div>}
      <div className="pdf-hl-layer" aria-hidden="true">
        {mine.map((hl) => hl.rects.map((r, i) => (
          <div key={hl.id + i} className={'pdf-hl' + (hl.text ? '' : ' fig')} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />
        )))}
      </div>
      {found.length > 0 && (
        <div className="pdf-find-layer" aria-hidden="true">
          {found.map((r, i) => (
            <div key={i} className={'pdf-found' + (current === i ? ' cur' : '')} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />
          ))}
        </div>
      )}
      <div className="pdf-text" ref={textRef} />
      {(inkEditable || ink.length > 0) && (
        <InkSurface
          className={'pdf-ink' + (inkActive ? '' : ' passive')}
          strokes={ink}
          onChange={onInkChange}
          width={design.w}
          height={design.h}
          editable={inkEditable}
          active={inkActive}
          historyKey={`pdf:${fileId}:${n}`}
          unit={inkUnit(pageW)}
          ariaLabel={`Ink on page ${n}`}
        />
      )}
      <div className="pdf-hl-marks">
        {mine.map((hl) => (
          <button
            key={hl.id}
            className={'pdf-hl-mark' + (hl.text ? '' : ' fig')}
            style={{ top: `${(hl.rects[0]?.[1] ?? 0) * 100}%` }}
            title={hl.text ? `Excerpt: ${hl.text.slice(0, 80)}` : 'Figure clip'}
            aria-label={hl.text ? 'Excerpt highlight' : 'Figure clip'}
            onClick={(e) => onHl(e.currentTarget, hl)}
          >
            {hl.text ? <Quote size={10} /> : <Crop size={10} />}
          </button>
        ))}
      </div>
      {mode === 'clip' && (
        <div
          className="pdf-clip-layer"
          onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).setPointerCapture(e.pointerId); const p = rel(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }}
          onPointerMove={(e) => { if (drag) { const p = rel(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } }}
          onPointerUp={() => {
            if (!drag) return;
            const r = [Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0)];
            setDrag(null);
            if (r[2] * w > 12 && r[3] * h > 12) onClip(n, r);
          }}
          onPointerCancel={() => setDrag(null)}
        >
          {drag && (
            <div className="pdf-clip-box" style={{
              left: `${Math.min(drag.x0, drag.x1) * 100}%`, top: `${Math.min(drag.y0, drag.y1) * 100}%`,
              width: `${Math.abs(drag.x1 - drag.x0) * 100}%`, height: `${Math.abs(drag.y1 - drag.y0) * 100}%`
            }} />
          )}
        </div>
      )}
    </div>
  );
});
