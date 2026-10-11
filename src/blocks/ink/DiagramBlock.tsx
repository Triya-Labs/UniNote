import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  Undo2, Redo2, MoreHorizontal, Download, Trash2, RotateCw, Type, ArrowRight, Minus, CornerDownRight, Spline,
  ChevronDown, Copy
} from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { DiagramData, DiagramEdge, DiagramNode } from '../../types';
import { uid } from '../../util/id';
import { toast } from '../../store';
import { Menu, type MenuEntry } from '../../ui/Popover';
import { svgToString, svgStringToPng } from '../../features/ink/render';
import { PACKS, packDef, symbolDef, SymbolPreview, type SymbolDef, type StencilId } from './stencils';
import { edgePorts, routeEdge, polyD, midpoint, arrowHead, trimEnd, nodePorts, visualBox, snap, pointInBox, type P } from './diagramGeom';
import { Caption, saveAs, fileSlug } from './shared';
import './ink.css';

export const DIAGRAM_W = 720;

type Sel = { kind: 'node' | 'edge'; id: string } | null;
type Model = { nodes: DiagramNode[]; edges: DiagramEdge[] };
type Drag =
  | { mode: 'move'; id: string; start: P; ox: number; oy: number; moved: boolean; pointer: number }
  | { mode: 'resize'; id: string; corner: string; start: P; box: { x: number; y: number; w: number; h: number }; pointer: number }
  | { mode: 'connect'; from: string; fromPort?: string; start: P; pointer: number };

const HIST = new Map<string, { past: Model[]; future: Model[] }>();
const hist = (k: string) => { let h = HIST.get(k); if (!h) { h = { past: [], future: [] }; HIST.set(k, h); } return h; };

export function DiagramBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<DiagramData>) {
  const d = block.data;
  const W = d.width ?? DIAGRAM_W;
  const [liveH, setLiveH] = useState<number | null>(null);
  const H = liveH ?? d.height ?? 320;
  const pack = packDef(d.stencil);
  const routing = d.routing ?? pack.edge.routing;
  const svgRef = useRef<SVGSVGElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [over, setOver] = useState<Partial<Record<string, Partial<DiagramNode>>>>({});
  const [conn, setConn] = useState<{ from: string; to: P; target?: string } | null>(null);
  const [edit, setEdit] = useState<Sel>(null);
  const [menu, setMenu] = useState<{ el: HTMLElement; kind: 'pack' | 'more' } | null>(null);
  const [k, setK] = useState(1); // css px per design unit
  const [, setTick] = useState(0);
  const drag = useRef<Drag | null>(null);
  const modelRef = useRef<Model>({ nodes: d.nodes, edges: d.edges });
  modelRef.current = { nodes: d.nodes ?? [], edges: d.edges ?? [] };

  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const m = () => { const w = el.getBoundingClientRect().width; if (w) setK(w / W); };
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W]);

  useEffect(() => {
    if (focus != null) { wrap.current?.focus({ preventScroll: true }); clearFocus(); }
  }, [focus]); // eslint-disable-line

  const nodes = useMemo(() => (d.nodes ?? []).map((n) => (over[n.id] ? { ...n, ...over[n.id] } : n)), [d.nodes, over]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // ---------------------------------------------------------------- model changes (with undo)
  const commit = useCallback((m: Partial<Model>) => {
    const h = hist(block.id);
    h.past.push(modelRef.current);
    if (h.past.length > 100) h.past.shift();
    h.future = [];
    update(m);
    setTick((t) => t + 1);
  }, [block.id, update]);
  const undo = () => {
    const h = hist(block.id);
    const p = h.past.pop();
    if (!p) return;
    h.future.push(modelRef.current);
    update(p);
    setSel(null);
    setTick((t) => t + 1);
  };
  const redo = () => {
    const h = hist(block.id);
    const n = h.future.pop();
    if (!n) return;
    h.past.push(modelRef.current);
    update(n);
    setTick((t) => t + 1);
  };

  const toDesign = (e: { clientX: number; clientY: number }): P => {
    const m = svgRef.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };

  const addNode = (sym: SymbolDef, at?: P) => {
    const list = modelRef.current.nodes;
    let c = at;
    if (!c) {
      // next free spot: walk a grid until nothing overlaps
      c = { x: 90, y: 110 };
      for (let i = 0; i < 60; i++) {
        const box = { x: c.x - sym.w / 2, y: c.y - sym.h / 2, w: sym.w, h: sym.h };
        if (!list.some((n) => { const b = visualBox(n); return box.x < b.x + b.w + 10 && box.x + box.w + 10 > b.x && box.y < b.y + b.h + 10 && box.y + box.h + 10 > b.y; })) break;
        c = { x: c.x + 150 > W - 60 ? 90 : c.x + 150, y: c.x + 150 > W - 60 ? c.y + 100 : c.y };
      }
    }
    if (sym.compound === 'member') {
      const j = symbolDef('joint');
      const a: DiagramNode = { id: uid(), kind: 'joint', x: snap(c.x - 60) - j.w / 2, y: snap(c.y + 30) - j.h / 2, w: j.w, h: j.h, label: '' };
      const b: DiagramNode = { id: uid(), kind: 'joint', x: snap(c.x + 60) - j.w / 2, y: snap(c.y - 30) - j.h / 2, w: j.w, h: j.h, label: '' };
      commit({ nodes: [...list, a, b], edges: [...modelRef.current.edges, { id: uid(), from: a.id, to: b.id, arrow: false }] });
      setSel({ kind: 'node', id: b.id });
      return;
    }
    const n: DiagramNode = { id: uid(), kind: sym.id, x: snap(c.x - sym.w / 2), y: snap(c.y - sym.h / 2), w: sym.w, h: sym.h, label: sym.text ?? '' };
    commit({ nodes: [...list, n] });
    setSel({ kind: 'node', id: n.id });
    wrap.current?.focus({ preventScroll: true });
  };

  // ---------------------------------------------------------------- pointer
  function onDown(e: React.PointerEvent<SVGSVGElement>) {
    if (!editable || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const t = e.target as Element;
    const p = toDesign(e);
    wrap.current?.focus({ preventScroll: true });
    const handle = t.closest('[data-handle]');
    const port = t.closest('[data-port]');
    const nodeEl = t.closest('[data-node]');
    const edgeEl = t.closest('[data-edge]');
    if (handle && sel?.kind === 'node') {
      const n = byId.get(sel.id);
      if (!n) return;
      e.preventDefault();
      svgRef.current!.setPointerCapture(e.pointerId);
      drag.current = { mode: 'resize', id: n.id, corner: handle.getAttribute('data-handle')!, start: p, box: visualBox(n), pointer: e.pointerId };
      return;
    }
    if (port) {
      e.preventDefault();
      svgRef.current!.setPointerCapture(e.pointerId);
      const from = port.getAttribute('data-for')!;
      drag.current = { mode: 'connect', from, fromPort: port.getAttribute('data-port') || undefined, start: p, pointer: e.pointerId };
      setConn({ from, to: p });
      return;
    }
    if (nodeEl) {
      const id = nodeEl.getAttribute('data-node')!;
      const n = byId.get(id)!;
      // touch: let the page scroll unless the node is already selected
      if (e.pointerType === 'touch' && !(sel?.kind === 'node' && sel.id === id)) { setSel({ kind: 'node', id }); return; }
      e.preventDefault();
      setSel({ kind: 'node', id });
      drag.current = { mode: 'move', id, start: p, ox: n.x, oy: n.y, moved: false, pointer: e.pointerId };
      return;
    }
    if (edgeEl) { setSel({ kind: 'edge', id: edgeEl.getAttribute('data-edge')! }); return; }
    setSel(null);
  }

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const g = drag.current;
    if (!g || e.pointerId !== g.pointer) return;
    const p = toDesign(e);
    if (g.mode === 'move') {
      const dx = p.x - g.start.x, dy = p.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) < 3) return;
      if (!g.moved) { try { svgRef.current!.setPointerCapture(e.pointerId); } catch { /* */ } } // lazily, so double-click still targets the node
      g.moved = true;
      setOver({ [g.id]: { x: e.altKey ? Math.round(g.ox + dx) : snap(g.ox + dx), y: e.altKey ? Math.round(g.oy + dy) : snap(g.oy + dy) } });
    } else if (g.mode === 'resize') {
      const b = g.box;
      let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
      if (g.corner.includes('w')) x0 = Math.min(snap(p.x), x1 - 10);
      if (g.corner.includes('e')) x1 = Math.max(snap(p.x), x0 + 10);
      if (g.corner.includes('n')) y0 = Math.min(snap(p.y), y1 - 10);
      if (g.corner.includes('s')) y1 = Math.max(snap(p.y), y0 + 10);
      const n = byId.get(g.id);
      if (!n) return;
      const swap = Math.round((n.rot ?? 0) / 90) % 2 !== 0;
      const vw = x1 - x0, vh = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const w = swap ? vh : vw, h = swap ? vw : vh;
      setOver({ [g.id]: { x: cx - w / 2, y: cy - h / 2, w, h } });
    } else if (g.mode === 'connect') {
      const target = nodes.find((n) => n.id !== g.from && pointInBox(p, visualBox(n), 8));
      setConn({ from: g.from, to: p, target: target?.id });
    }
  }

  function onUp(e: React.PointerEvent<SVGSVGElement>) {
    const g = drag.current;
    if (!g || e.pointerId !== g.pointer) return;
    drag.current = null;
    if (g.mode === 'move' || g.mode === 'resize') {
      const o = over[g.id];
      setOver({});
      if (o && (g.mode === 'resize' || g.moved)) commit({ nodes: modelRef.current.nodes.map((n) => (n.id === g.id ? { ...n, ...o } : n)) });
    } else if (g.mode === 'connect') {
      const c = conn;
      setConn(null);
      if (c?.target) {
        const tn = byId.get(c.target)!;
        const p = toDesign(e);
        const near = nodePorts(tn).filter((q) => q.side !== 'c').sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
        const toPort = near && Math.hypot(near.x - p.x, near.y - p.y) < 14 ? (near.side as DiagramEdge['toPort']) : undefined;
        const fromPort = g.fromPort && g.fromPort !== 'c' ? (g.fromPort as DiagramEdge['fromPort']) : undefined;
        const edge: DiagramEdge = { id: uid(), from: g.from, to: c.target, arrow: pack.edge.arrow, ...(fromPort ? { fromPort } : {}), ...(toPort ? { toPort } : {}) };
        commit({ edges: [...modelRef.current.edges, edge] });
        setSel({ kind: 'edge', id: edge.id });
      }
    }
  }

  // ---------------------------------------------------------------- keyboard
  function onKey(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input,textarea')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (mod && key === 'z') { stop(); if (editable) (e.shiftKey ? redo : undo)(); return; }
    if (mod && key === 'y') { stop(); if (editable) redo(); return; }
    if (!sel || !editable) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { stop(); removeSel(); return; }
    if (e.key === 'Escape') { stop(); setSel(null); return; }
    if (e.key === 'Enter' || e.key === 'F2') { stop(); setEdit(sel); return; }
    if (sel.kind === 'node') {
      const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
      if (arrows[key]) {
        stop();
        const st = e.altKey ? 1 : 10;
        const [dx, dy] = arrows[key];
        commit({ nodes: modelRef.current.nodes.map((n) => (n.id === sel.id ? { ...n, x: n.x + dx * st, y: n.y + dy * st } : n)) });
        return;
      }
      if (mod && key === 'd') { stop(); duplicate(); return; }
      if (key === 'r' && !mod) { stop(); rotate(); return; }
    }
  }

  function removeSel() {
    if (!sel) return;
    const m = modelRef.current;
    if (sel.kind === 'node') commit({ nodes: m.nodes.filter((n) => n.id !== sel.id), edges: m.edges.filter((x) => x.from !== sel.id && x.to !== sel.id) });
    else commit({ edges: m.edges.filter((x) => x.id !== sel.id) });
    setSel(null);
  }
  function rotate() {
    if (sel?.kind !== 'node') return;
    commit({ nodes: modelRef.current.nodes.map((n) => (n.id === sel.id ? { ...n, rot: ((n.rot ?? 0) + 90) % 360 } : n)) });
  }
  function duplicate() {
    if (sel?.kind !== 'node') return;
    const n = modelRef.current.nodes.find((x) => x.id === sel.id);
    if (!n) return;
    const c = { ...n, id: uid(), x: n.x + 20, y: n.y + 20 };
    commit({ nodes: [...modelRef.current.nodes, c] });
    setSel({ kind: 'node', id: c.id });
  }
  const patchEdge = (id: string, p: Partial<DiagramEdge>) => commit({ edges: modelRef.current.edges.map((x) => (x.id === id ? { ...x, ...p } : x)) });

  // ---------------------------------------------------------------- render pieces
  const edgeGeom = (e: DiagramEdge) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) return null;
    const [A, B] = edgePorts(a, b, e);
    const pts = routeEdge(A, B, e.routing ?? routing);
    return { pts, mid: midpoint(pts) };
  };

  const ew = pack.edge.width;
  const canvas = (interactive: boolean) => (
    <>
      <rect className="ink-bg dg-bg" width={W} height={H} fill="var(--paper)" />
      {interactive && editable && <rect className="ink-noexport dg-grid" width={W} height={H} fill={`url(#dg-dots-${block.id})`} />}
      <defs>
        <pattern id={`dg-dots-${block.id}`} width={20} height={20} patternUnits="userSpaceOnUse">
          <circle cx={10} cy={10} r={0.9} fill="var(--grid-strong)" />
        </pattern>
      </defs>
      <g className="dg-edges">
        {(d.edges ?? []).map((e) => {
          const g = edgeGeom(e);
          if (!g) return null;
          const isSel = sel?.kind === 'edge' && sel.id === e.id;
          const arrow = e.arrow ?? pack.edge.arrow;
          const line = arrow ? trimEnd(g.pts, 6) : g.pts;
          const col = isSel && interactive ? 'var(--accent)' : 'var(--ink-2)';
          const truss = d.stencil === 'truss' && !arrow;
          return (
            <g key={e.id} data-edge={e.id} className={'dg-edge' + (isSel ? ' sel' : '')}>
              {interactive && <path d={polyD(g.pts)} stroke="transparent" strokeWidth={14} fill="none" className="dg-edge-hit" />}
              <path d={polyD(line)} stroke={col} strokeWidth={truss ? ew : isSel ? ew + 0.5 : ew} strokeDasharray={e.dashed ? '6 4' : undefined} fill="none" strokeLinejoin="round" strokeLinecap="round" />
              {arrow && <path d={arrowHead(g.pts, 10)} fill={col} />}
              {e.label && (edit?.kind !== 'edge' || edit.id !== e.id) && (
                <text x={g.mid.x} y={g.mid.y} className="dg-elabel" textAnchor="middle" dominantBaseline="central" fontSize={12}>{e.label}</text>
              )}
            </g>
          );
        })}
        {conn && (() => {
          const a = byId.get(conn.from);
          if (!a) return null;
          const t = conn.target ? byId.get(conn.target) : null;
          const pts = t ? routeEdge(...edgePorts(a, t, {}), routing) : [{ x: a.x + a.w / 2, y: a.y + a.h / 2 }, conn.to];
          return <path className="ink-noexport dg-conn" d={polyD(pts)} fill="none" />;
        })()}
      </g>
      <g className="dg-nodes">
        {nodes.map((n) => {
          const sym = symbolDef(n.kind);
          const vb = visualBox(n);
          const at = sym.labelAt ?? 'center';
          const isSel = interactive && sel?.kind === 'node' && sel.id === n.id;
          const lines = (n.label || '').split('\n');
          const ly = at === 'below' ? vb.y + vb.h + 13 : at === 'above' ? vb.y - 8 - (lines.length - 1) * 15 : vb.cy - ((lines.length - 1) * 15) / 2;
          const fs = at === 'center' ? (sym.w < 50 ? 12 : 13.5) : 12;
          return (
            <g key={n.id} data-node={n.id} className={'dg-node' + (isSel ? ' sel' : '') + (conn?.target === n.id ? ' target' : '')}
              onDoubleClick={() => editable && setEdit({ kind: 'node', id: n.id })}>
              <g transform={`translate(${n.x} ${n.y})` + (n.rot ? ` rotate(${n.rot} ${n.w / 2} ${n.h / 2})` : '')}>
                <rect width={n.w} height={n.h} fill="transparent" className="dg-hit" />
                {sym.draw(n.w, n.h)}
              </g>
              {at !== 'none' && n.label && (edit?.kind !== 'node' || edit.id !== n.id) && (
                <text className={'dg-label ' + at} x={vb.cx} y={ly} textAnchor="middle" dominantBaseline={at === 'center' ? 'central' : 'auto'} fontSize={fs}>
                  {lines.map((l, i) => <tspan key={i} x={vb.cx} dy={i ? 15 : 0}>{l}</tspan>)}
                </text>
              )}
              {interactive && editable && (
                <g className="ink-noexport dg-ports">
                  {nodePorts(n).map((p) => (
                    <circle key={p.side + p.x} data-port={p.side} data-for={n.id} className={'dg-port' + (conn?.target === n.id ? ' hot' : '')} cx={p.x} cy={p.y} r={Math.max(4, 5 / k)} />
                  ))}
                </g>
              )}
            </g>
          );
        })}
      </g>
      {interactive && editable && (
        <g className="ink-noexport dg-chrome">
          {sel?.kind === 'node' && byId.get(sel.id) && (() => {
            const b = visualBox(byId.get(sel.id)!);
            const r = Math.max(3.5, 4.5 / k);
            return (
              <g className="dg-selbox">
                <rect x={b.x - 4} y={b.y - 4} width={b.w + 8} height={b.h + 8} rx={4} />
                {[['nw', b.x - 4, b.y - 4], ['ne', b.x + b.w + 4, b.y - 4], ['sw', b.x - 4, b.y + b.h + 4], ['se', b.x + b.w + 4, b.y + b.h + 4]].map(([c, x, y]) => (
                  <rect key={c as string} data-handle={c} className={'dg-handle h-' + c} x={(x as number) - r} y={(y as number) - r} width={2 * r} height={2 * r} rx={1.5} />
                ))}
              </g>
            );
          })()}
        </g>
      )}
    </>
  );

  // ---------------------------------------------------------------- static
  if (ctx.print || ctx.embedded) {
    return (
      <figure className="diagram static">
        <div className="diagram-frame">
          <svg className="ink-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={d.caption || 'Diagram'}>{canvas(false)}</svg>
        </div>
        <Caption value={d.caption} onChange={() => {}} editable={false} pageId={page.id} print />
      </figure>
    );
  }

  const exportFile = async (kind: 'svg' | 'png') => {
    const svg = svgRef.current;
    if (!svg) return;
    const doc = svgToString(svg, { width: W, height: H });
    const name = fileSlug(d.caption, 'diagram');
    if (kind === 'svg') saveAs(name + '.svg', doc);
    else {
      try { saveAs(name + '.png', await svgStringToPng(doc, W, H, 2)); }
      catch { toast('Could not render the PNG', { tone: 'err' }); }
    }
  };

  const onResizeDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY, h0 = H;
    let h = h0;
    const move = (ev: PointerEvent) => { h = Math.round(Math.max(120, Math.min(1600, h0 + (ev.clientY - y0) / k)) / 10) * 10; setLiveH(h); };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      setLiveH(null);
      if (h !== h0) update({ height: h });
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };

  const moreItems: MenuEntry[] = [
    { heading: 'Diagram' },
    ...(editable ? [
      { label: routing === 'ortho' ? 'Straight connectors' : 'Right-angle connectors', icon: routing === 'ortho' ? Minus : CornerDownRight, sub: 'Default routing for this diagram', onSelect: () => update({ routing: routing === 'ortho' ? 'straight' : 'ortho' }) }
    ] : []),
    { label: 'Export SVG', icon: Download, onSelect: () => exportFile('svg') },
    { label: 'Export PNG', icon: Download, onSelect: () => exportFile('png') },
    ...(editable ? ['-' as const, { label: 'Clear diagram', icon: Trash2, danger: true, disabled: !nodes.length, onSelect: () => commit({ nodes: [], edges: [] }) }] : [])
  ];
  const packItems: MenuEntry[] = [{ heading: 'Stencil pack' }, ...PACKS.map((p) => ({ label: p.label, sub: p.id === d.stencil ? 'Current' : `${p.symbols.length} symbols`, onSelect: () => update({ stencil: p.id as StencilId }) }))];

  const selNode = sel?.kind === 'node' ? byId.get(sel.id) : undefined;
  const selEdge = sel?.kind === 'edge' ? (d.edges ?? []).find((x) => x.id === sel.id) : undefined;
  const h = hist(block.id);

  // floating selection toolbar position (css px within the frame)
  let barPos: CSSProperties | null = null;
  if (selNode) {
    const b = visualBox(selNode);
    const below = (b.y - 10) * k < 96; // keep clear of the tray
    barPos = { left: b.cx * k, top: below ? (b.y + b.h + 12) * k + 34 : (b.y - 10) * k };
  }
  if (selEdge) {
    const g = edgeGeom(selEdge);
    if (g) { const below = (g.mid.y - 14) * k < 96; barPos = { left: g.mid.x * k, top: below ? (g.mid.y + 14) * k + 34 : (g.mid.y - 14) * k }; }
  }

  return (
    <figure className={'diagram' + (editable ? ' editable' : '') + (sel ? ' has-sel' : '') + (conn ? ' connecting' : '')}>
      <div ref={wrap} className="diagram-frame" tabIndex={0} onKeyDown={onKey} aria-label={d.caption ? `Diagram: ${d.caption}` : 'Diagram'}>
        <svg
          ref={svgRef}
          className="ink-svg dg-svg"
          viewBox={`0 0 ${W} ${H}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={(e) => {
            if (!editable || (e.target as Element).closest('[data-node],[data-edge]')) return;
            addNode(symbolDef(pack.symbols[0].id), toDesign(e));
          }}
          onClick={(e) => { const ed = (e.target as Element).closest('[data-edge]'); if (ed && e.detail === 2 && editable) setEdit({ kind: 'edge', id: ed.getAttribute('data-edge')! }); }}
        >
          {canvas(true)}
        </svg>
        {editable && (
          <div className="dg-tray" onPointerDown={(e) => e.stopPropagation()}>
            <button className="btn sm dg-pack" onClick={(e) => setMenu({ el: e.currentTarget, kind: 'pack' })} title="Stencil pack">
              {pack.label} <ChevronDown size={11} />
            </button>
            <div className="dg-syms" role="toolbar" aria-label={pack.label + ' symbols'}>
              {pack.symbols.map((s) => <TraySymbol key={s.id} s={s} svg={svgRef} onAdd={(at) => addNode(s, at && toDesign(at))} />)}
            </div>
            <span className="spacer" />
            <button className="btn icon sm" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!h.past.length} onClick={undo}><Undo2 size={15} /></button>
            <button className="btn icon sm" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!h.future.length} onClick={redo}><Redo2 size={15} /></button>
            <button className="btn icon sm" title="More" aria-label="More diagram actions" onClick={(e) => setMenu({ el: e.currentTarget, kind: 'more' })}><MoreHorizontal size={15} /></button>
          </div>
        )}
        {nodes.length === 0 && editable && <div className="sketch-hint">Drag a symbol from the tray · drag from a port to connect</div>}
        {editable && barPos && !edit && !drag.current && (
          <div className="ink-seltools dg-bar" style={{ ...barPos, transform: 'translate(-50%, -100%)' }} onPointerDown={(e) => e.stopPropagation()}>
            <button className="btn icon sm" title="Edit label (Enter)" aria-label="Edit label" onClick={() => setEdit(sel)}><Type size={14} /></button>
            {selNode && <button className="btn icon sm" title="Rotate 90° (R)" aria-label="Rotate" onClick={rotate}><RotateCw size={14} /></button>}
            {selNode && <button className="btn icon sm" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={duplicate}><Copy size={14} /></button>}
            {selEdge && (
              <>
                <button className="btn icon sm" aria-pressed={selEdge.arrow ?? pack.edge.arrow} title="Arrowhead" aria-label="Arrowhead" onClick={() => patchEdge(selEdge.id, { arrow: !(selEdge.arrow ?? pack.edge.arrow) })}><ArrowRight size={14} /></button>
                <button className="btn icon sm" title={(selEdge.routing ?? routing) === 'ortho' ? 'Make straight' : 'Make right-angled'} aria-label="Routing" onClick={() => patchEdge(selEdge.id, { routing: (selEdge.routing ?? routing) === 'ortho' ? 'straight' : 'ortho' })}>
                  {(selEdge.routing ?? routing) === 'ortho' ? <CornerDownRight size={14} /> : <Spline size={14} />}
                </button>
                <button className="btn icon sm" aria-pressed={!!selEdge.dashed} title="Dashed" aria-label="Dashed" onClick={() => patchEdge(selEdge.id, { dashed: !selEdge.dashed })}><span className="dg-dash" /></button>
              </>
            )}
            <span className="ink-sep" />
            <button className="btn icon sm danger" title="Delete (Del)" aria-label="Delete" onClick={removeSel}><Trash2 size={14} /></button>
          </div>
        )}
        {edit && (() => {
          if (edit.kind === 'node') {
            const n = byId.get(edit.id);
            if (!n) return null;
            const b = visualBox(n);
            const at = symbolDef(n.kind).labelAt ?? 'center';
            const y = at === 'below' ? b.y + b.h + 12 : at === 'above' ? b.y - 12 : b.cy;
            return <LabelInput key={edit.id} value={n.label} x={b.cx * k} y={y * k} w={Math.max(90, b.w * k)} onDone={(v) => { setEdit(null); wrap.current?.focus({ preventScroll: true }); if (v != null && v !== n.label) commit({ nodes: modelRef.current.nodes.map((x) => (x.id === n.id ? { ...x, label: v } : x)) }); }} />;
          }
          const e = (d.edges ?? []).find((x) => x.id === edit.id);
          const g = e && edgeGeom(e);
          if (!e || !g) return null;
          return <LabelInput key={edit.id} value={e.label ?? ''} x={g.mid.x * k} y={g.mid.y * k} w={110} placeholder="Label" onDone={(v) => { setEdit(null); wrap.current?.focus({ preventScroll: true }); if (v != null && v !== (e.label ?? '')) patchEdge(e.id, { label: v || undefined }); }} />;
        })()}
        {editable && (
          <div className="sketch-resize" onPointerDown={onResizeDown} title="Drag to resize" aria-label="Resize diagram" role="separator">
            <span />
          </div>
        )}
      </div>
      <Caption value={d.caption} onChange={(caption) => update({ caption })} editable={editable} pageId={page.id} />
      {menu && <Menu anchor={menu.el} items={menu.kind === 'pack' ? packItems : moreItems} onClose={() => setMenu(null)} width={240} placement={menu.kind === 'pack' ? 'bottom-start' : 'bottom-end'} />}
    </figure>
  );
}

function LabelInput({ value, x, y, w, onDone, placeholder = 'Label' }: { value: string; x: number; y: number; w: number; onDone: (v: string | null) => void; placeholder?: string }) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const fin = (r: string | null) => { if (!done.current) { done.current = true; onDone(r); } };
  return (
    <input
      className="dg-label-input"
      autoFocus
      value={v}
      placeholder={placeholder}
      style={{ left: x, top: y, width: w }}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') fin(v.trim()); if (e.key === 'Escape') fin(null); }}
      onBlur={() => fin(v.trim())}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}

/** A symbol in the tray: click to add, or drag onto the canvas. */
function TraySymbol({ s, svg, onAdd }: { s: SymbolDef; svg: React.RefObject<SVGSVGElement | null>; onAdd: (at?: { clientX: number; clientY: number }) => void }) {
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moved = true;
      setGhost({ x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', cancel);
      setGhost(null);
      if (!moved) { onAdd(); return; }
      const r = svg.current?.getBoundingClientRect();
      if (r && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) onAdd({ clientX: ev.clientX, clientY: ev.clientY });
    };
    const cancel = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); setGhost(null); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', cancel);
  };
  return (
    <>
      <button className="dg-sym" title={s.label + ' — click or drag onto the diagram'} aria-label={'Add ' + s.label} onPointerDown={onDown}>
        <SymbolPreview s={s} />
        <span className="dg-sym-label">{s.label}</span>
      </button>
      {ghost && createPortal(<div className="dg-ghost" style={{ left: ghost.x, top: ghost.y }}><SymbolPreview s={s} size={48} /></div>, document.body)}
    </>
  );
}
