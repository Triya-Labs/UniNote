import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Settings2, Download, LineChart, AlertTriangle, Info } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { PlotData, PlotSeries, Page } from '../../types';
import { useSettings, toast } from '../../store';
import { Popover, Menu } from '../../ui/Popover';
import { download, slug } from '../../util/misc';
import { normaliseUnits, prettyUnit } from '../../calc/api';
import { linearTicks, logTicks, minuteTicks, fmtTick, fmtLogTick, clockLabel, type Ticks } from './scale';
import { buildPlotFrom, plottableTables, tableLabel, fmtG, defaultSeries, seriesColor, splitFns, PALETTE, type PlotModel, type Series } from './plotData';
import { isNumericCol } from './model';
import './data.css';

// ------------------------------------------------------------------ helpers

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const reduceMotion = () => document.documentElement.dataset.motion === 'reduce' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Scatter plots draw one marker per point; above this many the markers are thinned (the tooltip still snaps to every row). */
const MAX_MARKERS = 2000;

/** Subtle rescale animation when the data changes: the SVG is rendered at the new scale straight away and the data
 *  group is slid from the old scale with a transform on a ref, frame by frame, so React never re-renders per frame.
 *  `scale` is the final axis domain [x0, x1, y0, y1] in scale space (log10 for log axes); the rest is the plot frame. */
function useScaleTween(g: React.RefObject<SVGGElement | null>, scale: number[], frame: { X0: number; X1: number; Y0: number; Y1: number }, ms = 300) {
  const last = useRef<number[] | null>(null); // where the animation currently is (scale space)
  const key = scale.join(',') + '|' + frame.X0 + ',' + frame.X1 + ',' + frame.Y0 + ',' + frame.Y1;
  useLayoutEffect(() => {
    const el = g.current;
    const from = last.current;
    last.current = scale;
    if (!el) return;
    if (!from || from.every((v, i) => v === scale[i]) || reduceMotion() || from.some((v) => !Number.isFinite(v)) || scale.some((v) => !Number.isFinite(v))) {
      el.removeAttribute('transform');
      return;
    }
    const W = frame.X1 - frame.X0, Hh = frame.Y1 - frame.Y0;
    const apply = (c: number[]) => {
      // Data is drawn for the target domain `scale`; the matrix maps it to where it would sit under the domain `c`.
      const ax = (scale[1] - scale[0]) / ((c[1] - c[0]) || 1);
      const bx = frame.X0 + ((scale[0] - c[0]) * W) / ((c[1] - c[0]) || 1) - ax * frame.X0;
      const ay = (scale[3] - scale[2]) / ((c[3] - c[2]) || 1);
      const by = frame.Y1 - ((scale[2] - c[2]) * Hh) / ((c[3] - c[2]) || 1) - ay * frame.Y1;
      el.setAttribute('transform', `matrix(${ax},0,0,${ay},${bx},${by})`);
    };
    apply(from);
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = easeOut(k);
      const c = scale.map((t, i) => from[i] + (t - from[i]) * e);
      last.current = c;
      if (k < 1) { apply(c); raf = requestAnimationFrame(step); }
      else { last.current = scale; el.removeAttribute('transform'); }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function markerPath(slot: number, x: number, y: number, r: number): string {
  switch (slot % PALETTE) {
    case 1: return `M${x - r * 0.88},${y - r * 0.88}h${r * 1.76}v${r * 1.76}h${-r * 1.76}z`;
    case 2: return `M${x},${y - r * 1.1}L${x + r},${y + r * 0.75}L${x - r},${y + r * 0.75}z`;
    case 3: return `M${x},${y - r * 1.2}L${x + r * 1.05},${y}L${x},${y + r * 1.2}L${x - r * 1.05},${y}z`;
    case 4: return `M${x},${y + r * 1.1}L${x + r},${y - r * 0.75}L${x - r},${y - r * 0.75}z`;
    case 5: return `M${x - r},${y - r * 0.35}h${r * 0.65}v${-r * 0.65}h${r * 0.7}v${r * 0.65}h${r * 0.65}v${r * 0.7}h${-r * 0.65}v${r * 0.65}h${-r * 0.7}v${-r * 0.65}h${-r * 0.65}z`;
    default: return `M${x - r},${y}a${r},${r} 0 1,0 ${r * 2},0a${r},${r} 0 1,0 ${-r * 2},0`;
  }
}

function extent(m: PlotModel, d: PlotData): [number, number, number, number] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const okX = (x: number) => Number.isFinite(x) && (!d.xLog || x > 0);
  const okY = (y: number) => Number.isFinite(y) && (!d.yLog || y > 0);
  for (const s of m.series) for (const p of s.pts) {
    if (okX(p.x)) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; }
  }
  // y: robust for functions (asymptotes), exact for data
  const all: number[] = [];
  for (const s of m.series) for (const p of s.pts) if (okY(p.y) && okX(p.x)) all.push(p.y);
  if (all.length) {
    if (m.series[0]?.fn && all.length > 40) {
      all.sort((a, b) => a - b);
      const lo = all[Math.floor(all.length * 0.02)], hi = all[Math.ceil(all.length * 0.98) - 1];
      const mn = all[0], mx = all[all.length - 1];
      const span = hi - lo || 1;
      y0 = mn < lo - span * 2 ? lo - span * 0.1 : mn;
      y1 = mx > hi + span * 2 ? hi + span * 0.1 : mx;
    } else { y0 = Math.min(...all); y1 = Math.max(...all); }
  }
  if (d.mode === 'function' && d.domain) { x0 = Math.min(...d.domain); x1 = Math.max(...d.domain); if (d.xLog && x0 <= 0) x0 = m.series[0]?.pts[0]?.x ?? 1e-3; }
  if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; }
  if (!Number.isFinite(y0)) { y0 = 0; y1 = 1; }
  if (x0 === x1) { x0 -= 1; x1 += 1; }
  return [x0, x1, y0, y1];
}

// ------------------------------------------------------------------ chart

interface ChartProps {
  m: PlotModel;
  d: PlotData;
  width: number;
  interactive: boolean;
  svgRef?: React.Ref<SVGSVGElement>;
}

// memo: a keystroke elsewhere on the page re-renders the block, but the chart only when its model, data or width change.
const Chart = memo(function Chart({ m, d, width, interactive, svgRef }: ChartProps) {
  const st = useSettings();
  const dec = st.decimal ?? '.';
  const H = d.height ?? (width < 520 ? 240 : 300);
  const target = extent(m, d);
  const [ax0, ax1, ay0, ay1] = target;
  const [hx, setHx] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const dataG = useRef<SVGGElement>(null);

  // ticks from the animated domain
  const yT: Ticks = d.yLog ? logTicks(Math.max(ay0, 1e-300), ay1) : linearTicks(ay0, ay1, H < 260 ? 4 : 5, true);
  if (!d.yLog) {
    // headroom: data sitting on the frame gets half a step of air
    const span = (yT.max - yT.min) || 1;
    if (ay1 - yT.max > -0.02 * span) yT.max += yT.step / 2;
    if (ay0 - yT.min < 0.02 * span) yT.min -= yT.step / 2;
  }
  const xTarget = Math.max(3, Math.min(9, Math.floor(width / 95)));
  const xT: Ticks = d.xLog ? logTicks(Math.max(ax0, 1e-300), ax1)
    : m.xKind === 'elapsed' || m.xKind === 'clock' ? { ...minuteTicks(ax0, ax1, xTarget), min: ax0, max: ax1 }
    : m.xKind === 'date' ? { ...linearTicks(ax0, ax1, Math.min(xTarget, 5), false) }
    : { ...linearTicks(ax0, ax1, xTarget, false) };
  if (!d.xLog) { xT.min = ax0; xT.max = ax1; xT.ticks = xT.ticks.filter((t) => t >= ax0 - 1e-9 * Math.abs(ax1 - ax0) && t <= ax1 + 1e-9 * Math.abs(ax1 - ax0)); }
  const xFmt = (v: number) => (d.xLog ? fmtLogTick(v, dec, xT.ticks) : m.xKind === 'clock' ? clockLabel(v) : m.xKind === 'date' ? new Date(Math.round(v) * 864e5).toISOString().slice(5, 10) : fmtTick(v, xT.step, dec));
  const yFmt = (v: number) => (d.yLog ? fmtLogTick(v, dec, yT.ticks) : fmtTick(v, yT.step, dec));
  const yLabels = yT.ticks.map(yFmt);
  const maxLab = Math.max(1, ...yLabels.map((s) => s.length));
  const narrow = width < 440;
  const ml = Math.round((narrow ? 22 : 28) + maxLab * 6.9);
  const mr = 16, mt = 12, mb = 44;
  const X0 = ml, X1 = Math.max(ml + 40, width - mr), Y0 = mt, Y1 = H - mb;
  const T = (v: number, log?: boolean) => (log ? Math.log10(v) : v);
  const sx = (v: number) => X0 + ((T(v, d.xLog) - T(xT.min, d.xLog)) / (T(xT.max, d.xLog) - T(xT.min, d.xLog) || 1)) * (X1 - X0);
  const sy = (v: number) => Y1 - ((T(v, d.yLog) - T(yT.min, d.yLog)) / (T(yT.max, d.yLog) - T(yT.min, d.yLog) || 1)) * (Y1 - Y0);
  const invX = (px: number) => {
    const t = T(xT.min, d.xLog) + ((px - X0) / (X1 - X0)) * (T(xT.max, d.xLog) - T(xT.min, d.xLog));
    return d.xLog ? Math.pow(10, t) : t;
  };
  useScaleTween(dataG, [T(xT.min, d.xLog), T(xT.max, d.xLog), T(yT.min, d.yLog), T(yT.max, d.yLog)], { X0, X1, Y0, Y1 });

  const clipId = useMemo(() => 'pc' + Math.random().toString(36).slice(2, 8), []);
  const scatter = d.chart === 'scatter';
  const pathOf = (s: Series) => {
    let p = '', pen = false;
    for (const pt of s.pts) {
      const X = sx(pt.x), Y0_ = sy(pt.y);
      if (!Number.isFinite(X) || !Number.isFinite(Y0_)) { pen = false; continue; }
      const Y = Math.max(-1e4, Math.min(1e4, Y0_));
      p += (pen ? 'L' : 'M') + X.toFixed(1) + ',' + Y.toFixed(1);
      pen = true;
    }
    return p;
  };
  const showMarkers = (s: Series) => !s.fn && (scatter || s.pts.length <= 60);
  const markerPts = (s: Series) => {
    if (s.pts.length <= MAX_MARKERS) return s.pts;
    const step = Math.ceil(s.pts.length / MAX_MARKERS);
    return s.pts.filter((_, i) => i % step === 0);
  };

  // crosshair: snap to data x for tables, free for functions
  const allX = useMemo(() => {
    if (m.series[0]?.fn) return null;
    return [...new Set(m.series.flatMap((s) => s.pts.map((p) => p.x)))].sort((a, b) => a - b);
  }, [m]);
  const snap = (x: number) => {
    if (!allX || !allX.length) return Math.max(Math.min(x, target[1]), target[0]);
    let best = allX[0];
    for (const v of allX) if (Math.abs(v - x) < Math.abs(best - x)) best = v;
    return best;
  };
  const hover = hx == null ? null : {
    x: hx,
    vals: m.series.map((s) => {
      if (s.fn) return { s, y: s.fn(hx), x: hx };
      let best: { x: number; y: number } | null = null;
      for (const p of s.pts) if (Math.abs(p.x - hx) < 1e-9 * (Math.abs(hx) + 1)) { best = p; break; }
      return { s, y: best ? best.y : NaN, x: hx };
    })
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!interactive) return;
    const k = e.key;
    if (k === 'Escape') { setHx(null); return; }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) return;
    e.preventDefault();
    if (allX && allX.length) {
      let i = hx == null ? (k === 'ArrowLeft' || k === 'End' ? allX.length - 1 : 0) : allX.indexOf(hx);
      if (hx != null) i = k === 'Home' ? 0 : k === 'End' ? allX.length - 1 : Math.max(0, Math.min(allX.length - 1, i + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1)));
      setHx(allX[i]);
    } else {
      const span = target[1] - target[0];
      const stepN = e.shiftKey ? 10 : 50;
      const cur = hx ?? target[0];
      let v = k === 'Home' ? target[0] : k === 'End' ? target[1] : cur + (k === 'ArrowLeft' ? -1 : 1) * span / stepN;
      if (d.xLog) { const lt = Math.log10(cur), ls = (Math.log10(target[1]) - Math.log10(target[0])) / stepN; v = k === 'Home' ? target[0] : k === 'End' ? target[1] : Math.pow(10, lt + (k === 'ArrowLeft' ? -ls : ls)); }
      setHx(Math.max(target[0], Math.min(target[1], v)));
    }
  };

  const tipLeft = hx != null ? sx(hx) : 0;
  const tipFlip = tipLeft > width * 0.6;
  const unitOf = (s: Series) => (s.unit ? ' ' + prettyUnit(normaliseUnits(s.unit)) : '');
  const summary = `${d.title || 'Plot'}: ${m.yLabel} against ${m.xLabel}. ${m.series.map((s) => `${s.label}, ${s.pts.filter((p) => Number.isFinite(p.y)).length} points`).join('; ')}. Use left and right arrow keys to read values.`;

  return (
    <div
      ref={wrap}
      className={'pl-chart' + (interactive ? ' interactive' : '')}
      style={{ height: H }}
      tabIndex={interactive ? 0 : undefined}
      role="img"
      aria-label={summary}
      onKeyDown={onKey}
      onBlur={() => setHx(null)}
    >
      <svg ref={svgRef} width={width} height={H} viewBox={`0 0 ${width} ${H}`} className="pl-svg" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <clipPath id={clipId}><rect x={X0 - 7} y={Y0 - 7} width={Math.max(0, X1 - X0 + 14)} height={Math.max(0, Y1 - Y0 + 14)} /></clipPath>
        </defs>
        {/* grid */}
        <g className="pl-grid">
          {yT.minor?.filter((v) => v >= yT.min && v <= yT.max).map((v) => <line key={'ym' + v} x1={X0} x2={X1} y1={sy(v)} y2={sy(v)} className="minor" />)}
          {d.xLog && xT.minor?.filter((v) => v >= xT.min && v <= xT.max).map((v) => <line key={'xm' + v} y1={Y0} y2={Y1} x1={sx(v)} x2={sx(v)} className="minor" />)}
          {yT.ticks.map((v) => <line key={'y' + v} x1={X0} x2={X1} y1={sy(v)} y2={sy(v)} />)}
          {xT.ticks.map((v) => <line key={'x' + v} y1={Y0} y2={Y1} x1={sx(v)} x2={sx(v)} />)}
        </g>
        <line className="pl-axis" x1={X0} x2={X1} y1={Y1} y2={Y1} />
        <line className="pl-axis" x1={X0} x2={X0} y1={Y0} y2={Y1} />
        {/* tick labels */}
        <g className="pl-ticks">
          {yT.ticks.map((v, i) => <text key={'yl' + v} x={X0 - 8} y={sy(v)} dy="0.33em" textAnchor="end">{yLabels[i]}</text>)}
          {xT.ticks.map((v, i) => {
            const X = sx(v);
            const anchor = i === 0 && X - X0 < 14 ? 'start' : X1 - X < 14 ? 'end' : 'middle';
            return <text key={'xl' + v} x={X} y={Y1 + 18} textAnchor={anchor}>{xFmt(v)}</text>;
          })}
        </g>
        {/* axis labels */}
        <text className="pl-label" x={(X0 + X1) / 2} y={H - 6} textAnchor="middle">{m.xLabel}</text>
        <text className="pl-label" transform={`translate(${narrow ? 11 : 14},${(Y0 + Y1) / 2}) rotate(-90)`} textAnchor="middle">{m.yLabel.length > 48 ? m.yLabel.slice(0, 46) + '…' : m.yLabel}</text>
        {/* data */}
        <g clipPath={`url(#${clipId})`}>
          <g ref={dataG}>
            {!scatter && m.series.map((s) => (
              <path key={'p' + s.key} d={pathOf(s)} className="pl-line" style={{ stroke: s.color }} vectorEffect="non-scaling-stroke" />
            ))}
            {m.series.map((s) => showMarkers(s) && (
              <g key={'m' + s.key} className={'pl-marks' + (scatter ? ' scatter' : '')} style={{ fill: s.color }}>
                {markerPts(s).map((p) => Number.isFinite(sy(p.y)) && Number.isFinite(sx(p.x)) && (
                  <path key={p.i} d={markerPath(s.slot, sx(p.x), sy(p.y), scatter ? 4.2 : 3.2)} className="pl-pt" />
                ))}
              </g>
            ))}
          </g>
        </g>
        {/* crosshair */}
        {hover && (
          <g className="pl-cross" pointerEvents="none">
            <line x1={sx(hover.x)} x2={sx(hover.x)} y1={Y0} y2={Y1} />
            {hover.vals.map(({ s, y }) => Number.isFinite(sy(y)) && sy(y) >= Y0 - 2 && sy(y) <= Y1 + 2 && (
              <path key={s.key} d={markerPath(s.slot, sx(hover.x), sy(y), 5)} style={{ fill: s.color }} className="pl-cross-pt" />
            ))}
          </g>
        )}
        {interactive && (
          <rect
            x={X0} y={Y0} width={Math.max(0, X1 - X0)} height={Math.max(0, Y1 - Y0)} fill="transparent"
            style={{ touchAction: 'pan-y' }}
            onPointerMove={(e) => {
              const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
              setHx(snap(invX(e.clientX - r.left)));
            }}
            onPointerDown={(e) => {
              const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
              setHx(snap(invX(e.clientX - r.left)));
            }}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHx(null); }}
          />
        )}
      </svg>
      {hover && (
        <div className={'pl-tip' + (tipFlip ? ' flip' : '')} style={tipFlip ? { right: width - tipLeft + 12, top: Y0 + 4 } : { left: tipLeft + 12, top: Y0 + 4 }} role="status">
          <div className="pl-tip-x tnum">{m.series[0]?.fn ? `x = ${fmtG(hover.x, dec)}` : m.fmtX(hover.x)}</div>
          {hover.vals.map(({ s, y }) => (
            <div key={s.key} className="pl-tip-row">
              <svg width="12" height="12" aria-hidden><path d={markerPath(s.slot, 6, 6, 4)} style={{ fill: s.color }} /></svg>
              <span className="pl-tip-name">{s.label}</span>
              <span className="pl-tip-val tnum">{Number.isFinite(y) ? fmtG(y, dec) + unitOf(s) : '—'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

// ------------------------------------------------------------------ export

interface ExportHead { title?: string; legend: { label: string; color: string; slot: number }[] }

function resolveColor(c: string, el: Element): string {
  const m = /^var\((--[\w-]+)\)$/.exec(c.trim());
  return m ? getComputedStyle(el).getPropertyValue(m[1]).trim() || '#2a78d6' : c;
}

function inlineStyles(src: SVGSVGElement, head?: ExportHead): string {
  const clone = src.cloneNode(true) as SVGSVGElement;
  const a = [src, ...src.querySelectorAll('*')] as Element[];
  const b = [clone, ...clone.querySelectorAll('*')] as Element[];
  const props = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin', 'stroke-linecap', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-variant-numeric', 'paint-order'];
  a.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const t = b[i] as SVGElement;
    t.removeAttribute('class');
    t.removeAttribute('style');
    for (const p of props) {
      const v = cs.getPropertyValue(p);
      if (v && v !== 'normal' && !(p === 'opacity' && v === '1')) t.setAttribute(p, v);
    }
  });
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', getComputedStyle(document.body).getPropertyValue('--paper').trim() || '#fff');
  clone.insertBefore(bg, clone.firstChild);
  clone.querySelectorAll('rect[fill="transparent"]').forEach((r) => r.remove());
  if (head && (head.title || head.legend.length > 1)) {
    // Title and legend live in HTML on screen; draw them into the exported file.
    const NS = 'http://www.w3.org/2000/svg';
    const w = src.width.baseVal.value, h = src.height.baseVal.value;
    const ink = getComputedStyle(document.body).getPropertyValue('--ink').trim() || '#1c2230';
    const ink2 = getComputedStyle(document.body).getPropertyValue('--ink-2').trim() || '#464e5f';
    const font = getComputedStyle(src).fontFamily;
    const top = (head.title ? 26 : 6) + (head.legend.length > 1 ? 22 : 0);
    const outer = document.createElementNS(NS, 'svg');
    outer.setAttribute('xmlns', NS);
    outer.setAttribute('width', String(w));
    outer.setAttribute('height', String(h + top));
    outer.setAttribute('viewBox', `0 0 ${w} ${h + top}`);
    const bg = clone.firstChild!.cloneNode() as Element;
    outer.appendChild(bg);
    if (head.title) {
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', '8'); t.setAttribute('y', '19');
      t.setAttribute('font-family', font); t.setAttribute('font-size', '14'); t.setAttribute('font-weight', '600'); t.setAttribute('fill', ink);
      t.textContent = head.title;
      outer.appendChild(t);
    }
    if (head.legend.length > 1) {
      let x = 8;
      const y = (head.title ? 26 : 6) + 11;
      for (const l of head.legend) {
        const col = resolveColor(l.color, src);
        const ln = document.createElementNS(NS, 'line');
        ln.setAttribute('x1', String(x)); ln.setAttribute('x2', String(x + 18)); ln.setAttribute('y1', String(y)); ln.setAttribute('y2', String(y));
        ln.setAttribute('stroke', col); ln.setAttribute('stroke-width', '2');
        outer.appendChild(ln);
        const mk = document.createElementNS(NS, 'path');
        mk.setAttribute('d', markerPath(l.slot, x + 9, y, 3.4)); mk.setAttribute('fill', col);
        outer.appendChild(mk);
        const t = document.createElementNS(NS, 'text');
        t.setAttribute('x', String(x + 24)); t.setAttribute('y', String(y + 4));
        t.setAttribute('font-family', font); t.setAttribute('font-size', '11.5'); t.setAttribute('fill', ink2);
        t.textContent = l.label;
        outer.appendChild(t);
        x += 34 + l.label.length * 6.6;
      }
    }
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('transform', `translate(0,${top})`);
    while (clone.childNodes.length > 1) g.appendChild(clone.childNodes[1]);
    outer.appendChild(g);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(outer);
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
}

async function exportPlot(svg: SVGSVGElement, name: string, fmt: 'svg' | 'png', head?: ExportHead) {
  const text = inlineStyles(svg, head);
  if (fmt === 'svg') { download(name + '.svg', text, 'image/svg+xml'); return; }
  const dims = /width="([\d.]+)" height="([\d.]+)"/.exec(text);
  const w = dims ? +dims[1] : svg.width.baseVal.value, h = dims ? +dims[2] : svg.height.baseVal.value, k = 2;
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement('canvas');
    c.width = w * k; c.height = h * k;
    const g = c.getContext('2d')!;
    g.scale(k, k);
    g.drawImage(img, 0, 0, w, h);
    const blob: Blob | null = await new Promise((res) => c.toBlob(res, 'image/png'));
    if (blob) download(name + '.png', blob, 'image/png');
  } catch {
    toast('PNG export failed', { tone: 'err' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ------------------------------------------------------------------ settings

function PlotSettings({ d, page, update, anchor, onClose }: { d: PlotData; page: Page; update: BlockProps<PlotData>['update']; anchor: HTMLElement; onClose: () => void }) {
  const tables = plottableTables(page);
  const tb = tables.find((b) => b.id === d.tableBlockId);
  const cols = tb?.data.columns ?? [];
  const numeric = cols.filter((c) => isNumericCol(c) && c.id !== d.x);
  const xCol = cols.find((c) => c.id === d.x) ?? cols[0];
  const active: PlotSeries[] = d.series.length ? d.series : tb ? defaultSeries(tb.data).map((y) => ({ y })) : [];
  const [fnText, setFnText] = useState(splitFns(d.fn).join('\n'));
  const [dom, setDom] = useState<[string, string]>([String(d.domain?.[0] ?? 0), String(d.domain?.[1] ?? 10)]);

  const toggleY = (id: string) => {
    const on = active.some((s) => s.y === id);
    update({ series: on ? active.filter((s) => s.y !== id) : [...active, { y: id }] });
  };
  const setColor = (id: string, color: string) => update({ series: active.map((s) => (s.y === id ? { ...s, color } : s)) });
  const pickTable = (id: string) => {
    const t = tables.find((b) => b.id === id);
    if (!t) return;
    const x = t.data.columns[0]?.id;
    update({ tableBlockId: id, x, series: defaultSeries(t.data).map((y) => ({ y })) });
  };
  const numVal = (s: string) => Number(s.replace(',', '.').replace('−', '-'));

  return (
    <Popover anchor={anchor} onClose={onClose} width={320} placement="bottom-end" className="pl-settings">
      <div className="pl-set">
        <div className="seg pl-seg" role="group" aria-label="Plot source">
          <button aria-pressed={d.mode === 'table'} onClick={() => {
            if (d.mode === 'table') return;
            const t = tb ?? tables[0];
            update(t ? { mode: 'table', tableBlockId: t.id, x: d.x && t.data.columns.some((c) => c.id === d.x) ? d.x : t.data.columns[0]?.id, series: d.series.filter((s) => t.data.columns.some((c) => c.id === s.y)) } : { mode: 'table' });
          }}>Table data</button>
          <button aria-pressed={d.mode === 'function'} onClick={() => update({ mode: 'function', fn: d.fn || 'sin(x)*x', domain: d.domain ?? [0, 10] })}>Function</button>
        </div>

        {d.mode === 'table' ? (
          <>
            <div className="field">
              <label>Data from</label>
              {tables.length ? (
                <select className="select" value={tb?.id ?? ''} onChange={(e) => pickTable(e.target.value)}>
                  {!tb && <option value="">Choose a table…</option>}
                  {tables.map((t, i) => <option key={t.id} value={t.id}>{tableLabel(t, i)}{t.type === 'datalog' ? ' (data log)' : ''}</option>)}
                </select>
              ) : <div className="xs muted">No table or data log on this page yet.</div>}
            </div>
            {tb && (
              <>
                <div className="field">
                  <label>X axis</label>
                  <select className="select" value={xCol?.id ?? ''} onChange={(e) => update({ x: e.target.value, series: active.filter((s) => s.y !== e.target.value) })}>
                    {cols.map((c) => <option key={c.id} value={c.id}>{c.name}{c.unit ? ` [${prettyUnit(normaliseUnits(c.unit))}]` : ''}</option>)}
                  </select>
                </div>
                {xCol?.type === 'time' && (
                  <div className="seg pl-seg sm" role="group" aria-label="Time axis">
                    <button aria-pressed={d.timeAxis !== 'clock'} onClick={() => update({ timeAxis: 'elapsed' })}>Minutes from start</button>
                    <button aria-pressed={d.timeAxis === 'clock'} onClick={() => update({ timeAxis: 'clock' })}>Clock time</button>
                  </div>
                )}
                <div className="field">
                  <label>Y series</label>
                  <div className="pl-series">
                    {numeric.length === 0 && <div className="xs muted">No number columns to plot.</div>}
                    {numeric.map((c) => {
                      const k = active.findIndex((s) => s.y === c.id);
                      const on = k >= 0;
                      const color = on ? seriesColor(active[k].color, k) : 'var(--ink-4)';
                      return (
                        <div key={c.id} className={'pl-ser' + (on ? ' on' : '')}>
                          <button className="pl-ser-check" role="checkbox" aria-checked={on} onClick={() => toggleY(c.id)}>
                            <span className="pl-ser-box" style={on ? { background: color, borderColor: color } : undefined} />
                            <span>{c.name}</span>
                            {c.unit && <span className="muted xs">[{prettyUnit(normaliseUnits(c.unit))}]</span>}
                          </button>
                          {on && (
                            <span className="pl-swatches" role="radiogroup" aria-label={`Colour for ${c.name}`}>
                              {Array.from({ length: PALETTE }, (_, i) => `plot-${i + 1}`).map((p, i) => (
                                <button key={p} role="radio" aria-checked={color === `var(--${p})`} aria-label={`Colour ${i + 1}`} className="pl-sw" style={{ background: `var(--${p})` }} onClick={() => setColor(c.id, p)} />
                              ))}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="field">
              <label>f(x) — one per line</label>
              <textarea
                className="textarea mono"
                rows={Math.max(2, fnText.split('\n').length)}
                value={fnText}
                spellCheck={false}
                placeholder="sin(x)*x"
                onChange={(e) => { setFnText(e.target.value); update({ fn: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean).join('; ') }); }}
              />
            </div>
            <div className="pl-dom">
              <label className="xs muted">x from</label>
              <input className="input tnum" inputMode="decimal" value={dom[0]} onChange={(e) => { setDom([e.target.value, dom[1]]); const v = numVal(e.target.value); if (Number.isFinite(v)) update({ domain: [v, d.domain?.[1] ?? 10] }); }} />
              <label className="xs muted">to</label>
              <input className="input tnum" inputMode="decimal" value={dom[1]} onChange={(e) => { setDom([dom[0], e.target.value]); const v = numVal(e.target.value); if (Number.isFinite(v)) update({ domain: [d.domain?.[0] ?? 0, v] }); }} />
            </div>
          </>
        )}

        <div className="menu-sep" />
        <div className="pl-row">
          <div className="seg pl-seg sm" role="group" aria-label="Chart type">
            <button aria-pressed={d.chart !== 'scatter'} onClick={() => update({ chart: 'line' })}>Line</button>
            <button aria-pressed={d.chart === 'scatter'} onClick={() => update({ chart: 'scatter' })}>Scatter</button>
          </div>
          <span className="spacer" />
          <label className="pl-switch"><span className="xs">log x</span><button className="switch" role="switch" aria-checked={!!d.xLog} aria-label="Logarithmic x axis" onClick={() => update({ xLog: !d.xLog })} /></label>
          <label className="pl-switch"><span className="xs">log y</span><button className="switch" role="switch" aria-checked={!!d.yLog} aria-label="Logarithmic y axis" onClick={() => update({ yLog: !d.yLog })} /></label>
        </div>
        <div className="field">
          <label>Title</label>
          <input className="input" value={d.title ?? ''} placeholder="Untitled plot" onChange={(e) => update({ title: e.target.value })} />
        </div>
        <div className="pl-row2">
          <div className="field">
            <label>X label</label>
            <input className="input" value={d.xLabel ?? ''} placeholder="from the data" onChange={(e) => update({ xLabel: e.target.value || undefined })} />
          </div>
          <div className="field">
            <label>Y label</label>
            <input className="input" value={d.yLabel ?? ''} placeholder="from the data" onChange={(e) => update({ yLabel: e.target.value || undefined })} />
          </div>
        </div>
        <div className="pl-row">
          <span className="xs muted">Height</span>
          <div className="seg pl-seg sm" role="group" aria-label="Height">
            {[['S', 220], ['M', 300], ['L', 420]].map(([l, h]) => (
              <button key={l} aria-pressed={(d.height ?? 300) === h} onClick={() => update({ height: h as number })}>{l}</button>
            ))}
          </div>
        </div>
      </div>
    </Popover>
  );
}

// ------------------------------------------------------------------ block

export function PlotBlock({ block, page, editable, update, ctx }: BlockProps<PlotData>) {
  const d = block.data;
  const st = useSettings();
  const dec = st.decimal ?? '.';
  // Memoised on the plot's own data, the table block it reads and the decimal setting — not on the page object,
  // which changes on every keystroke anywhere on the page.
  const tables = plottableTables(page);
  const tb = d.mode === 'table' ? tables.find((b) => b.id === d.tableBlockId) : undefined;
  const hasTables = tables.length > 0;
  const m = useMemo(() => buildPlotFrom(d, tb, hasTables, dec), [d, tb, hasTables, dec]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const [setAt, setSetAt] = useState<HTMLElement | null>(null);
  const [expAt, setExpAt] = useState<HTMLElement | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const isStatic = !!(ctx.print || ctx.embedded);
  const name = slug(d.title || 'plot');
  const showLegend = m.series.length > 1;
  const head: ExportHead = { title: d.title, legend: m.series.map((s) => ({ label: s.label + (s.unit ? ` [${prettyUnit(normaliseUnits(s.unit))}]` : ''), color: s.color, slot: s.slot })) };

  return (
    <div className={'pl' + (isStatic ? ' static' : '')}>
      <div className="pl-head">
        {d.title ? <div className="pl-title">{d.title}</div> : <div className="pl-title untitled"><LineChart size={14} /> Plot</div>}
        <span className="spacer" />
        {!isStatic && (
          <span className="pl-tools">
            <button className="btn icon sm" onClick={(e) => setExpAt(e.currentTarget)} title="Export SVG or PNG" aria-label="Export plot"><Download size={14} /></button>
            {editable && <button className="btn icon sm" onClick={(e) => setSetAt(e.currentTarget)} title="Plot settings" aria-label="Plot settings" aria-expanded={!!setAt}><Settings2 size={14} /></button>}
          </span>
        )}
      </div>
      {showLegend && (
        <div className="pl-legend" aria-label="Legend">
          {m.series.map((s) => (
            <span key={s.key} className="pl-leg">
              <svg width="22" height="12" aria-hidden>
                {d.chart !== 'scatter' && <line x1="1" x2="21" y1="6" y2="6" style={{ stroke: s.color }} className="pl-leg-line" />}
                {(d.chart === 'scatter' || !s.fn) && <path d={markerPath(s.slot, 11, 6, 3.6)} style={{ fill: s.color }} className="pl-leg-pt" />}
              </svg>
              <span className={s.fn ? 'mono' : ''}>{s.label}</span>
              {s.unit && <span className="muted">[{prettyUnit(normaliseUnits(s.unit))}]</span>}
            </span>
          ))}
        </div>
      )}
      <div ref={ref} className="pl-body">
        {m.error && !m.series.length ? (
          <div className="pl-empty" style={{ height: d.height ?? 220 }}>
            <LineChart size={22} />
            <span>{m.error}</span>
            {editable && !isStatic && <button className="btn sm outline" onClick={(e) => setSetAt(e.currentTarget)}><Settings2 size={13} /> Choose data</button>}
          </div>
        ) : width > 0 ? (
          <Chart m={m} d={d} width={width} interactive={!isStatic} svgRef={svg} />
        ) : <div style={{ height: d.height ?? 300 }} />}
      </div>
      {(m.error && m.series.length > 0) && <div className="pl-note err"><AlertTriangle size={12} /> {m.error}</div>}
      {!!m.hidden && <div className="pl-note"><Info size={12} /> {m.hidden} point{m.hidden === 1 ? '' : 's'} ≤ 0 not shown on the log scale</div>}
      {setAt && <PlotSettings d={d} page={page} update={update} anchor={setAt} onClose={() => setSetAt(null)} />}
      {expAt && (
        <Menu anchor={expAt} onClose={() => setExpAt(null)} width={180} placement="bottom-end" items={[
          { heading: 'Export plot' },
          { label: 'SVG (vector)', onSelect: () => svg.current && exportPlot(svg.current, name, 'svg', head) },
          { label: 'PNG (image)', onSelect: () => svg.current && exportPlot(svg.current, name, 'png', head) }
        ]} />
      )}
    </div>
  );
}
