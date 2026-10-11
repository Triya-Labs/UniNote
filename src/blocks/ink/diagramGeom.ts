// Diagram geometry: ports, edge routing and label positions.
import type { DiagramEdge, DiagramNode } from '../../types';
import { symbolDef, type Side } from './stencils';

export interface P { x: number; y: number }
export interface Port { side: Side | 'c'; x: number; y: number; dx: number; dy: number }

const ORDER: Side[] = ['n', 'e', 's', 'w'];
const DIR: Record<Side, P> = { n: { x: 0, y: -1 }, e: { x: 1, y: 0 }, s: { x: 0, y: 1 }, w: { x: -1, y: 0 } };

export const snap = (v: number, g = 10) => Math.round(v / g) * g;

export function rotSteps(rot?: number) {
  return (((Math.round((rot ?? 0) / 90)) % 4) + 4) % 4;
}

/** Visual (rotated) bounding box of a node. */
export function visualBox(n: DiagramNode) {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  const swap = rotSteps(n.rot) % 2 === 1;
  const w = swap ? n.h : n.w, h = swap ? n.w : n.h;
  return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy };
}

/** World-space ports of a node (rotation applied). */
export function nodePorts(n: DiagramNode): Port[] {
  const sym = symbolDef(n.kind);
  const sides = sym.ports ?? ORDER;
  const k = rotSteps(n.rot);
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  return sides.map((s) => {
    if (s === 'c') return { side: 'c' as const, x: cx, y: cy, dx: 0, dy: 0 };
    const local = { n: { x: 0, y: -n.h / 2 }, e: { x: n.w / 2, y: 0 }, s: { x: 0, y: n.h / 2 }, w: { x: -n.w / 2, y: 0 } }[s];
    let { x, y } = local;
    for (let i = 0; i < k; i++) [x, y] = [-y, x]; // rotate 90° clockwise (screen coords)
    const ws = ORDER[(ORDER.indexOf(s) + k) % 4];
    return { side: ws, x: cx + x, y: cy + y, dx: DIR[ws].x, dy: DIR[ws].y };
  });
}

function pickPort(ports: Port[], toward: P, want?: string): Port {
  const pool = want ? ports.filter((p) => p.side === want) : ports;
  const list = pool.length ? pool : ports;
  let best = list[0], bs = Infinity;
  for (const p of list) {
    const vx = toward.x - p.x, vy = toward.y - p.y;
    const d = Math.hypot(vx, vy);
    const facing = p.side === 'c' ? 0 : (p.dx * vx + p.dy * vy) / (d || 1);
    const score = d - facing * 30 + (facing < 0 ? 60 : 0);
    if (score < bs) { bs = score; best = p; }
  }
  return best;
}

/** Choose the two ports an edge connects. */
export function edgePorts(a: DiagramNode, b: DiagramNode, e: Pick<DiagramEdge, 'fromPort' | 'toPort'>): [Port, Port] {
  const pa = nodePorts(a), pb = nodePorts(b);
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  let A = pickPort(pa, cb, e.fromPort);
  const B = pickPort(pb, A.side === 'c' ? ca : A, e.toPort);
  A = pickPort(pa, B.side === 'c' ? cb : B, e.fromPort);
  return [A, B];
}

function simplify(pts: P[]): P[] {
  const out: P[] = [];
  for (const p of pts) {
    const l = out[out.length - 1];
    if (l && Math.abs(l.x - p.x) < 0.01 && Math.abs(l.y - p.y) < 0.01) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    if ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01)) out.splice(i, 1);
  }
  return out;
}

/** Polyline for an edge between two ports. */
export function routeEdge(A: Port, B: Port, mode: 'ortho' | 'straight'): P[] {
  if (mode === 'straight') return [{ x: A.x, y: A.y }, { x: B.x, y: B.y }];
  const st = 16;
  const a1 = { x: A.x + A.dx * st, y: A.y + A.dy * st };
  const b1 = { x: B.x + B.dx * st, y: B.y + B.dy * st };
  const aH = A.side === 'c' ? Math.abs(B.x - A.x) >= Math.abs(B.y - A.y) : A.dx !== 0;
  const bH = B.side === 'c' ? aH : B.dx !== 0;
  let mid: P[];
  if (aH && bH) { const mx = (a1.x + b1.x) / 2; mid = [{ x: mx, y: a1.y }, { x: mx, y: b1.y }]; }
  else if (!aH && !bH) { const my = (a1.y + b1.y) / 2; mid = [{ x: a1.x, y: my }, { x: b1.x, y: my }]; }
  else if (aH) mid = [{ x: b1.x, y: a1.y }];
  else mid = [{ x: a1.x, y: b1.y }];
  return simplify([{ x: A.x, y: A.y }, a1, ...mid, b1, { x: B.x, y: B.y }]);
}

export function polyD(pts: P[]) {
  return 'M' + pts.map((p) => `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`).join('L');
}

/** Point halfway along a polyline (for labels). */
export function midpoint(pts: P[]): P {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (acc + d >= L / 2) {
      const t = d ? (L / 2 - acc) / d : 0;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
    }
    acc += d;
  }
  return pts[0];
}

export function arrowHead(pts: P[], size = 9): string {
  const b = pts[pts.length - 1], a = pts[pts.length - 2] ?? pts[0];
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const s = 0.42;
  const p1 = { x: b.x - size * Math.cos(ang - s), y: b.y - size * Math.sin(ang - s) };
  const p2 = { x: b.x - size * Math.cos(ang + s), y: b.y - size * Math.sin(ang + s) };
  return `M${b.x} ${b.y}L${p1.x} ${p1.y}L${p2.x} ${p2.y}Z`;
}

/** Shorten the last segment so a filled arrowhead does not overlap the line end. */
export function trimEnd(pts: P[], by: number): P[] {
  if (pts.length < 2) return pts;
  const out = pts.slice();
  const b = out[out.length - 1], a = out[out.length - 2];
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (d <= by) return out;
  out[out.length - 1] = { x: b.x - ((b.x - a.x) / d) * by, y: b.y - ((b.y - a.y) / d) * by };
  return out;
}

export function pointInBox(p: P, b: { x: number; y: number; w: number; h: number }, pad = 0) {
  return p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;
}
