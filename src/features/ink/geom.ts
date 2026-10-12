// Ink geometry: smoothing, outlines, shapes, hit testing, straightening and transforms. Pure functions.
import type { InkPoint, InkStroke } from '../../types';

export type Pt = InkPoint;
export interface Box { x: number; y: number; w: number; h: number }

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function bboxOf(pts: Pt[]): Box {
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function unionBox(a: Box | null, b: Box): Box {
  if (!a) return b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function hasPressure(s: InkStroke) {
  return s.points.length > 1 && s.points.some((p) => p.p != null);
}

// ------------------------------------------------------------------ freehand

/** Drop near-duplicate points and gently low-pass the rest (keeps the first and last point exact). */
export function streamline(pts: Pt[], t = 0.42): Pt[] {
  if (pts.length < 3) return pts.slice();
  const out: Pt[] = [pts[0]];
  let prev = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    if (dist(p, prev) < 0.6) continue;
    const q = { x: prev.x + (p.x - prev.x) * (1 - t), y: prev.y + (p.y - prev.y) * (1 - t), p: p.p };
    out.push(q);
    prev = q;
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Smooth centre-line path through points (quadratic curves through midpoints). */
export function centerPath(raw: Pt[]): string {
  const pts = streamline(raw);
  if (!pts.length) return '';
  if (pts.length === 1 || (pts.length === 2 && dist(pts[0], pts[1]) < 0.5)) {
    const p = pts[0];
    return `M${r1(p.x)} ${r1(p.y)}l0.01 0`;
  }
  let d = `M${r1(pts[0].x)} ${r1(pts[0].y)}`;
  if (pts.length === 2) return d + `L${r1(pts[1].x)} ${r1(pts[1].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    d += `Q${r1(a.x)} ${r1(a.y)} ${r1((a.x + b.x) / 2)} ${r1((a.y + b.y) / 2)}`;
  }
  const l = pts[pts.length - 1];
  return d + `L${r1(l.x)} ${r1(l.y)}`;
}

/** Filled outline of a pressure-sensitive stroke (variable width, round caps). */
export function outlinePath(raw: Pt[], size: number): string {
  const pts = streamline(raw, 0.35);
  const n = pts.length;
  const radius = (p?: number) => (size / 2) * (0.38 + 0.95 * Math.min(1, Math.max(0, p ?? 0.5)));
  if (n < 2) {
    const p = pts[0];
    if (!p) return '';
    const r = radius(p.p);
    return `M${r1(p.x - r)} ${r1(p.y)}a${r2(r)} ${r2(r)} 0 1 0 ${r2(2 * r)} 0a${r2(r)} ${r2(r)} 0 1 0 ${r2(-2 * r)} 0Z`;
  }
  // smoothed radii
  const rs = pts.map((p) => radius(p.p));
  const sr = rs.map((_, i) => (rs[Math.max(0, i - 1)] + 2 * rs[i] + rs[Math.min(n - 1, i + 1)]) / 4);
  // gentle taper on the first/last few points so pen strokes start and end softly
  for (let i = 0; i < Math.min(3, n); i++) {
    const k = 0.7 + 0.1 * i;
    sr[i] *= k;
    sr[n - 1 - i] *= Math.max(k, 0.8);
  }
  const L: Pt[] = [], R: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b.x - a.x, ty = b.y - a.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    const nx = -ty, ny = tx;
    L.push({ x: pts[i].x + nx * sr[i], y: pts[i].y + ny * sr[i] });
    R.push({ x: pts[i].x - nx * sr[i], y: pts[i].y - ny * sr[i] });
  }
  const curve = (arr: Pt[]) => {
    let d = '';
    for (let i = 1; i < arr.length - 1; i++) {
      const a = arr[i], b = arr[i + 1];
      d += `Q${r1(a.x)} ${r1(a.y)} ${r1((a.x + b.x) / 2)} ${r1((a.y + b.y) / 2)}`;
    }
    const l = arr[arr.length - 1];
    return d + `L${r1(l.x)} ${r1(l.y)}`;
  };
  const re = sr[n - 1], rsx = sr[0];
  const Rr = R.slice().reverse();
  return (
    `M${r1(L[0].x)} ${r1(L[0].y)}` + curve(L) +
    `A${r2(re)} ${r2(re)} 0 0 0 ${r1(Rr[0].x)} ${r1(Rr[0].y)}` + curve(Rr) +
    `A${r2(rsx)} ${r2(rsx)} 0 0 0 ${r1(L[0].x)} ${r1(L[0].y)}Z`
  );
}

// ------------------------------------------------------------------ shapes

export function boxOfShape(s: InkStroke): { cx: number; cy: number; w: number; h: number; rot: number } {
  const [a, b] = s.points;
  const bb = b ?? a;
  return { cx: (a.x + bb.x) / 2, cy: (a.y + bb.y) / 2, w: Math.abs(bb.x - a.x), h: Math.abs(bb.y - a.y), rot: s.rot ?? 0 };
}

function rotPt(x: number, y: number, cx: number, cy: number, r: number): Pt {
  if (!r) return { x, y };
  const c = Math.cos(r), s = Math.sin(r);
  const dx = x - cx, dy = y - cy;
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
}

export function rectCorners(s: InkStroke): Pt[] {
  const { cx, cy, w, h, rot } = boxOfShape(s);
  return [
    rotPt(cx - w / 2, cy - h / 2, cx, cy, rot), rotPt(cx + w / 2, cy - h / 2, cx, cy, rot),
    rotPt(cx + w / 2, cy + h / 2, cx, cy, rot), rotPt(cx - w / 2, cy + h / 2, cx, cy, rot)
  ];
}

export function ellipsePoints(s: InkStroke, n = 48): Pt[] {
  const { cx, cy, w, h, rot } = boxOfShape(s);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    out.push(rotPt(cx + (w / 2) * Math.cos(t), cy + (h / 2) * Math.sin(t), cx, cy, rot));
  }
  return out;
}

/** Arrowhead wing points for a line a→b (open chevron at b). */
export function arrowWings(a: Pt, b: Pt, size: number): [Pt, Pt] {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const s = 0.45;
  return [
    { x: b.x - size * Math.cos(ang - s), y: b.y - size * Math.sin(ang - s) },
    { x: b.x - size * Math.cos(ang + s), y: b.y - size * Math.sin(ang + s) }
  ];
}

export const arrowSize = (w: number) => Math.max(9, w * 5);

/** Path `d` for the geometric shapes (line, arrow, rect, ellipse). */
export function shapePathD(s: InkStroke): string {
  const [a, b0] = s.points;
  const b = b0 ?? a;
  switch (s.shape) {
    case 'line':
      return `M${r1(a.x)} ${r1(a.y)}L${r1(b.x)} ${r1(b.y)}`;
    case 'arrow': {
      const [w1, w2] = arrowWings(a, b, arrowSize(s.width));
      return `M${r1(a.x)} ${r1(a.y)}L${r1(b.x)} ${r1(b.y)}M${r1(w1.x)} ${r1(w1.y)}L${r1(b.x)} ${r1(b.y)}L${r1(w2.x)} ${r1(w2.y)}`;
    }
    case 'rect': {
      const c = rectCorners(s);
      return `M${c.map((p) => `${r1(p.x)} ${r1(p.y)}`).join('L')}Z`;
    }
    case 'ellipse': {
      const { cx, cy, w, h, rot } = boxOfShape(s);
      const rx = Math.max(0.5, w / 2), ry = Math.max(0.5, h / 2);
      const p1 = rotPt(cx - rx, cy, cx, cy, rot), p2 = rotPt(cx + rx, cy, cx, cy, rot);
      const deg = r1((rot * 180) / Math.PI);
      return `M${r1(p1.x)} ${r1(p1.y)}A${r2(rx)} ${r2(ry)} ${deg} 1 0 ${r1(p2.x)} ${r1(p2.y)}A${r2(rx)} ${r2(ry)} ${deg} 1 0 ${r1(p1.x)} ${r1(p1.y)}Z`;
    }
    default:
      return centerPath(s.points);
  }
}

/** Dimension line geometry. */
export function dimensionGeom(a: Pt, b: Pt, w = 1.4) {
  const len = dist(a, b) || 1;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const nx = -uy, ny = ux;
  const ext = 9 + w * 2;
  const head = Math.min(len / 3, 8 + w * 2.5);
  const hw = head * 0.32;
  const tri = (p: Pt, dir: 1 | -1) => {
    // tip at p, pointing outward along -dir*u
    const bx = p.x + dir * ux * head, by = p.y + dir * uy * head;
    return `M${r1(p.x)} ${r1(p.y)}L${r1(bx + nx * hw)} ${r1(by + ny * hw)}L${r1(bx - nx * hw)} ${r1(by - ny * hw)}Z`;
  };
  let ang = (Math.atan2(uy, ux) * 180) / Math.PI;
  if (ang > 90 || ang <= -90) ang += 180;
  if (ang > 180) ang -= 360;
  const ar = (ang * Math.PI) / 180;
  const gap = 4 + w * 1.4;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  return {
    line: `M${r1(a.x)} ${r1(a.y)}L${r1(b.x)} ${r1(b.y)}`,
    ext: `M${r1(a.x + nx * ext)} ${r1(a.y + ny * ext)}L${r1(a.x - nx * ext)} ${r1(a.y - ny * ext)}M${r1(b.x + nx * ext)} ${r1(b.y + ny * ext)}L${r1(b.x - nx * ext)} ${r1(b.y - ny * ext)}`,
    heads: tri(a, 1) + tri(b, -1),
    label: { x: mx + Math.sin(ar) * gap, y: my - Math.cos(ar) * gap, angle: ang },
    len
  };
}

/** Rough text box for hit testing and selection (font size = width). */
export function textBox(s: InkStroke): Box {
  const fs = s.width || 15;
  const lines = (s.text || ' ').split('\n');
  const w = Math.max(...lines.map((l) => l.length)) * fs * 0.56 + 4;
  const h = lines.length * fs * 1.25;
  const p = s.points[0];
  return { x: p.x - 2, y: p.y - fs * 0.95, w, h };
}

export function calloutBox(s: InkStroke): Box {
  const fs = s.width || 15;
  const lines = (s.text || ' ').split('\n');
  const w = Math.max(...lines.map((l) => l.length)) * fs * 0.56 + fs * 1.2;
  const h = lines.length * fs * 1.3 + fs * 0.7;
  const b = s.points[1] ?? s.points[0];
  return { x: b.x - w / 2, y: b.y - h / 2, w, h };
}

/** Polyline approximating any stroke, for hit testing, lasso and bounds. */
export function strokePolyline(s: InkStroke): Pt[] {
  switch (s.shape) {
    case 'rect': { const c = rectCorners(s); return [...c, c[0]]; }
    case 'ellipse': return ellipsePoints(s, 32);
    case 'text': {
      const b = textBox(s);
      return [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }, { x: b.x, y: b.y }];
    }
    case 'callout': {
      const b = calloutBox(s);
      return [s.points[0], { x: b.x + b.w / 2, y: b.y + b.h / 2 }, { x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }, { x: b.x, y: b.y }];
    }
    default: return s.points;
  }
}

export function strokeBox(s: InkStroke): Box {
  const b = bboxOf(strokePolyline(s));
  const pad = s.shape === 'text' || s.shape === 'callout' ? 0 : s.shape === 'dimension' ? 12 : s.width / 2 + (s.shape === 'arrow' ? arrowSize(s.width) : 0);
  return { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
}

function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Distance from p to the stroke (0 inside text boxes). */
export function strokeDistance(s: InkStroke, p: Pt): number {
  if (s.shape === 'text' || s.shape === 'callout') {
    const b = s.shape === 'text' ? textBox(s) : calloutBox(s);
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return 0;
  }
  const pl = strokePolyline(s);
  if (pl.length === 1) return dist(pl[0], p) - s.width / 2;
  let m = Infinity;
  for (let i = 1; i < pl.length; i++) m = Math.min(m, segDist(p, pl[i - 1], pl[i]));
  return m - s.width / 2;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Strokes enclosed by a lasso loop (≥ 60 % of their sample points inside). */
export function lassoSelect(strokes: InkStroke[], loop: Pt[]): string[] {
  if (loop.length < 3) return [];
  return strokes
    .filter((s) => {
      const pl = strokePolyline(s);
      const samples = pl.length > 40 ? pl.filter((_, i) => i % Math.ceil(pl.length / 40) === 0) : pl;
      const inside = samples.filter((p) => pointInPolygon(p, loop)).length;
      return inside / samples.length >= 0.6;
    })
    .map((s) => s.id);
}

export function transformStroke(s: InkStroke, f: (p: Pt) => Pt, k = 1): InkStroke {
  return {
    ...s,
    points: s.points.map((p) => {
      const q = f(p);
      return p.p != null ? { x: r2(q.x), y: r2(q.y), p: p.p } : { x: r2(q.x), y: r2(q.y) };
    }),
    width: k === 1 ? s.width : r2(s.width * k)
  };
}

// ------------------------------------------------------------------ straightening (hold still)

function pathLength(pts: Pt[]) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}

function resample(pts: Pt[], n: number): Pt[] {
  const L = pathLength(pts);
  if (L === 0) return [pts[0]];
  const step = L / (n - 1);
  const out: Pt[] = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    const b = pts[i];
    let d = dist(a, b);
    while (acc + d >= step && d > 0) {
      const t = (step - acc) / d;
      const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      out.push(q);
      a = q;
      d = dist(a, b);
      acc = 0;
    }
    acc += d;
  }
  while (out.length < n) out.push(pts[pts.length - 1]);
  return out.slice(0, n);
}

function douglasPeucker(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  let idx = 0, m = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > m) { m = d; idx = i; }
  }
  if (m <= eps) return [pts[0], pts[pts.length - 1]];
  const l = douglasPeucker(pts.slice(0, idx + 1), eps);
  const r = douglasPeucker(pts.slice(idx), eps);
  return [...l.slice(0, -1), ...r];
}

export type Straightened = Pick<InkStroke, 'shape' | 'points' | 'rot'>;

/**
 * Geometry for "hold still to straighten": a nearly straight stroke becomes a line, a closed loop becomes an ellipse
 * (or circle), or a rectangle when it has four corners. Returns null when nothing fits (the stroke stays freehand).
 */
export function straighten(raw: Pt[]): Straightened | null {
  if (raw.length < 4) return null;
  const pts = raw.map((p) => ({ x: p.x, y: p.y }));
  const L = pathLength(pts);
  const a = pts[0], b = pts[pts.length - 1];
  const chord = dist(a, b);
  const bb = bboxOf(pts);
  const diag = Math.hypot(bb.w, bb.h);
  if (L < 12) return null;

  // Nearly straight → line.
  let maxDev = 0;
  for (const p of pts) maxDev = Math.max(maxDev, segDist(p, a, b));
  if (chord > 10 && chord / L > 0.9 && maxDev < Math.max(3, chord * 0.07)) {
    let end = { ...b };
    // Snap to horizontal / vertical / 45° when within 4°.
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const snapTo = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
    if (Math.abs(ang - snapTo) < (4 * Math.PI) / 180) end = { x: a.x + chord * Math.cos(snapTo), y: a.y + chord * Math.sin(snapTo) };
    return { shape: 'line', points: [{ x: r2(a.x), y: r2(a.y) }, { x: r2(end.x), y: r2(end.y) }] };
  }

  // Closed loop?
  const closed = chord < Math.max(16, diag * 0.22) && L > diag * 1.6 && bb.w > 8 && bb.h > 8;
  if (!closed) return null;

  const loop = resample(pts, 72);
  // Rectangle: simplify the loop; four ~right-angle corners.
  const far = loop.reduce((m, p, i) => (dist(p, loop[0]) > dist(loop[m], loop[0]) ? i : m), 0);
  const eps = diag * 0.075;
  const s1 = douglasPeucker(loop.slice(0, far + 1), eps);
  const s2 = douglasPeucker([...loop.slice(far), loop[0]], eps);
  let poly = [...s1.slice(0, -1), ...s2.slice(0, -1)];
  // remove nearly-collinear vertices (and the seam if the start was mid-edge)
  const angAt = (arr: Pt[], i: number) => {
    const p = arr[(i - 1 + arr.length) % arr.length], q = arr[i], r = arr[(i + 1) % arr.length];
    const v1 = Math.atan2(p.y - q.y, p.x - q.x), v2 = Math.atan2(r.y - q.y, r.x - q.x);
    let d = Math.abs(v1 - v2);
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d; // interior angle
  };
  for (let guard = 0; guard < 10 && poly.length > 3; guard++) {
    const i = poly.findIndex((_, k) => angAt(poly, k) > (155 * Math.PI) / 180 || dist(poly[k], poly[(k + 1) % poly.length]) < diag * 0.08);
    if (i < 0) break;
    poly = poly.filter((_, k) => k !== i);
  }
  const isRect = poly.length === 4 && poly.every((_, k) => Math.abs(angAt(poly, k) - Math.PI / 2) < (28 * Math.PI) / 180);
  // A polygon with clear corners that is not a rectangle (a triangle, a pentagon…) stays freehand.
  if (!isRect && poly.length <= 6 && poly.every((_, k) => angAt(poly, k) < (125 * Math.PI) / 180)) return null;

  if (isRect) {
    // Orientation from the average edge direction (mod 90°).
    let sx = 0, sy = 0;
    for (let k = 0; k < 4; k++) {
      const p = poly[k], q = poly[(k + 1) % 4];
      const t = Math.atan2(q.y - p.y, q.x - p.x) * 4; // fold 90° symmetry
      const w = dist(p, q);
      sx += Math.cos(t) * w; sy += Math.sin(t) * w;
    }
    let rot = Math.atan2(sy, sx) / 4;
    if (Math.abs(rot) < (10 * Math.PI) / 180) rot = 0;
    const cx = poly.reduce((s, p) => s + p.x, 0) / 4, cy = poly.reduce((s, p) => s + p.y, 0) / 4;
    // extent of the drawn loop in the rotated frame (trimmed so overshoot does not inflate it)
    const us: number[] = [], vs: number[] = [];
    for (const p of loop) {
      const q = rotPt(p.x, p.y, cx, cy, -rot);
      us.push(q.x - cx); vs.push(q.y - cy);
    }
    us.sort((x, y) => x - y); vs.sort((x, y) => x - y);
    const q = (arr: number[], f: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(f * (arr.length - 1))))];
    const u0 = q(us, 0.03), u1 = q(us, 0.97), v0 = q(vs, 0.03), v1 = q(vs, 0.97);
    const ccx = cx + (u0 + u1) / 2, ccy = cy + (v0 + v1) / 2;
    const c = rotPt(ccx, ccy, cx, cy, rot);
    const w = u1 - u0, h = v1 - v0;
    return {
      shape: 'rect',
      points: [{ x: r2(c.x - w / 2), y: r2(c.y - h / 2) }, { x: r2(c.x + w / 2), y: r2(c.y + h / 2) }],
      rot: rot ? Math.round(rot * 10000) / 10000 : undefined
    };
  }

  // Ellipse via principal axes.
  const mx = loop.reduce((s, p) => s + p.x, 0) / loop.length;
  const my = loop.reduce((s, p) => s + p.y, 0) / loop.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of loop) { sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; sxy += (p.x - mx) * (p.y - my); }
  let rot = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let us: number[] = [], vs: number[] = [];
  const proj = (r: number) => {
    us = []; vs = [];
    for (const p of loop) { const q = rotPt(p.x, p.y, mx, my, -r); us.push(q.x - mx); vs.push(q.y - my); }
  };
  proj(rot);
  const rad = (arr: number[]) => (Math.max(...arr) - Math.min(...arr)) / 2;
  let rx = rad(us), ry = rad(vs);
  // near-circle → circle; near-axis → no rotation
  if (Math.min(rx, ry) / Math.max(rx, ry) > 0.86) {
    const r = (rx + ry) / 2;
    rx = ry = r;
    rot = 0;
  } else {
    let deg = ((rot * 180) / Math.PI) % 90;
    if (Math.abs(deg) < 9 || Math.abs(deg) > 81) {
      rot = 0;
      proj(0);
      rx = rad(us); ry = rad(vs);
    }
  }
  const ucx = (Math.max(...us) + Math.min(...us)) / 2, vcy = (Math.max(...vs) + Math.min(...vs)) / 2;
  const c = rotPt(mx + ucx, my + vcy, mx, my, rot);
  return {
    shape: 'ellipse',
    points: [{ x: r2(c.x - rx), y: r2(c.y - ry) }, { x: r2(c.x + rx), y: r2(c.y + ry) }],
    rot: rot ? Math.round(rot * 10000) / 10000 : undefined
  };
}
