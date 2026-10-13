// The shared drawing surface: pen / highlighter / shapes / text / dimension / eraser / lasso, with undo, palm
// rejection, hold-still straightening and finger scrolling. Strokes live in design units (the SVG viewBox).
import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type ReactNode
} from 'react';
import { Copy, Trash2, X, Ruler, Sigma, Check } from 'lucide-react';
import type { InkPoint, InkStroke, Page } from '../../types';
import { uid } from '../../util/id';
import { Popover } from '../../ui/Popover';
import { toast } from '../../store';
import { pageQuantities, type QuantityInfo } from '../../calc/api';
import { usePen, palmBlocked, lastSurface, activeColor, activeWidth, setTool, INK_COLORS, COLOR_LABEL, type InkTool } from './penStore';
import {
  centerPath, outlinePath, shapePathD, straighten, dimensionGeom, strokeDistance, lassoSelect, transformStroke,
  dist, calloutBox, type Pt, type Box, type Straightened
} from './geom';
import { StrokesLayer, StrokeEl, colorVar, defaultLabels, strokesBox, strokesSvgDoc, svgStringToPng, copyPng, type LabelFn } from './render';
import './ink.css';

export interface InkSurfaceHandle {
  undo: () => void;
  redo: () => void;
  clear: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  svg: () => SVGSVGElement | null;
}

export type SpecialMode = {
  mode: 'measure' | 'scale';
  /** Live label while dragging (design-unit endpoints). */
  liveLabel: (a: Pt, b: Pt) => string;
  /** Called with the finished line; return a stroke to add (or null). */
  onLine: (a: Pt, b: Pt) => Promise<InkStroke | null> | InkStroke | null;
};

interface Props {
  strokes: InkStroke[];
  onChange: (next: InkStroke[]) => void;
  /** viewBox size in design units */
  width: number;
  height: number;
  editable: boolean;
  /** Accepts pen / mouse input right now. */
  active: boolean;
  page?: Page | null;
  historyKey: string;
  className?: string;
  style?: CSSProperties;
  /** SVG content beneath the strokes (paper, photo). Give it class "ink-bg" to keep it out of lasso copies. */
  background?: ReactNode;
  /** HTML content laid over the surface (hints). */
  children?: ReactNode;
  label?: LabelFn;
  /** Overrides the palette tool (e.g. an image block's own tool row). */
  tool?: InkTool | null;
  special?: SpecialMode | null;
  onHistory?: () => void;
  ariaLabel?: string;
  /** Do not draw while the pointer starts on these elements. */
  ignoreSelector?: string;
  /** Design units per nominal CSS px: widths and text sizes of new strokes are multiplied by it (e.g. photos). */
  unit?: number;
}

type Hist = { past: InkStroke[][]; future: InkStroke[][] };
const HISTORY = new Map<string, Hist>();
const MAX_SURFACES = 40; // undo stacks kept per session; oldest surfaces are evicted
const hist = (k: string) => {
  let h = HISTORY.get(k);
  if (!h) {
    h = { past: [], future: [] };
    HISTORY.set(k, h);
    while (HISTORY.size > MAX_SURFACES) { const first = HISTORY.keys().next().value; if (first === undefined) break; HISTORY.delete(first); }
  } else {
    // Refresh insertion order so active surfaces are evicted last.
    HISTORY.delete(k); HISTORY.set(k, h);
  }
  return h;
};

type Drag =
  | { kind: 'ink'; id: number; pts: InkPoint[]; color: string; width: number; tool: 'pen' | 'highlighter'; pressure: boolean; anchor: Pt; anchorT: number; timer: any; snapped: Straightened | null }
  | { kind: 'shape'; id: number; tool: InkTool; a: Pt; b: Pt; color: string; width: number }
  | { kind: 'special'; id: number; a: Pt; b: Pt }
  | { kind: 'erase'; id: number; last: Pt }
  | { kind: 'lasso'; id: number; pts: Pt[] }
  | { kind: 'move'; id: number; start: Pt; d: Pt }
  | { kind: 'scale'; id: number; anchor: Pt; start: Pt; k: number }
  | { kind: 'finger'; id: number; x: number; y: number; t: number; lastX: number; lastY: number; lastT: number; vx: number; vy: number; manual: boolean; moved: boolean };

type TextEdit = { x: number; y: number; value: string; editId?: string; kind: 'text' | 'callout'; anchor?: Pt; size: number; color: string };
type DimEdit = { stroke: InkStroke; isNew: boolean; at: { x: number; y: number } };

const round = (n: number) => Math.round(n * 100) / 100;

export const InkSurface = forwardRef<InkSurfaceHandle, Props>(function InkSurface(props, ref) {
  const { strokes, onChange, width, height, editable, active, page, historyKey, className = '', style, background, children, special, onHistory, ariaLabel, ignoreSelector, unit = 1 } = props;
  const penState = usePen();
  const tool: InkTool = props.tool ?? penState.tool;
  const wrap = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const live = useRef<SVGPathElement>(null);
  const ghost = useRef<SVGPathElement>(null);
  const lassoRef = useRef<SVGPathElement>(null);
  const preview = useRef<SVGPathElement>(null);
  const previewFill = useRef<SVGPathElement>(null);
  const liveText = useRef<SVGTextElement>(null);
  const selG = useRef<SVGGElement>(null);
  const drag = useRef<Drag | null>(null);
  const ctm = useRef<DOMMatrix | null>(null);
  const raf = useRef(0);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const momentum = useRef(0);

  const [, bump] = useState(0);
  const [cssPerUnit, setCssPerUnit] = useState(1);
  const [hidden, setHidden] = useState<Set<string> | null>(null);
  const [sel, setSel] = useState<string[] | null>(null);
  const [text, setTextState] = useState<TextEdit | null>(null);
  const textRef = useRef<TextEdit | null>(null);
  const setText = (t: TextEdit | null) => { textRef.current = t; setTextState(t); };
  const [dim, setDim] = useState<DimEdit | null>(null);
  const [hud, setHud] = useState<string | null>(null);

  const label = useMemo(() => props.label ?? defaultLabels(page), [props.label, page]);

  // Keep track of the rendered scale (CSS px per design unit).
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const measure = () => { const w = el.getBoundingClientRect().width; if (w) setCssPerUnit(w / width); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);

  // Drop selection when the strokes change underneath (e.g. undo) or the surface deactivates.
  useEffect(() => {
    if (!sel) return;
    const ids = new Set(strokes.map((s) => s.id));
    if (!sel.every((id) => ids.has(id))) setSel(null);
  }, [strokes]); // eslint-disable-line
  useEffect(() => { if (!active) { setSel(null); } }, [active]);
  useEffect(() => { if (tool !== 'lasso') setSel(null); }, [tool]);

  // iPad: stop Apple Pencil from scrolling the page on the very first stroke.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ts = (e: TouchEvent) => {
      const t: any = e.touches[0];
      if (active && editable && t && t.touchType === 'stylus') e.preventDefault();
    };
    el.addEventListener('touchstart', ts, { passive: false });
    return () => el.removeEventListener('touchstart', ts);
  }, [active, editable]);

  useEffect(() => () => {
    cancelAnimationFrame(raf.current); cancelAnimationFrame(momentum.current);
    // The palette's global undo must not reach a surface that is gone (deleted block, closed page).
    if (lastSurface.current?.key === historyKey) lastSurface.current = null;
  }, [historyKey]);

  // ---------------------------------------------------------------- history

  const commit = useCallback((next: InkStroke[]) => {
    const h = hist(historyKey);
    h.past.push(strokesRef.current);
    if (h.past.length > 200) h.past.shift();
    h.future = [];
    strokesRef.current = next;
    onChange(next);
    bump((n) => n + 1);
    onHistory?.();
  }, [historyKey, onChange, onHistory]);

  const flash = (msg: string) => {
    setHud(msg);
    setTimeout(() => setHud((m) => (m === msg ? null : m)), 900);
  };

  const undo = useCallback(() => {
    const h = hist(historyKey);
    let prev = h.past.pop();
    if (!prev) {
      // No local history (e.g. after reload): undo removes the last stroke.
      if (!strokesRef.current.length) return;
      prev = strokesRef.current.slice(0, -1);
    }
    h.future.push(strokesRef.current);
    strokesRef.current = prev;
    onChange(prev);
    setSel(null);
    bump((n) => n + 1);
    onHistory?.();
    flash('Undo');
  }, [historyKey, onChange, onHistory]);

  const redo = useCallback(() => {
    const h = hist(historyKey);
    const next = h.future.pop();
    if (!next) return;
    h.past.push(strokesRef.current);
    strokesRef.current = next;
    onChange(next);
    bump((n) => n + 1);
    onHistory?.();
    flash('Redo');
  }, [historyKey, onChange, onHistory]);

  useImperativeHandle(ref, () => ({
    undo, redo,
    clear: () => { if (strokesRef.current.length) commit([]); },
    canUndo: () => hist(historyKey).past.length > 0 || strokesRef.current.length > 0,
    canRedo: () => hist(historyKey).future.length > 0,
    svg: () => svgRef.current
  }), [undo, redo, commit, historyKey]);

  // ---------------------------------------------------------------- helpers

  const toDesign = (e: { clientX: number; clientY: number }): Pt => {
    const m = ctm.current ?? svgRef.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const unitsPerCss = () => 1 / (cssPerUnit || 1);

  const setLive = (d: string, mode: 'fill' | 'stroke', color: string, w: number, hl = false) => {
    const el = live.current;
    if (!el) return;
    el.setAttribute('d', d);
    el.setAttribute('fill', mode === 'fill' ? colorVar(color) : 'none');
    el.setAttribute('stroke', mode === 'stroke' ? colorVar(color) : 'none');
    el.setAttribute('stroke-width', String(w));
    el.setAttribute('class', 'ink-live' + (hl ? ' ink-hl' : ''));
  };
  const clearLive = () => {
    live.current?.setAttribute('d', '');
    preview.current?.setAttribute('d', '');
    previewFill.current?.setAttribute('d', '');
    lassoRef.current?.setAttribute('d', '');
    if (liveText.current) liveText.current.textContent = '';
  };

  const hitStroke = (p: Pt, tolCss = 8, pred?: (s: InkStroke) => boolean) => {
    const tol = tolCss * unitsPerCss();
    const list = strokesRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      if (pred && !pred(s)) continue;
      if (strokeDistance(s, p) <= tol) return s;
    }
    return null;
  };

  const selection = sel ? strokes.filter((s) => sel.includes(s.id)) : [];
  const selBox: Box | null = selection.length ? strokesBox(selection) : null;

  const scrollParent = () => (wrap.current?.closest('.page-scroll') as HTMLElement | null) ?? (document.scrollingElement as HTMLElement);

  // ---------------------------------------------------------------- pointer handling

  const touchManual = penState.penSeen || (penState.fingerDraws && active);

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (!editable) return;
    const svg = svgRef.current!;
    if (ignoreSelector && (e.target as Element).closest(ignoreSelector)) return;
    const isTouch = e.pointerType === 'touch';
    if (isTouch) {
      if (palmBlocked()) { e.preventDefault(); return; } // palm while the pen is down
      if (!(penState.fingerDraws && active)) {
        if (drag.current && drag.current.kind !== 'finger') return; // second finger while drawing
        cancelAnimationFrame(momentum.current);
        const now = performance.now();
        drag.current = { kind: 'finger', id: e.pointerId, x: e.clientX, y: e.clientY, t: now, lastX: e.clientX, lastY: e.clientY, lastT: now, vx: 0, vy: 0, manual: touchManual, moved: false };
        if (touchManual) { try { svg.setPointerCapture(e.pointerId); } catch { /* */ } }
        return;
      }
    }
    if (!active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (drag.current && drag.current.kind !== 'finger') return;
    // Eraser tip: button 5 / buttons 32. Barrel (side) button: button 2 / buttons 2 (Pointer Events).
    const barrelErase = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0 || e.button === 2 || (e.buttons & 2) !== 0);
    e.preventDefault();
    e.stopPropagation();
    wrap.current?.focus({ preventScroll: true });
    lastSurface.current = { undo, redo, key: historyKey };
    try { svg.setPointerCapture(e.pointerId); } catch { /* */ }
    ctm.current = svg.getScreenCTM()!.inverse();
    const p = toDesign(e);
    if (textRef.current) { finishText(); return; }

    // Selection handles first.
    if (selBox && !barrelErase) {
      const u = unitsPerCss();
      const hx = selBox.x + selBox.w, hy = selBox.y + selBox.h;
      if (Math.hypot(p.x - hx, p.y - hy) < 14 * u) {
        drag.current = { kind: 'scale', id: e.pointerId, anchor: { x: selBox.x, y: selBox.y }, start: p, k: 1 };
        return;
      }
      if (p.x >= selBox.x - 6 * u && p.x <= hx + 6 * u && p.y >= selBox.y - 6 * u && p.y <= hy + 6 * u) {
        drag.current = { kind: 'move', id: e.pointerId, start: p, d: { x: 0, y: 0 } };
        return;
      }
      setSel(null);
    }

    const t: InkTool = barrelErase ? 'eraser' : special ? 'line' : tool;
    if (special) {
      drag.current = { kind: 'special', id: e.pointerId, a: p, b: p };
      return;
    }
    switch (t) {
      case 'pen':
      case 'highlighter': {
        const pressure = e.pointerType === 'pen' && e.pressure > 0;
        const color = activeColor({ ...penState, tool: t });
        const w = activeWidth({ ...penState, tool: t }) * unit;
        const pt: InkPoint = pressure ? { x: p.x, y: p.y, p: e.pressure } : p;
        drag.current = { kind: 'ink', id: e.pointerId, pts: [pt], color, width: w, tool: t, pressure, anchor: p, anchorT: performance.now(), timer: null, snapped: null };
        armHold();
        renderInk();
        break;
      }
      case 'eraser':
        drag.current = { kind: 'erase', id: e.pointerId, last: p };
        eraseAt(p, p);
        break;
      case 'lasso':
        drag.current = { kind: 'lasso', id: e.pointerId, pts: [p] };
        break;
      case 'text': {
        const hit = hitStroke(p, 6, (s) => s.shape === 'text');
        if (hit) setText({ x: hit.points[0].x, y: hit.points[0].y, value: hit.text ?? '', editId: hit.id, kind: 'text', size: hit.width, color: hit.color });
        else setText({ x: p.x, y: p.y + penState.textSize * unit * 0.35, value: '', kind: 'text', size: penState.textSize * unit, color: penState.pens[penState.pen].color });
        drag.current = null;
        break;
      }
      case 'callout': {
        const hit = hitStroke(p, 6, (s) => s.shape === 'callout');
        if (hit) {
          const b = hit.points[1] ?? hit.points[0];
          setText({ x: b.x, y: b.y, value: hit.text ?? '', editId: hit.id, kind: 'callout', anchor: hit.points[0], size: hit.width, color: hit.color });
          drag.current = null;
          break;
        }
        drag.current = { kind: 'shape', id: e.pointerId, tool: t, a: p, b: p, color: penState.pens[penState.pen].color, width: penState.textSize * unit };
        break;
      }
      default:
        drag.current = { kind: 'shape', id: e.pointerId, tool: t, a: p, b: p, color: penState.pens[penState.pen].color, width: penState.shapeWidth * unit };
    }
  }

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    if (d.kind === 'finger') { fingerMove(d, e); return; }
    e.preventDefault();
    const native = e.nativeEvent as PointerEvent;
    const evs = (native.getCoalescedEvents?.() ?? []).length ? native.getCoalescedEvents() : [native];
    switch (d.kind) {
      case 'ink': {
        const u = unitsPerCss();
        for (const ev of evs) {
          const p = toDesign(ev);
          if (d.snapped) {
            if (d.snapped.shape === 'line') d.snapped = { ...d.snapped, points: [d.snapped.points[0], { x: round(p.x), y: round(p.y) }] };
            continue;
          }
          const last = d.pts[d.pts.length - 1];
          if (dist(last, p) < 0.35 * u) continue;
          d.pts.push(d.pressure ? { x: round(p.x), y: round(p.y), p: Math.round(ev.pressure * 1000) / 1000 } : { x: round(p.x), y: round(p.y) });
          if (dist(p, d.anchor) > 3 * u) { d.anchor = p; armHold(); }
        }
        renderInk();
        break;
      }
      case 'shape':
      case 'special': {
        d.b = toDesign(e);
        renderShape();
        break;
      }
      case 'erase': {
        for (const ev of evs) {
          const p = toDesign(ev);
          eraseAt(d.last, p);
          d.last = p;
        }
        break;
      }
      case 'lasso': {
        for (const ev of evs) d.pts.push(toDesign(ev));
        lassoRef.current?.setAttribute('d', 'M' + d.pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L') + 'Z');
        break;
      }
      case 'move': {
        const p = toDesign(e);
        d.d = { x: p.x - d.start.x, y: p.y - d.start.y };
        selG.current?.setAttribute('transform', `translate(${d.d.x} ${d.d.y})`);
        break;
      }
      case 'scale': {
        const p = toDesign(e);
        const k0 = Math.max(dist(d.start, d.anchor), 1);
        d.k = Math.max(0.1, Math.min(8, dist(p, d.anchor) / k0));
        selG.current?.setAttribute('transform', `translate(${d.anchor.x} ${d.anchor.y}) scale(${d.k}) translate(${-d.anchor.x} ${-d.anchor.y})`);
        break;
      }
    }
  }

  async function onPointerUp(e: React.PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    ctm.current = null;
    try { svgRef.current?.releasePointerCapture(e.pointerId); } catch { /* */ }
    const cancelled = e.type === 'pointercancel';
    if (d.kind === 'finger') { fingerUp(d, e, cancelled); return; }
    switch (d.kind) {
      case 'ink': {
        clearTimeout(d.timer);
        if (cancelled && !d.snapped) { clearLive(); return; }
        let s: InkStroke;
        if (d.snapped) s = { id: uid(), tool: d.tool, color: d.color, width: d.tool === 'highlighter' ? d.width : d.width, points: d.snapped.points, shape: d.snapped.shape, ...(d.snapped.rot ? { rot: d.snapped.rot } : {}) };
        else s = { id: uid(), tool: d.tool, color: d.color, width: d.width, points: d.pts };
        commit([...strokesRef.current, s]);
        requestAnimationFrame(clearLive);
        break;
      }
      case 'shape': {
        clearLive();
        if (cancelled) return;
        const len = dist(d.a, d.b);
        const small = len < 4 * unitsPerCss();
        if (d.tool === 'callout') {
          const b = small ? { x: d.a.x + 70 * unit, y: d.a.y - 46 * unit } : d.b;
          setText({ x: b.x, y: b.y, value: '', kind: 'callout', anchor: d.a, size: d.width, color: d.color });
          return;
        }
        if (d.tool === 'dimension' && small) {
          const hit = hitStroke(d.a, 8, (s) => s.shape === 'dimension');
          if (hit) openDim(hit, false, e);
          return;
        }
        if (small) return;
        const pts = d.tool === 'rect' || d.tool === 'ellipse'
          ? [{ x: round(Math.min(d.a.x, d.b.x)), y: round(Math.min(d.a.y, d.b.y)) }, { x: round(Math.max(d.a.x, d.b.x)), y: round(Math.max(d.a.y, d.b.y)) }]
          : [{ x: round(d.a.x), y: round(d.a.y) }, { x: round(d.b.x), y: round(d.b.y) }];
        const s: InkStroke = { id: uid(), tool: 'pen', color: d.color, width: d.width, points: pts, shape: d.tool as InkStroke['shape'] };
        if (d.tool === 'dimension') { openDim(s, true, e); return; }
        commit([...strokesRef.current, s]);
        break;
      }
      case 'special': {
        clearLive();
        if (cancelled || !special || dist(d.a, d.b) < 4 * unitsPerCss()) return;
        const s = await special.onLine({ x: round(d.a.x), y: round(d.a.y) }, { x: round(d.b.x), y: round(d.b.y) });
        if (s) commit([...strokesRef.current, s]);
        break;
      }
      case 'erase': {
        const gone = hiddenRef.current;
        hiddenRef.current = null;
        setHidden(null);
        if (gone && gone.size) commit(strokesRef.current.filter((s) => !gone.has(s.id)));
        break;
      }
      case 'lasso': {
        clearLive();
        const ids = lassoSelect(strokesRef.current, d.pts);
        if (ids.length) setSel(ids);
        break;
      }
      case 'move': {
        selG.current?.removeAttribute('transform');
        if (!sel || (Math.abs(d.d.x) < 0.5 && Math.abs(d.d.y) < 0.5)) return;
        const ids = new Set(sel);
        commit(strokesRef.current.map((s) => (ids.has(s.id) ? transformStroke(s, (p) => ({ x: p.x + d.d.x, y: p.y + d.d.y })) : s)));
        break;
      }
      case 'scale': {
        selG.current?.removeAttribute('transform');
        if (!sel || Math.abs(d.k - 1) < 0.01) return;
        const ids = new Set(sel);
        const { anchor: A, k } = d;
        commit(strokesRef.current.map((s) => (ids.has(s.id) ? transformStroke(s, (p) => ({ x: A.x + (p.x - A.x) * k, y: A.y + (p.y - A.y) * k }), k) : s)));
        break;
      }
    }
  }

  // ---------------------------------------------------------------- ink rendering & straightening

  function renderInk() {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const d = drag.current;
      if (!d || d.kind !== 'ink') return;
      if (d.snapped) {
        setLive(shapePathD({ id: '', tool: d.tool, color: d.color, width: d.width, points: d.snapped.points, shape: d.snapped.shape, rot: d.snapped.rot }), 'stroke', d.color, d.width, d.tool === 'highlighter');
        return;
      }
      if (d.pressure && d.tool === 'pen') setLive(outlinePath(d.pts, d.width), 'fill', d.color, 0);
      else setLive(centerPath(d.pts), 'stroke', d.color, d.width, d.tool === 'highlighter');
    });
  }

  function armHold() {
    const d = drag.current;
    if (!d || d.kind !== 'ink') return;
    clearTimeout(d.timer);
    d.anchorT = performance.now();
    d.timer = setTimeout(() => {
      const cur = drag.current;
      if (cur !== d || d.snapped) return;
      const sh = straighten(d.pts);
      if (!sh) return;
      d.snapped = sh;
      // ghost of the freehand fades while the clean shape pulses in
      const g = ghost.current;
      if (g) {
        g.setAttribute('d', d.pressure && d.tool === 'pen' ? outlinePath(d.pts, d.width) : centerPath(d.pts));
        g.setAttribute('fill', d.pressure && d.tool === 'pen' ? colorVar(d.color) : 'none');
        g.setAttribute('stroke', d.pressure && d.tool === 'pen' ? 'none' : colorVar(d.color));
        g.setAttribute('stroke-width', String(d.width));
        g.setAttribute('class', '');
        void g.getBoundingClientRect();
        g.setAttribute('class', 'ink-ghost');
      }
      renderInk();
      const l = live.current;
      if (l) {
        l.classList.remove('ink-snap');
        void l.getBoundingClientRect();
        requestAnimationFrame(() => l.classList.add('ink-snap'));
      }
      try { navigator.vibrate?.(8); } catch { /* */ }
    }, 520);
  }

  function renderShape() {
    const d = drag.current;
    if (!d || (d.kind !== 'shape' && d.kind !== 'special')) return;
    const { a, b } = d;
    const p = preview.current, pf = previewFill.current;
    if (!p || !pf) return;
    if (d.kind === 'special') {
      const g = dimensionGeom(a, b, 1.6);
      p.setAttribute('d', g.line + g.ext);
      p.setAttribute('stroke', 'var(--accent)');
      p.setAttribute('stroke-width', String(1.8 * unitsPerCss()));
      pf.setAttribute('d', g.heads);
      pf.setAttribute('fill', 'var(--accent)');
      const t = liveText.current;
      if (t) {
        t.textContent = special?.liveLabel(a, b) ?? '';
        t.setAttribute('x', String(g.label.x));
        t.setAttribute('y', String(g.label.y));
        t.setAttribute('font-size', String(14 * unitsPerCss()));
        t.setAttribute('transform', `rotate(${g.label.angle} ${g.label.x} ${g.label.y})`);
      }
      return;
    }
    const col = colorVar(d.color);
    p.setAttribute('stroke', col);
    p.setAttribute('stroke-width', String(d.tool === 'callout' ? 1.5 : d.width));
    pf.setAttribute('fill', col);
    if (d.tool === 'dimension') {
      const g = dimensionGeom(a, b, d.width);
      p.setAttribute('d', g.line + g.ext);
      pf.setAttribute('d', g.heads);
      return;
    }
    if (d.tool === 'callout') {
      p.setAttribute('d', `M${a.x} ${a.y}L${b.x} ${b.y}M${b.x - 30} ${b.y - 12}h60v24h-60Z`);
      pf.setAttribute('d', `M${a.x - 3} ${a.y}a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z`);
      return;
    }
    const pts = d.tool === 'rect' || d.tool === 'ellipse'
      ? [{ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }]
      : [a, b];
    p.setAttribute('d', shapePathD({ id: '', tool: 'pen', color: d.color, width: d.width, points: pts, shape: d.tool as any }));
    pf.setAttribute('d', '');
  }

  function eraseAt(a: Pt, b: Pt) {
    const tol = 9 * unitsPerCss();
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let changed = false;
    const next = new Set(hiddenRef.current ?? []);
    for (const s of strokesRef.current) {
      if (next.has(s.id)) continue;
      if (strokeDistance(s, b) <= tol || strokeDistance(s, mid) <= tol) { next.add(s.id); changed = true; }
    }
    if (changed) { hiddenRef.current = next; setHidden(next); }
  }
  // keep the latest hidden set available to pointerup (state closure)
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;

  // ---------------------------------------------------------------- finger: scroll, double-tap undo

  function fingerMove(d: Extract<Drag, { kind: 'finger' }>, e: React.PointerEvent) {
    const now = performance.now();
    const dx = e.clientX - d.lastX, dy = e.clientY - d.lastY;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) d.moved = true;
    if (d.manual) {
      e.preventDefault();
      const sp = scrollParent();
      sp.scrollBy({ left: -dx, top: -dy, behavior: 'instant' as ScrollBehavior });
      const dt = Math.max(1, now - d.lastT);
      d.vx = 0.8 * (dx / dt) + 0.2 * d.vx;
      d.vy = 0.8 * (dy / dt) + 0.2 * d.vy;
    }
    d.lastX = e.clientX; d.lastY = e.clientY; d.lastT = now;
  }

  function fingerUp(d: Extract<Drag, { kind: 'finger' }>, e: React.PointerEvent, cancelled: boolean) {
    const now = performance.now();
    if (!cancelled && !d.moved && now - d.t < 260) {
      const lt = lastTap.current;
      if (lt && now - lt.t < 340 && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < 40) {
        lastTap.current = null;
        if (editable && active) undo();
        return;
      }
      lastTap.current = { t: now, x: e.clientX, y: e.clientY };
      return;
    }
    if (d.manual && d.moved && now - d.lastT < 80) {
      // momentum
      let vx = d.vx * 16, vy = d.vy * 16;
      const sp = scrollParent();
      const step = () => {
        vx *= 0.94; vy *= 0.94;
        if (Math.abs(vx) < 0.3 && Math.abs(vy) < 0.3) return;
        sp.scrollBy({ left: -vx, top: -vy, behavior: 'instant' as ScrollBehavior });
        momentum.current = requestAnimationFrame(step);
      };
      momentum.current = requestAnimationFrame(step);
    }
  }

  // ---------------------------------------------------------------- text & dimension editing

  function finishText(t: TextEdit | null = textRef.current) {
    if (!t || textRef.current !== t) return;
    textRef.current = null;
    setText(null);
    const value = t.value.replace(/\s+$/, '');
    const list = strokesRef.current;
    if (t.editId) {
      const old = list.find((s) => s.id === t.editId);
      if (!old || old.text === value) return;
      if (!value) { commit(list.filter((s) => s.id !== t.editId)); return; }
      commit(list.map((s) => (s.id === t.editId ? { ...s, text: value } : s)));
      return;
    }
    if (!value) return;
    const s: InkStroke = t.kind === 'callout'
      ? { id: uid(), tool: 'pen', color: t.color, width: t.size, shape: 'callout', text: value, points: [{ x: round(t.anchor!.x), y: round(t.anchor!.y) }, { x: round(t.x), y: round(t.y) }] }
      : { id: uid(), tool: 'pen', color: t.color, width: t.size, shape: 'text', text: value, points: [{ x: round(t.x), y: round(t.y) }] };
    commit([...list, s]);
  }

  function openDim(stroke: InkStroke, isNew: boolean, e: { clientX: number; clientY: number }) {
    setDim({ stroke, isNew, at: { x: e.clientX, y: e.clientY } });
  }

  function finishDim(value: string | null) {
    const d = dim;
    setDim(null);
    if (!d) return;
    if (value == null) return; // cancelled: a new dimension is discarded, an edit leaves it unchanged
    const s = { ...d.stroke, text: value.trim() };
    if (d.isNew) commit([...strokesRef.current, s]);
    else commit(strokesRef.current.map((x) => (x.id === s.id ? s : x)));
    wrap.current?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- keyboard

  function onKeyDown(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input,textarea')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); e.stopPropagation(); if (!editable) return; e.shiftKey ? redo() : undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); e.stopPropagation(); if (editable) redo(); return; }
    if (sel && editable) {
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); deleteSel(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSel(null); return; }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (arrows[e.key]) {
        e.preventDefault(); e.stopPropagation();
        const [dx, dy] = arrows[e.key].map((v) => v * (e.shiftKey ? 10 : 1));
        const ids = new Set(sel);
        commit(strokesRef.current.map((s) => (ids.has(s.id) ? transformStroke(s, (p) => ({ x: p.x + dx, y: p.y + dy })) : s)));
        return;
      }
      if (mod && k === 'c') { e.preventDefault(); e.stopPropagation(); copySel(); return; }
    }
    if (!mod && !e.altKey && editable && active) {
      const map: Record<string, () => void> = {
        e: () => setTool('eraser'), l: () => setTool('lasso'), h: () => setTool('highlighter'),
        '1': () => setTool('pen', 0), '2': () => setTool('pen', 1), '3': () => setTool('pen', 2), t: () => setTool('text'), d: () => setTool('dimension')
      };
      if (map[k]) { e.preventDefault(); e.stopPropagation(); map[k](); }
    }
  }

  function deleteSel() {
    if (!sel) return;
    const ids = new Set(sel);
    setSel(null);
    commit(strokesRef.current.filter((s) => !ids.has(s.id)));
  }

  function recolorSel(color: string) {
    if (!sel) return;
    const ids = new Set(sel);
    commit(strokesRef.current.map((s) => (ids.has(s.id) ? { ...s, color } : s)));
  }

  async function copySel() {
    const svg = svgRef.current;
    if (!svg || !selBox || !sel) return;
    try {
      const { svg: doc, w, h } = strokesSvgDoc(svg, new Set(sel), selBox);
      const png = await svgStringToPng(doc, w, h, 2);
      const r = await copyPng(png, 'ink-selection.png');
      toast(r === 'copied' ? 'Ink copied as an image' : 'Ink saved as an image');
    } catch (err: any) {
      toast(String(err?.message ?? 'Could not copy the ink'), { tone: 'err' });
    }
  }

  // ---------------------------------------------------------------- render

  const hiddenSet = useMemo(() => {
    if (!hidden && !sel) return undefined;
    const s = new Set<string>(hidden ?? []);
    sel?.forEach((id) => s.add(id));
    return s;
  }, [hidden, sel]);

  const drawingTool = special ? 'measure' : tool;
  const cursor = !active || !editable ? undefined : drawingTool;
  const u = unitsPerCss();
  const touchAction = !editable ? undefined : touchManual ? 'none' : 'pan-x pan-y pinch-zoom';

  return (
    <div
      ref={wrap}
      className={'ink-surface ' + className + (active && editable ? ' is-active' : '')}
      style={style}
      tabIndex={editable && active ? -1 : undefined}
      onKeyDown={onKeyDown}
      data-tool={cursor}
    >
      <svg
        ref={svgRef}
        className="ink-svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMinYMin meet"
        style={{ touchAction }}
        aria-label={ariaLabel}
        role="img"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={(e) => { if (drag.current && drag.current.id === e.pointerId && drag.current.kind !== 'finger') onPointerUp(e as any); }}
        onContextMenu={(e) => { if (active && editable) e.preventDefault(); }}
      >
        {background}
        <StrokesLayer strokes={strokes} label={label} hidden={hiddenSet} />
        {selection.length > 0 && (
          <g ref={selG} className="ink-selected">
            {selection.map((s) => <StrokeEl key={s.id} s={s} label={label} />)}
          </g>
        )}
        {dim && <g className="ink-pending"><StrokeEl s={{ ...dim.stroke, text: dim.stroke.text || ' ' }} label={label} /></g>}
        <g className="ink-noexport">
          <path ref={ghost} fill="none" />
          <path ref={live} className="ink-live" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path ref={preview} fill="none" strokeLinecap="round" strokeLinejoin="round" className="ink-preview" />
          <path ref={previewFill} stroke="none" />
          <text ref={liveText} className="ink-live-text" textAnchor="middle" />
          <path ref={lassoRef} className="ink-lasso" strokeWidth={1.4 * u} />
          {selBox && (
            <g className="ink-selbox">
              <rect x={selBox.x - 4 * u} y={selBox.y - 4 * u} width={selBox.w + 8 * u} height={selBox.h + 8 * u} rx={4 * u} strokeWidth={1.2 * u} strokeDasharray={`${4 * u} ${3 * u}`} />
              <circle className="ink-handle" cx={selBox.x + selBox.w} cy={selBox.y + selBox.h} r={6 * u} strokeWidth={1.5 * u} />
            </g>
          )}
        </g>
      </svg>
      {children}
      {selBox && editable && (
        <div
          className="ink-seltools"
          style={{ left: Math.max(0, (selBox.x) * cssPerUnit), top: Math.max(0, (selBox.y) * cssPerUnit - 44) }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {INK_COLORS.map((c) => (
            <button key={c} className="ink-swatch sm" style={{ ['--sw' as any]: colorVar(c) }} title={'Recolour: ' + COLOR_LABEL[c]} aria-label={'Recolour ' + COLOR_LABEL[c]} onClick={() => recolorSel(c)} />
          ))}
          <span className="ink-sep" />
          <button className="btn icon sm" title="Copy as image" aria-label="Copy as image" onClick={copySel}><Copy size={14} /></button>
          <button className="btn icon sm danger" title="Delete (Del)" aria-label="Delete selection" onClick={deleteSel}><Trash2 size={14} /></button>
          <button className="btn icon sm" title="Done (Esc)" aria-label="Clear selection" onClick={() => setSel(null)}><X size={14} /></button>
        </div>
      )}
      {text && (
        <TextEditor
          t={text}
          cssPerUnit={cssPerUnit}
          onChange={(value) => setText({ ...text, value })}
          onDone={(cancel) => (cancel ? setText(null) : finishText())}
        />
      )}
      {dim && <DimensionPrompt at={dim.at} page={page} initial={dim.stroke.text ?? ''} onDone={finishDim} />}
      {hud && <div className="ink-hud" aria-live="polite">{hud}</div>}
    </div>
  );
});

// ------------------------------------------------------------------ text editor overlay

function TextEditor({ t, cssPerUnit, onChange, onDone }: { t: TextEdit; cssPerUnit: number; onChange: (v: string) => void; onDone: (cancel: boolean) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { requestAnimationFrame(() => { ref.current?.focus(); ref.current?.select(); }); }, []);
  const fs = t.size * cssPerUnit;
  const lines = t.value.split('\n');
  const cols = Math.max(6, ...lines.map((l) => l.length + 1));
  const style: CSSProperties = t.kind === 'callout'
    ? { left: t.x * cssPerUnit, top: t.y * cssPerUnit, transform: 'translate(-50%, -50%)', fontSize: fs, color: colorVar(t.color), textAlign: 'center' }
    : { left: t.x * cssPerUnit - 3, top: (t.y - t.size * 0.95) * cssPerUnit - 3, fontSize: fs, color: colorVar(t.color) };
  return (
    <textarea
      ref={ref}
      className={'ink-text-input' + (t.kind === 'callout' ? ' callout' : '')}
      style={{ ...style, width: `calc(${cols}ch + 12px)` }}
      rows={lines.length}
      value={t.value}
      placeholder={t.kind === 'callout' ? 'Callout' : 'Label'}
      onChange={(e) => onChange(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onDone(false); }
        if (e.key === 'Escape') { e.preventDefault(); onDone(true); }
      }}
      onBlur={() => onDone(false)}
    />
  );
}

// ------------------------------------------------------------------ dimension value prompt

export function DimensionPrompt({ at, page, initial, onDone }: { at: { x: number; y: number }; page?: Page | null; initial: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(initial);
  const qs: QuantityInfo[] = useMemo(() => {
    if (!page) return [];
    try { return (pageQuantities(page) ?? []).filter((q) => !q.error); } catch { return []; }
  }, [page]);
  const done = useRef(false);
  const finish = (val: string | null) => { if (done.current) return; done.current = true; onDone(val); };
  const filtered = qs.filter((q) => !v || v.startsWith('{{') || q.name.toLowerCase().includes(v.toLowerCase())).slice(0, 30);
  return (
    <Popover anchor={{ x: at.x - 8, y: at.y + 8 }} onClose={() => finish(null)} width={290} className="ink-dimpop">
      <div className="ink-dimpop-head"><Ruler size={14} /> Dimension value</div>
      <form onSubmit={(e) => { e.preventDefault(); finish(v); }}>
        <input
          className="input"
          autoFocus
          value={v}
          placeholder="e.g. 4.2 m — or pick a quantity"
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') finish(null); }}
        />
      </form>
      {qs.length > 0 ? (
        <>
          <div className="menu-label"><Sigma size={11} /> Quantities on this page</div>
          <div className="ink-qlist">
            {filtered.map((q) => (
              <button key={q.name + q.blockId + q.line} className="menu-item" onClick={() => finish(`{{${q.name}}}`)}>
                <span className="mono ink-qname">{q.name}</span>
                <span className="mi-sub tnum">{q.display}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="xs muted ink-dimpop-note">Type a value with its unit. Quantities from calculation blocks on this page can be linked here and stay current.</div>
      )}
      <div className="row ink-dimpop-foot">
        <span className="xs muted">Enter to place · Esc to cancel</span>
        <span className="spacer" />
        <button className="btn sm primary" onClick={() => finish(v)}><Check size={13} /> Place</button>
      </div>
    </Popover>
  );
}

/** Callout box helper re-export for blocks. */
export { calloutBox };
