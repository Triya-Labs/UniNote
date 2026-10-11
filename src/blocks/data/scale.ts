// Axis scales: nice linear ticks (1-2-5 steps), log decades with 1-2-5 minor ticks, time ticks in minutes.

export interface Ticks {
  min: number;
  max: number;
  ticks: number[];
  minor?: number[];
  step: number;
}

export function niceStep(range: number, target: number): number {
  const raw = range / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/** Nice linear ticks; expands the domain to whole steps when `nice`. */
export function linearTicks(a: number, b: number, target = 6, nice = true): Ticks {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { min: 0, max: 1, ticks: [0, 0.5, 1], step: 0.5 };
  if (a === b) { const d = Math.abs(a) * 0.1 || 1; a -= d; b += d; }
  if (a > b) [a, b] = [b, a];
  const step = niceStep(b - a, target);
  const min = nice ? Math.floor(a / step + 1e-9) * step : a;
  const max = nice ? Math.ceil(b / step - 1e-9) * step : b;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : +v.toPrecision(12));
  return { min, max, ticks, step };
}

/** Log ticks: decades as majors; 2 and 5 as labelled minors over short ranges, 2…9 as unlabelled minors otherwise. */
export function logTicks(a: number, b: number): Ticks {
  if (!(a > 0) || !(b > 0)) return { min: 1, max: 10, ticks: [1, 10], step: 1 };
  if (a > b) [a, b] = [b, a];
  let lo = Math.floor(Math.log10(a) + 1e-9), hi = Math.ceil(Math.log10(b) - 1e-9);
  if (lo === hi) { lo -= 0; hi += 1; }
  const decades = hi - lo;
  const ticks: number[] = [], minor: number[] = [];
  const stride = Math.max(1, Math.ceil(decades / 8));
  for (let e = lo; e <= hi; e++) {
    const base = Math.pow(10, e);
    if ((e - lo) % stride === 0) ticks.push(+base.toPrecision(12));
    if (e === hi) break;
    for (let m = 2; m <= 9; m++) {
      const v = +(m * base).toPrecision(12);
      if (decades <= 2 && (m === 2 || m === 5)) ticks.push(v);
      else minor.push(v);
    }
  }
  return { min: Math.pow(10, lo), max: Math.pow(10, hi), ticks: ticks.sort((x, y) => x - y), minor, step: 1 };
}

const MIN_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 720, 1440];

/** Ticks for an axis in minutes (elapsed or clock). */
export function minuteTicks(a: number, b: number, target = 6): Ticks {
  if (a === b) { a -= 5; b += 5; }
  const raw = (b - a) / target;
  let step = MIN_STEPS.find((s) => s >= raw);
  if (!step) return linearTicks(a, b, target);
  if (raw < 1) return linearTicks(a, b, target);
  const min = Math.floor(a / step) * step, max = Math.ceil(b / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + 1e-9; v += step) ticks.push(v);
  return { min, max, ticks, step };
}

/** Format a tick label using the step to choose decimals. */
export function fmtTick(v: number, step: number, decimal: '.' | ',' = '.'): string {
  let s: string;
  const a = Math.abs(v);
  if (v === 0) s = '0';
  else if (a >= 1e6 || a < 1e-4) s = v.toExponential(2).replace(/\.?0+e/, 'e').replace('e+', 'e');
  else {
    const rep = String(+step.toPrecision(6));
    const dec = rep.includes('e-') ? Math.min(10, Number(rep.split('e-')[1]) + (rep.split('e')[0].split('.')[1]?.length ?? 0)) : (rep.split('.')[1]?.length ?? 0);
    s = v.toFixed(Math.min(10, dec));
  }
  s = s.replace('-', '−');
  return decimal === ',' ? s.replace('.', ',') : s;
}

/** Log tick labels: plain (0.01 … 10000) when every tick fits, otherwise powers of ten like 10⁵ for all. */
const SUPS: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
export function fmtLogTick(v: number, decimal: '.' | ',' = '.', ticks?: number[]): string {
  const plain = (ticks ?? [v]).every((t) => t >= 1e-3 && t < 1e5);
  if (plain) {
    const s = String(+v.toPrecision(6));
    return decimal === ',' ? s.replace('.', ',') : s;
  }
  const e = Math.floor(Math.log10(v) + 1e-9);
  const m = v / Math.pow(10, e);
  const pow = '10' + String(e).split('').map((c) => SUPS[c] ?? c).join('');
  return Math.abs(m - 1) < 1e-9 ? pow : `${+m.toPrecision(3)}×${pow}`;
}

export function clockLabel(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
