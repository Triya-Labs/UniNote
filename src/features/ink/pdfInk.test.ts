import { describe, it, expect } from 'vitest';
import type { InkStroke } from '../../types';
import {
  PDF_INK_W, MAX_CANVAS_PIXELS, MAX_THUMB_EDGE, inkDesignSize, inkUnit, pxToInk, inkToPx, fracRectToInk,
  capRenderScale, strokesInRect, compactInk, inkIsEmpty, pdfInkKey, inkColorResolver, drawStrokesOnCanvas
} from '../pdf/pdfInk';

const stroke = (pts: [number, number][], extra: Partial<InkStroke> = {}): InkStroke => ({
  id: 's' + Math.random().toString(36).slice(2, 7), tool: 'pen', color: 'ink', width: 2, points: pts.map(([x, y]) => ({ x, y })), ...extra
});

describe('page-relative ink coordinates', () => {
  const letter = { w: 612, h: 792 };
  const design = inkDesignSize(letter.w, letter.h);

  it('uses a fixed design width and keeps the page aspect', () => {
    expect(design.w).toBe(PDF_INK_W);
    expect(design.h).toBeCloseTo((792 / 612) * 1000, 1);
    expect(inkDesignSize(0, 0).h).toBeGreaterThan(0); // never degenerate
  });

  it('round-trips px → ink → px at a given zoom', () => {
    const renderedW = 612 * 1.5, renderedH = 792 * 1.5;
    const p = pxToInk(300, 500, renderedW, renderedH, design);
    const back = inkToPx(p.x, p.y, renderedW, renderedH, design);
    expect(back.x).toBeCloseTo(300, 6);
    expect(back.y).toBeCloseTo(500, 6);
  });

  it('is independent of zoom: the same ink point lands at proportional pixels', () => {
    const p = { x: 250, y: 400 };
    const a = inkToPx(p.x, p.y, 612, 792, design);
    const b = inkToPx(p.x, p.y, 612 * 2, 792 * 2, design);
    expect(b.x).toBeCloseTo(a.x * 2, 6);
    expect(b.y).toBeCloseTo(a.y * 2, 6);
    // and a stroke drawn at 2× maps back to the same ink units as one drawn at 1×
    const u1 = pxToInk(a.x, a.y, 612, 792, design);
    const u2 = pxToInk(b.x, b.y, 612 * 2, 792 * 2, design);
    expect(u1.x).toBeCloseTo(u2.x, 6);
    expect(u1.y).toBeCloseTo(u2.y, 6);
  });

  it('maps the page corners to the design box', () => {
    expect(pxToInk(0, 0, 100, 130, design)).toEqual({ x: 0, y: 0 });
    const c = pxToInk(100, 130, 100, 130, design);
    expect(c.x).toBeCloseTo(design.w);
    expect(c.y).toBeCloseTo(design.h);
  });

  it('converts a fractional highlight rect to a design box', () => {
    const b = fracRectToInk([0.25, 0.5, 0.5, 0.25], design);
    expect(b).toEqual({ x: 250, y: design.h / 2, w: 500, h: design.h / 4 });
  });

  it('scales pen widths so 2 px at 100 % is 2 pt on the page', () => {
    expect(inkUnit(612) * 612).toBeCloseTo(PDF_INK_W);
    expect(inkUnit(0)).toBe(1);
  });
});

describe('capRenderScale', () => {
  const within = (s: number, w: number, h: number, budget = MAX_CANVAS_PIXELS) => Math.floor(w * s) * Math.floor(h * s) <= budget;

  it('leaves small renders alone', () => {
    expect(capRenderScale(1, 2, 612, 792)).toBe(2);
    expect(capRenderScale(1.5, 1, 612, 792)).toBe(1.5);
  });

  it('caps zoom × dpr so the canvas stays within the pixel budget', () => {
    // 5× zoom on a 3× display of a Letter page would be 612·15 × 792·15 ≈ 109 M px.
    const s = capRenderScale(5, 3, 612, 792);
    expect(s).toBeLessThan(15);
    expect(within(s, 612, 792)).toBe(true);
    // and it uses nearly all of the budget rather than being over-conservative
    expect(612 * s * 792 * s).toBeGreaterThan(MAX_CANVAS_PIXELS * 0.98);
  });

  it('respects a custom budget and the iOS hard limit', () => {
    const s = capRenderScale(8, 2, 1000, 1000, { maxPixels: 16_777_216 });
    expect(within(s, 1000, 1000, 16_777_216)).toBe(true);
    expect(s).toBeCloseTo(4.096, 3);
  });

  it('caps the long edge for thumbnails and clips', () => {
    const s = capRenderScale(10, 1, 2000, 500, { maxEdge: MAX_THUMB_EDGE });
    expect(2000 * s).toBeLessThanOrEqual(MAX_THUMB_EDGE);
    expect(within(s, 2000, 500)).toBe(true);
    // a tall poster page: the edge cap binds before the pixel budget does
    const t = capRenderScale(4, 2, 600, 3000, { maxEdge: 4096 });
    expect(3000 * t).toBeLessThanOrEqual(4096);
  });

  it('never returns zero or a negative scale', () => {
    expect(capRenderScale(0, 0, 612, 792)).toBeGreaterThan(0);
    expect(capRenderScale(1, 1, 0, 0)).toBe(1);
  });
});

describe('strokesInRect (clip carries its ink along)', () => {
  const inside = stroke([[100, 100], [150, 140], [200, 180]]);
  const outside = stroke([[800, 800], [900, 900]]);
  const crossing = stroke([[50, 150], [400, 150]]); // enters the box from the left
  const rect = { x: 90, y: 90, w: 200, h: 200 };

  it('keeps strokes inside or crossing the rectangle and drops the rest', () => {
    const got = strokesInRect([inside, outside, crossing], rect);
    expect(got.map((s) => s.id)).toEqual([inside.id, crossing.id]);
  });

  it('counts a thick stroke whose body touches the box', () => {
    const thick = stroke([[80, 80], [80, 85]], { width: 30 }); // centre just outside, body inside
    expect(strokesInRect([thick], rect)).toHaveLength(1);
    const thin = stroke([[80, 80], [80, 85]], { width: 1 });
    expect(strokesInRect([thin], rect)).toHaveLength(0);
  });

  it('handles shapes by their geometry', () => {
    const box = stroke([[0, 0], [95, 95]], { shape: 'rect' });
    const far = stroke([[500, 500], [600, 600]], { shape: 'ellipse' });
    expect(strokesInRect([box, far], rect).map((s) => s.id)).toEqual([box.id]);
  });

  it('returns nothing for a degenerate rectangle', () => {
    expect(strokesInRect([inside], { x: 0, y: 0, w: 0, h: 10 })).toEqual([]);
  });
});

describe('storage helpers', () => {
  it('compacts empty pages away and detects emptiness', () => {
    const s = stroke([[1, 1], [2, 2]]);
    expect(compactInk({ 1: [], 2: [s], 3: [] })).toEqual({ 2: [s] });
    expect(inkIsEmpty({ 1: [], 4: [] })).toBe(true);
    expect(inkIsEmpty(undefined)).toBe(true);
    expect(inkIsEmpty({ 1: [s] })).toBe(false);
  });

  it('names the meta key per file', () => {
    expect(pdfInkKey('abc')).toBe('pdfink:abc');
  });

  it('resolves colour names with fallbacks and passes CSS colours through', () => {
    const c = inkColorResolver(null);
    expect(c('ink')).toMatch(/^#/);
    expect(c('#123456')).toBe('#123456');
    expect(c('')).toBe(c('ink'));
  });
});

describe('drawStrokesOnCanvas', () => {
  it('draws every stroke scaled to the canvas (smoke test with a fake context)', () => {
    const calls: string[] = [];
    (globalThis as any).Path2D ??= class { constructor(public d: string) {} };
    const ctx: any = new Proxy({}, {
      get: (_, k: string) => (k in { lineWidth: 1, strokeStyle: 1, fillStyle: 1, globalAlpha: 1, globalCompositeOperation: 1, lineCap: 1, lineJoin: 1, font: 1, textAlign: 1, textBaseline: 1 }
        ? undefined
        : (...args: any[]) => { calls.push(k + (k === 'scale' ? ':' + args.map((a) => a.toFixed(2)).join(',') : '')); }),
      set: () => true
    });
    const design = inkDesignSize(612, 792);
    const strokes = [
      stroke([[10, 10], [20, 20]]),
      stroke([[10, 10], [20, 20]], { tool: 'highlighter', width: 14 }),
      stroke([[10, 10], [60, 60]], { shape: 'arrow' }),
      stroke([[10, 10], [60, 10]], { shape: 'dimension', text: '4.2 m' }),
      stroke([[10, 10]], { shape: 'text', text: 'note', width: 15 }),
      stroke([[10, 10], [80, 60]], { shape: 'callout', text: 'see', width: 15 }),
      stroke([[10, 10], [20, 20]], { points: [{ x: 10, y: 10, p: 0.5 }, { x: 20, y: 20, p: 0.7 }] })
    ];
    drawStrokesOnCanvas(ctx, strokes, 1224, 1584, design);
    expect(calls[1]).toBe('scale:1.22,1.22'); // 1224 / 1000 on both axes (same aspect)
    expect(calls.filter((c) => c === 'stroke').length).toBeGreaterThanOrEqual(5);
    expect(calls.filter((c) => c === 'fillText').length).toBe(3);
    expect(calls.filter((c) => c === 'fill').length).toBeGreaterThanOrEqual(2); // arrow heads + pressure outline + callout dot
  });
});
