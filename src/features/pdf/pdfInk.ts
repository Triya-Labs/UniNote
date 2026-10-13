// Pure helpers for ink over PDF pages: page-relative coordinates, render-scale caps and the clip-time stroke filter.
// Kept free of React and pdf.js so they can be unit-tested.
import type { InkStroke } from '../../types';
import { centerPath, outlinePath, shapePathD, dimensionGeom, strokeBox, calloutBox, hasPressure, type Box } from '../ink/geom';

/** Design width of a PDF page's ink layer: strokes are stored in these units so zoom never changes them. */
export const PDF_INK_W = 1000;

/** The pixel budget of one canvas. iOS Safari refuses canvases above 16 777 216 px; keep headroom for rounding. */
export const MAX_CANVAS_PIXELS = 16_000_000;
/** Longest edge of a thumbnail / clip canvas. */
export const MAX_THUMB_EDGE = 4096;

/** `db.meta` key holding the ink of a PDF file that has no Library source yet. */
export const pdfInkKey = (fileId: string) => 'pdfink:' + fileId;

/** Design size of a page's ink layer from its PDF page size (points). Width is always PDF_INK_W. */
export function inkDesignSize(pageW: number, pageH: number): { w: number; h: number } {
  const ratio = pageW > 0 && pageH > 0 ? pageH / pageW : Math.SQRT2;
  return { w: PDF_INK_W, h: Math.round(PDF_INK_W * ratio * 100) / 100 };
}

/** Design units per nominal CSS px at 100 % zoom (so a 2 px pen is 2 pt on the page). */
export const inkUnit = (pageW: number) => (pageW > 0 ? PDF_INK_W / pageW : 1);

/** A point on the rendered page (CSS px from its top-left, `renderedW` × `renderedH`) → ink design units. */
export function pxToInk(px: number, py: number, renderedW: number, renderedH: number, design: { w: number; h: number }) {
  return { x: (px / renderedW) * design.w, y: (py / renderedH) * design.h };
}

/** Ink design units → CSS px on a page rendered at `renderedW` × `renderedH`. */
export function inkToPx(x: number, y: number, renderedW: number, renderedH: number, design: { w: number; h: number }) {
  return { x: (x / design.w) * renderedW, y: (y / design.h) * renderedH };
}

/** A page-fraction rectangle [x, y, w, h] (as the reader stores highlights and clips) → a design-unit box. */
export function fracRectToInk(r: number[], design: { w: number; h: number }): Box {
  return { x: r[0] * design.w, y: r[1] * design.h, w: r[2] * design.w, h: r[3] * design.h };
}

/**
 * The effective canvas scale for a page: `min(zoom × dpr, limit)` such that the canvas never exceeds `maxPixels`
 * and (optionally) `maxEdge` on its long edge. `pageW` / `pageH` are the page size at scale 1 (points).
 */
export function capRenderScale(zoom: number, dpr: number, pageW: number, pageH: number, opts: { maxPixels?: number; maxEdge?: number } = {}): number {
  const maxPixels = opts.maxPixels ?? MAX_CANVAS_PIXELS;
  const want = Math.max(0.01, zoom * dpr);
  if (!(pageW > 0) || !(pageH > 0)) return want;
  let cap = Math.sqrt(maxPixels / (pageW * pageH));
  if (opts.maxEdge) cap = Math.min(cap, opts.maxEdge / Math.max(pageW, pageH));
  // Round down a hair so floor(w·s) × floor(h·s) stays within budget after pixel rounding.
  return Math.min(want, Math.floor(cap * 10000) / 10000);
}

const boxesIntersect = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The strokes whose extent touches a design-unit rectangle (what a figure clip should carry along). */
export function strokesInRect(strokes: InkStroke[], rect: Box): InkStroke[] {
  if (!(rect.w > 0) || !(rect.h > 0)) return [];
  return strokes.filter((s) => {
    const b = strokeBox(s);
    const pad = s.width / 2;
    return boxesIntersect({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad }, rect);
  });
}

/** Compact a page → strokes map for storage (no empty pages). */
export function compactInk(ink: Record<number, InkStroke[]>): Record<number, InkStroke[]> {
  const out: Record<number, InkStroke[]> = {};
  for (const [k, v] of Object.entries(ink)) if (v && v.length) out[Number(k)] = v;
  return out;
}

export const inkIsEmpty = (ink: Record<number, InkStroke[]> | undefined | null) => !ink || Object.values(ink).every((v) => !v || !v.length);

/** Built-in fallbacks for the theme colour names when no stylesheet is available (e.g. tests, workers). */
export const INK_FALLBACK: Record<string, string> = {
  ink: '#1c2230', blue: '#2a59a3', red: '#c2403a', green: '#2f8a4c', amber: '#c98a1b', violet: '#6b4fbb', teal: '#1f8a8a'
};

/** Resolve a stroke colour name to a CSS colour using the computed `--pen-*` variables of `el`, else the fallbacks. */
export function inkColorResolver(el?: Element | null): (c: string) => string {
  const cache = new Map<string, string>();
  return (c: string) => {
    if (!c) return INK_FALLBACK.ink;
    if (!(c in INK_FALLBACK)) return c; // literal CSS colour
    let v = cache.get(c);
    if (v) return v;
    try {
      v = el ? getComputedStyle(el).getPropertyValue('--pen-' + c).trim() : '';
    } catch { v = ''; }
    if (!v || v.startsWith('var(')) v = INK_FALLBACK[c];
    cache.set(c, v);
    return v;
  };
}

type Ctx2D = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'scale' | 'stroke' | 'fill' | 'fillText' | 'fillRect' | 'strokeRect' | 'beginPath' | 'moveTo' | 'lineTo' | 'arc'> & {
  lineWidth: number; strokeStyle: any; fillStyle: any; globalAlpha: number; globalCompositeOperation: any; lineCap: any; lineJoin: any; font: string; textAlign: any; textBaseline: any;
};

/**
 * Draw strokes onto a canvas whose pixel size is `pxW` × `pxH` for a page of design size `design`.
 * Used when a clipped figure must carry the ink drawn over it. Text is drawn with the UI font; `{{quantities}}`
 * in dimension labels are left as typed (the pane resolves those live).
 */
export function drawStrokesOnCanvas(ctx: Ctx2D, strokes: InkStroke[], pxW: number, pxH: number, design: { w: number; h: number }, color: (c: string) => string = inkColorResolver(null)) {
  if (!strokes.length) return;
  const P = (d: string) => new Path2D(d);
  ctx.save();
  ctx.scale(pxW / design.w, pxH / design.h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const ordered = [...strokes.filter((s) => s.tool === 'highlighter'), ...strokes.filter((s) => s.tool !== 'highlighter')];
  for (const s of ordered) {
    const col = color(s.color);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = s.width;
    if (s.tool === 'highlighter') {
      ctx.globalAlpha = 0.42;
      ctx.globalCompositeOperation = 'multiply';
      ctx.stroke(P(s.shape ? shapePathD(s) : centerPath(s.points)));
    } else {
      switch (s.shape) {
        case 'line': case 'arrow': case 'rect': case 'ellipse':
          ctx.stroke(P(shapePathD(s)));
          break;
        case 'dimension': {
          const [a, b] = s.points;
          if (!b) break;
          const g = dimensionGeom(a, b, s.width);
          ctx.globalAlpha = 0.75; ctx.lineWidth = Math.max(0.6, s.width * 0.6); ctx.stroke(P(g.ext));
          ctx.globalAlpha = 1; ctx.lineWidth = s.width; ctx.stroke(P(g.line));
          ctx.fill(P(g.heads));
          if (s.text) {
            const fs = Math.round((9.6 + 2.2 * s.width) * 10) / 10;
            ctx.font = `500 ${fs}px Inter, system-ui, sans-serif`;
            ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
            ctx.fillText(s.text, g.label.x, g.label.y);
          }
          break;
        }
        case 'text': {
          const p = s.points[0];
          ctx.font = `500 ${s.width}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
          (s.text ?? '').split('\n').forEach((t, i) => ctx.fillText(t, p.x, p.y + i * s.width * 1.25));
          break;
        }
        case 'callout': {
          const a = s.points[0];
          const bx = calloutBox(s);
          const fs = s.width;
          const lw = Math.max(1.2, fs / 9);
          const cx = bx.x + bx.w / 2;
          const ex = Math.max(bx.x, Math.min(a.x, bx.x + bx.w)), ey = Math.max(bx.y, Math.min(a.y, bx.y + bx.h));
          ctx.lineWidth = lw;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey); ctx.stroke();
          ctx.beginPath(); ctx.arc(a.x, a.y, lw * 2.2, 0, Math.PI * 2); ctx.fill();
          ctx.save(); ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(bx.x, bx.y, bx.w, bx.h); ctx.restore();
          ctx.strokeRect(bx.x, bx.y, bx.w, bx.h);
          ctx.font = `500 ${fs}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
          (s.text ?? '').split('\n').forEach((t, i) => ctx.fillText(t, cx, bx.y + fs * 0.35 + fs + i * fs * 1.3));
          break;
        }
        default:
          if (hasPressure(s)) ctx.fill(P(outlinePath(s.points, s.width)));
          else ctx.stroke(P(centerPath(s.points)));
      }
    }
    ctx.restore();
  }
  ctx.restore();
}
