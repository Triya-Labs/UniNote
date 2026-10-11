// Rendering of ink strokes as SVG, label resolution ({{quantity}}), and SVG/PNG export.
import { memo } from 'react';
import type { InkStroke, Page } from '../../types';
import { INK_COLORS } from './penStore';
import { calloutBox, centerPath, dimensionGeom, hasPressure, outlinePath, shapePathD, strokeBox, type Box } from './geom';
import { evalExpression, math, pageQuantities, parseQuantity } from '../../calc/api';

/** Theme-aware colour reference for a stored colour name. */
export const colorVar = (c: string) => ((INK_COLORS as readonly string[]).includes(c) ? `var(--pen-${c})` : c || 'var(--pen-ink)');

/** Dimension label size follows the line width (so photo annotations stay legible). */
export const dimFont = (w: number) => Math.round((9.6 + 2.2 * w) * 10) / 10;

export type LabelFn = (s: InkStroke) => { text: string; live?: boolean; title?: string; warn?: boolean } | null;

const QRE = /\{\{\s*([^}]+?)\s*\}\}/g;

/** Resolve `{{name}}` / `{{expr}}` in a dimension value against the page's quantities. */
export function resolveQuantities(text: string, page?: Page | null): { text: string; live: boolean; warn: boolean; title?: string } {
  if (!text || !text.includes('{{')) return { text, live: false, warn: false };
  const qs = page ? safeQuantities(page) : [];
  let warn = false;
  const titles: string[] = [];
  const out = text.replace(QRE, (_, expr: string) => {
    const q = qs.find((x) => x.name === expr);
    if (q && !q.error) { titles.push(`${q.name} = ${q.display}`); return q.display; }
    // expression of page quantities, e.g. {{L/2}}
    const scope: Record<string, any> = {};
    for (const x of qs) {
      if (x.error) continue;
      const pq = parseQuantity(x.display);
      if (!pq) continue;
      try { scope[x.name] = pq.unit ? math.unit(pq.value, pq.unit) : pq.value; } catch { /* skip */ }
    }
    const r = evalExpression(expr, scope);
    if (!r.error && r.display) { titles.push(`${expr} = ${r.display}`); return r.display; }
    warn = true;
    return `${expr} = ?`;
  });
  return { text: out, live: true, warn, title: titles.length ? titles.join(' · ') + ' (from this page)' : 'Quantity not found on this page' };
}

function safeQuantities(page: Page) {
  try { return pageQuantities(page) ?? []; } catch { return []; }
}

export const defaultLabels = (page?: Page | null): LabelFn => (s) => {
  if (!s.text) return null;
  if (s.shape === 'dimension') {
    const r = resolveQuantities(s.text, page);
    return { text: r.text, live: r.live, warn: r.warn, title: r.live ? r.title : undefined };
  }
  return { text: s.text };
};

interface StrokeProps {
  s: InkStroke;
  label?: LabelFn;
  className?: string;
}

/** One stroke as SVG. */
export const StrokeEl = memo(function StrokeEl({ s, label, className = '' }: StrokeProps) {
  const col = colorVar(s.color);
  const cls = 'ink-s ' + className;
  if (s.tool === 'highlighter') {
    return <path className={cls + ' ink-hl'} data-id={s.id} d={s.shape ? shapePathD(s) : centerPath(s.points)} stroke={col} strokeWidth={s.width} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  }
  switch (s.shape) {
    case 'line':
    case 'arrow':
    case 'rect':
    case 'ellipse':
      return <path className={cls} data-id={s.id} d={shapePathD(s)} stroke={col} strokeWidth={s.width} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case 'dimension': {
      const [a, b] = s.points;
      if (!b) return null;
      const g = dimensionGeom(a, b, s.width);
      const l = label?.(s) ?? (s.text ? { text: s.text } : null);
      return (
        <g className={cls + ' ink-dim'} data-id={s.id}>
          <path d={g.ext} stroke={col} strokeWidth={Math.max(0.6, s.width * 0.6)} fill="none" strokeLinecap="round" opacity={0.75} />
          <path d={g.line} stroke={col} strokeWidth={s.width} fill="none" strokeLinecap="round" />
          <path d={g.heads} fill={col} stroke="none" />
          {l && l.text && (
            <text
              className={'ink-label ink-dim-label' + (l.live ? ' live' : '') + (l.warn ? ' warn' : '')}
              x={g.label.x}
              y={g.label.y}
              transform={`rotate(${g.label.angle.toFixed(2)} ${g.label.x.toFixed(1)} ${g.label.y.toFixed(1)})`}
              textAnchor="middle"
              fontSize={dimFont(s.width)}
              fill={l.warn ? 'var(--amber)' : l.live ? 'var(--accent)' : col}
              data-id={s.id}
            >
              {l.title && <title>{l.title}</title>}
              {l.text}
            </text>
          )}
        </g>
      );
    }
    case 'text': {
      const p = s.points[0];
      const lines = (s.text ?? '').split('\n');
      return (
        <text className={cls + ' ink-label ink-text'} data-id={s.id} x={p.x} y={p.y} fontSize={s.width} fill={col}>
          {lines.map((t, i) => <tspan key={i} x={p.x} dy={i ? s.width * 1.25 : 0}>{t || ' '}</tspan>)}
        </text>
      );
    }
    case 'callout': {
      const a = s.points[0];
      const bx = calloutBox(s);
      const cx = bx.x + bx.w / 2, cy = bx.y + bx.h / 2;
      // leader from the anchor to the nearest box edge point
      const ex = Math.max(bx.x, Math.min(a.x, bx.x + bx.w)), ey = Math.max(bx.y, Math.min(a.y, bx.y + bx.h));
      const inside = a.x > bx.x && a.x < bx.x + bx.w && a.y > bx.y && a.y < bx.y + bx.h;
      const lines = (s.text ?? '').split('\n');
      const fs = s.width;
      const lw = Math.max(1.2, fs / 9);
      return (
        <g className={cls + ' ink-callout'} data-id={s.id}>
          {!inside && <path d={`M${a.x} ${a.y}L${ex === a.x && ey === a.y ? cx : ex} ${ex === a.x && ey === a.y ? cy : ey}`} stroke={col} strokeWidth={lw} />}
          <circle cx={a.x} cy={a.y} r={lw * 2.2} fill={col} />
          <rect x={bx.x} y={bx.y} width={bx.w} height={bx.h} rx={fs * 0.35} fill="var(--paper)" fillOpacity={0.92} stroke={col} strokeWidth={lw} />
          <text className="ink-label" x={cx} y={bx.y + fs * 0.35 + fs} fontSize={fs} fill={col} textAnchor="middle">
            {lines.map((t, i) => <tspan key={i} x={cx} dy={i ? fs * 1.3 : 0}>{t || ' '}</tspan>)}
          </text>
        </g>
      );
    }
    default:
      if (hasPressure(s)) return <path className={cls} data-id={s.id} d={outlinePath(s.points, s.width)} fill={col} />;
      return <path className={cls} data-id={s.id} d={centerPath(s.points)} stroke={col} strokeWidth={s.width} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  }
});

/** All strokes; highlighter below pen. Memoised on the strokes array identity. */
export const StrokesLayer = memo(function StrokesLayer({ strokes, label, hidden, snapped }: { strokes: InkStroke[]; label?: LabelFn; hidden?: Set<string>; snapped?: string | null }) {
  const hl = strokes.filter((s) => s.tool === 'highlighter');
  const pens = strokes.filter((s) => s.tool !== 'highlighter');
  return (
    <g className="ink-strokes">
      {hl.map((s) => (hidden?.has(s.id) ? null : <StrokeEl key={s.id} s={s} label={label} />))}
      {pens.map((s) => (hidden?.has(s.id) ? null : <StrokeEl key={s.id} s={s} label={label} className={snapped === s.id ? 'ink-snapped' : ''} />))}
    </g>
  );
});

export function strokesBox(strokes: InkStroke[]): Box | null {
  let b: Box | null = null;
  for (const s of strokes) {
    const x = strokeBox(s);
    b = b ? { x: Math.min(b.x, x.x), y: Math.min(b.y, x.y), w: Math.max(b.x + b.w, x.x + x.w) - Math.min(b.x, x.x), h: Math.max(b.y + b.h, x.y + x.h) - Math.min(b.y, x.y) } : x;
  }
  return b;
}

// ------------------------------------------------------------------ export

/** Fixed light-paper palette used in exported files (exports do not follow the screen theme). */
const EXPORT_VARS: Record<string, string> = {
  'pen-ink': '#1c2230', 'pen-blue': '#2a59a3', 'pen-red': '#b83a28', 'pen-green': '#2c7a4b', 'pen-amber': '#d39a1c',
  'pen-violet': '#6b4fb3', 'pen-teal': '#1d7c7a', ink: '#1c2230', 'ink-2': '#464e5f', 'ink-3': '#7a8191', 'ink-4': '#a8adb8',
  paper: '#fffdf8', 'paper-2': '#faf7f0', accent: '#2a59a3', amber: '#b77b12', red: '#b83a28', green: '#2c7a4b',
  line: '#e4dfd3', 'line-2': '#d6cfbf', 'line-strong': '#bdb4a1', grid: 'rgba(42,89,163,0.10)', 'grid-strong': 'rgba(42,89,163,0.2)',
  raised: '#ffffff', 'accent-soft': 'rgba(42,89,163,0.09)', 'font-ui': 'Inter, system-ui, sans-serif', 'font-mono': 'monospace',
  'amber-soft': 'rgba(201,138,27,0.13)', 'accent-soft-2': 'rgba(42,89,163,0.16)', 'red-soft': 'rgba(184,58,40,0.09)', 'green-soft': 'rgba(44,122,75,0.1)',
  violet: '#6b4fb3', teal: '#1d7c7a'
};

/** Serialise a live SVG element as a standalone SVG document with resolved colours. */
export function svgToString(svg: SVGSVGElement, opts: { width?: number; height?: number; background?: string; strip?: string } = {}): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll(opts.strip ?? '.ink-noexport').forEach((n) => n.remove());
  const vb = svg.viewBox.baseVal;
  const w = opts.width ?? vb.width, h = opts.height ?? vb.height;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(Math.round(w)));
  clone.setAttribute('height', String(Math.round(h)));
  clone.removeAttribute('class');
  clone.removeAttribute('style');
  let s = new XMLSerializer().serializeToString(clone);
  const cs = getComputedStyle(document.documentElement);
  s = s.replace(/var\(--([\w-]+)\)/g, (_, n: string) => EXPORT_VARS[n] ?? (cs.getPropertyValue('--' + n).trim() || '#000'));
  const style = `<style>text{font-family:Inter,system-ui,sans-serif}.ink-hl{opacity:.38}.ink-label{paint-order:stroke;stroke:#fffdf8;stroke-width:3px;stroke-linejoin:round}</style>`;
  s = s.replace(/^<svg([^>]*)>/, (m) => m + style + (opts.background ? `<rect x="${vb.x}" y="${vb.y}" width="${vb.width}" height="${vb.height}" fill="${opts.background}"/>` : ''));
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + s;
}

/** Rasterise an SVG document string to a PNG blob. */
export async function svgStringToPng(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Could not render the drawing')); img.src = url; });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(width * scale));
    c.height = Math.max(1, Math.round(height * scale));
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Copy a PNG to the clipboard; falls back to a download. Returns 'copied' | 'downloaded'. */
export async function copyPng(blob: Blob, name = 'ink.png'): Promise<'copied' | 'downloaded'> {
  try {
    const CI = (window as any).ClipboardItem;
    if (CI && navigator.clipboard?.write) {
      await navigator.clipboard.write([new CI({ 'image/png': blob })]);
      return 'copied';
    }
  } catch { /* fall through */ }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return 'downloaded';
}

/** Standalone SVG for a set of strokes (used by lasso copy). */
export function strokesSvgDoc(svgEl: SVGSVGElement, ids: Set<string>, box: Box, pad = 10): { svg: string; w: number; h: number } {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  // keep only the selected strokes
  clone.querySelectorAll('[data-id]').forEach((n) => {
    const id = n.getAttribute('data-id')!;
    if (!ids.has(id) && n.parentElement?.closest('[data-id]') == null) n.remove();
  });
  clone.querySelectorAll('.ink-noexport, .ink-bg').forEach((n) => n.remove());
  const x = box.x - pad, y = box.y - pad, w = box.w + 2 * pad, h = box.h + 2 * pad;
  clone.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  const tmp = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  tmp.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  tmp.innerHTML = clone.innerHTML;
  return { svg: svgToString(tmp as SVGSVGElement, { width: w, height: h, background: '#fffdf8' }), w, h };
}
