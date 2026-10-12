// Stencil packs for the diagram block: clean SVG line art drawn in a w×h local box.
import type { ReactNode } from 'react';
import type { DiagramData } from '../../types';

export type Side = 'n' | 'e' | 's' | 'w';
export type StencilId = DiagramData['stencil'];

export interface SymbolDef {
  id: string;
  label: string; // tray label
  w: number;
  h: number;
  /** Default text label for a new node. */
  text?: string;
  labelAt?: 'center' | 'below' | 'above' | 'none';
  /** Connection ports (unrotated). 'c' = edges attach at the centre. Default: all four sides. */
  ports?: (Side | 'c')[];
  draw: (w: number, h: number) => ReactNode;
  /** Tray action that adds more than one node (truss member). */
  compound?: 'member';
}

export interface PackDef {
  id: StencilId;
  label: string;
  symbols: SymbolDef[];
  edge: { routing: 'ortho' | 'straight'; arrow: boolean; width: number };
}

const S = { stroke: 'var(--ink)', strokeWidth: 1.5, fill: 'var(--paper)', strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const L = { stroke: 'var(--ink)', strokeWidth: 1.5, fill: 'none', strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const RED = { stroke: 'var(--red)', strokeWidth: 2, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

function hatch(x0: number, x1: number, y: number, depth = 7, step = 6) {
  let d = '';
  for (let x = x0 + 2; x <= x1; x += step) d += `M${x} ${y}l${-depth * 0.8} ${depth}`;
  return d;
}

// ------------------------------------------------------------------ symbols

const process: SymbolDef = { id: 'process', label: 'Process', w: 120, h: 50, text: 'Process', draw: (w, h) => <rect width={w} height={h} rx={4} {...S} /> };
const decision: SymbolDef = {
  id: 'decision', label: 'Decision', w: 130, h: 80, text: 'Decision?',
  draw: (w, h) => <path d={`M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`} {...S} fill="var(--amber-soft)" />
};
const terminal: SymbolDef = { id: 'terminal', label: 'Start / end', w: 120, h: 50, text: 'Start', draw: (w, h) => <rect width={w} height={h} rx={h / 2} {...S} fill="var(--accent-soft)" /> };
const io: SymbolDef = {
  id: 'io', label: 'Input / output', w: 130, h: 50, text: 'Data',
  draw: (w, h) => { const k = Math.min(18, w * 0.15); return <path d={`M${k} 0H${w}L${w - k} ${h}H0Z`} {...S} />; }
};
const documentSym: SymbolDef = {
  id: 'document', label: 'Document', w: 120, h: 60, text: 'Document',
  draw: (w, h) => <path d={`M0 0H${w}V${h - 9}C${w * 0.72} ${h - 22} ${w * 0.3} ${h + 6} 0 ${h - 6}Z`} {...S} />
};
const database: SymbolDef = {
  id: 'database', label: 'Database', w: 90, h: 70, text: 'Data store',
  draw: (w, h) => {
    const ry = Math.min(10, h * 0.16);
    return (
      <g>
        <path d={`M0 ${ry}A${w / 2} ${ry} 0 0 1 ${w} ${ry}V${h - ry}A${w / 2} ${ry} 0 0 1 0 ${h - ry}Z`} {...S} />
        <path d={`M0 ${ry}A${w / 2} ${ry} 0 0 0 ${w} ${ry}`} {...L} />
      </g>
    );
  }
};

const block: SymbolDef = { id: 'block', label: 'Block', w: 100, h: 50, text: 'G(s)', draw: (w, h) => <rect width={w} height={h} rx={2} {...S} /> };
const sum: SymbolDef = {
  id: 'sum', label: 'Sum junction', w: 34, h: 34, text: '', labelAt: 'above',
  draw: (w, h) => {
    const r = Math.min(w, h) / 2, c = r * 0.7071;
    return (
      <g>
        <circle cx={w / 2} cy={h / 2} r={r} {...S} />
        <path d={`M${w / 2 - c} ${h / 2 - c}L${w / 2 + c} ${h / 2 + c}M${w / 2 + c} ${h / 2 - c}L${w / 2 - c} ${h / 2 + c}`} {...L} strokeWidth={1.1} />
      </g>
    );
  }
};
const gain: SymbolDef = {
  id: 'gain', label: 'Gain', w: 60, h: 50, text: 'K', ports: ['w', 'e'],
  draw: (w, h) => <path d={`M0 0L${w} ${h / 2}L0 ${h}Z`} {...S} />
};
const integrator: SymbolDef = { id: 'integrator', label: 'Integrator', w: 60, h: 50, text: '1/s', draw: (w, h) => <rect width={w} height={h} rx={2} {...S} /> };

const body: SymbolDef = { id: 'body', label: 'Body', w: 120, h: 70, text: 'Body', draw: (w, h) => <rect width={w} height={h} rx={3} {...S} fill="var(--paper-2)" strokeWidth={2} /> };
const force: SymbolDef = {
  id: 'force', label: 'Force', w: 80, h: 20, text: 'F', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => (
    <g>
      <path d={`M0 ${h / 2}H${w - 10}`} {...RED} />
      <path d={`M${w} ${h / 2}L${w - 13} ${h / 2 - 6}L${w - 13} ${h / 2 + 6}Z`} fill="var(--red)" />
    </g>
  )
};
const moment: SymbolDef = {
  id: 'moment', label: 'Moment', w: 46, h: 46, text: 'M', labelAt: 'center', ports: ['c'],
  draw: (w, h) => {
    const r = Math.min(w, h) / 2 - 3, cx = w / 2, cy = h / 2;
    const a0 = (-200 * Math.PI) / 180, a1 = (60 * Math.PI) / 180;
    const p0 = { x: cx + r * Math.cos(a0), y: cy + r * Math.sin(a0) }, p1 = { x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1) };
    return (
      <g>
        <path d={`M${p0.x} ${p0.y}A${r} ${r} 0 1 1 ${p1.x} ${p1.y}`} {...RED} />
        <path d={`M${p1.x} ${p1.y}l-10 -3l5 9Z`} fill="var(--red)" transform={`rotate(-20 ${p1.x} ${p1.y})`} />
      </g>
    );
  }
};
const pin: SymbolDef = {
  id: 'pin', label: 'Pin support', w: 34, h: 30, text: '', labelAt: 'below', ports: ['n'],
  draw: (w, h) => {
    const b = h * 0.72;
    return (
      <g>
        <path d={`M${w / 2} 0L${w * 0.86} ${b}H${w * 0.14}Z`} {...S} />
        <circle cx={w / 2} cy={0} r={2.6} fill="var(--paper)" stroke="var(--ink)" strokeWidth={1.3} />
        <path d={`M0 ${b}H${w}` + hatch(0, w, b, h - b)} {...L} strokeWidth={1.2} />
      </g>
    );
  }
};
const roller: SymbolDef = {
  id: 'roller', label: 'Roller', w: 34, h: 34, text: '', labelAt: 'below', ports: ['n'],
  draw: (w, h) => {
    const b = h * 0.55, r = h * 0.09;
    return (
      <g>
        <path d={`M${w / 2} 0L${w * 0.82} ${b}H${w * 0.18}Z`} {...S} />
        <circle cx={w / 2} cy={0} r={2.6} fill="var(--paper)" stroke="var(--ink)" strokeWidth={1.3} />
        <circle cx={w * 0.33} cy={b + r + 0.5} r={r} {...S} strokeWidth={1.2} />
        <circle cx={w * 0.67} cy={b + r + 0.5} r={r} {...S} strokeWidth={1.2} />
        <path d={`M0 ${b + 2 * r + 1}H${w}` + hatch(0, w, b + 2 * r + 1, h - b - 2 * r - 1)} {...L} strokeWidth={1.2} />
      </g>
    );
  }
};
const fixed: SymbolDef = {
  id: 'fixed', label: 'Fixed support', w: 20, h: 60, text: '', labelAt: 'below', ports: ['e'],
  draw: (w, h) => {
    let d = `M${w} 0V${h}`;
    for (let y = 3; y <= h; y += 7) d += `M${w} ${y}l${-w * 0.75} ${6}`;
    return <path d={d} {...L} strokeWidth={1.3} />;
  }
};

const lead = (w: number, h: number, a: number, b: number) => `M0 ${h / 2}H${a}M${b} ${h / 2}H${w}`;
const resistor: SymbolDef = {
  id: 'resistor', label: 'Resistor', w: 64, h: 20, text: 'R', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => {
    const a = w * 0.22, b = w * 0.78, n = 6, st = (b - a) / n;
    let d = lead(w, h, a, b) + `M${a} ${h / 2}`;
    for (let i = 0; i < n; i++) d += `L${a + st * (i + 0.5)} ${i % 2 ? h * 0.92 : h * 0.08}`;
    d += `L${b} ${h / 2}`;
    return <path d={d} {...L} />;
  }
};
const capacitor: SymbolDef = {
  id: 'capacitor', label: 'Capacitor', w: 50, h: 28, text: 'C', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => <path d={lead(w, h, w * 0.44, w * 0.56) + `M${w * 0.44} 0V${h}M${w * 0.56} 0V${h}`} {...L} strokeWidth={1.6} />
};
const inductor: SymbolDef = {
  id: 'inductor', label: 'Inductor', w: 64, h: 18, text: 'L', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => {
    const a = w * 0.18, b = w * 0.82, n = 4, st = (b - a) / n;
    let d = lead(w, h, a, b) + `M${a} ${h * 0.75}`;
    for (let i = 0; i < n; i++) d += `a${st / 2} ${st / 2} 0 0 1 ${st} 0`;
    return <path d={d} {...L} />;
  }
};
const vsource: SymbolDef = {
  id: 'vsource', label: 'Voltage source', w: 40, h: 40, text: 'V', labelAt: 'below', ports: ['n', 's'],
  draw: (w, h) => {
    const r = Math.min(w, h) / 2 - 1;
    return (
      <g>
        <circle cx={w / 2} cy={h / 2} r={r} {...S} />
        <path d={`M${w / 2} ${h / 2 - r * 0.62}v${r * 0.44}M${w / 2 - r * 0.22} ${h / 2 - r * 0.4}h${r * 0.44}M${w / 2 - r * 0.22} ${h / 2 + r * 0.42}h${r * 0.44}`} {...L} strokeWidth={1.3} />
      </g>
    );
  }
};
const ground: SymbolDef = {
  id: 'ground', label: 'Ground', w: 30, h: 24, text: '', labelAt: 'none', ports: ['n'],
  draw: (w, h) => <path d={`M${w / 2} 0V${h * 0.45}M0 ${h * 0.45}H${w}M${w * 0.2} ${h * 0.72}H${w * 0.8}M${w * 0.38} ${h * 0.98}H${w * 0.62}`} {...L} />
};
const diode: SymbolDef = {
  id: 'diode', label: 'Diode', w: 54, h: 24, text: 'D', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => (
    <g>
      <path d={lead(w, h, w * 0.33, w * 0.67)} {...L} />
      <path d={`M${w * 0.33} ${h * 0.1}L${w * 0.65} ${h / 2}L${w * 0.33} ${h * 0.9}Z`} {...S} />
      <path d={`M${w * 0.67} ${h * 0.08}V${h * 0.92}`} {...L} strokeWidth={1.7} />
    </g>
  )
};
const switchSym: SymbolDef = {
  id: 'switch', label: 'Switch', w: 60, h: 24, text: 'S', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => (
    <g>
      <path d={lead(w, h, w * 0.27, w * 0.73) + `M${w * 0.3} ${h / 2}L${w * 0.7} ${h * 0.05}`} {...L} />
      <circle cx={w * 0.27} cy={h / 2} r={2.6} {...S} strokeWidth={1.2} />
      <circle cx={w * 0.73} cy={h / 2} r={2.6} {...S} strokeWidth={1.2} />
    </g>
  )
};
const node: SymbolDef = {
  id: 'node', label: 'Node', w: 10, h: 10, text: '', labelAt: 'above', ports: ['c'],
  draw: (w, h) => <circle cx={w / 2} cy={h / 2} r={Math.min(w, h) / 2 - 1} fill="var(--ink)" />
};

const pump: SymbolDef = {
  id: 'pump', label: 'Pump', w: 46, h: 46, text: 'P-101', labelAt: 'below',
  draw: (w, h) => {
    const r = Math.min(w, h) / 2 - 2, cx = w / 2, cy = h / 2;
    return (
      <g>
        <path d={`M${cx - r * 0.75} ${cy + r * 0.65}L${cx - r} ${h}H${cx + r}L${cx + r * 0.75} ${cy + r * 0.65}`} {...S} />
        <circle cx={cx} cy={cy} r={r} {...S} />
        <path d={`M${cx} ${cy - r}H${w}V${cy - r * 0.45}`} {...L} />
      </g>
    );
  }
};
const valve: SymbolDef = {
  id: 'valve', label: 'Valve', w: 40, h: 24, text: '', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => <path d={`M0 0L${w} ${h}V0L0 ${h}Z`} {...S} />
};
const checkValve: SymbolDef = {
  id: 'checkvalve', label: 'Check valve', w: 40, h: 24, text: '', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => (
    <g>
      <path d={`M0 0L${w} ${h}V0L0 ${h}Z`} {...S} />
      <path d={`M${w / 2} ${h / 2}L${w} ${h}V0Z`} fill="var(--ink)" />
    </g>
  )
};
const tank: SymbolDef = {
  id: 'tank', label: 'Tank / vessel', w: 56, h: 90, text: 'V-1',
  draw: (w, h) => {
    const ry = Math.min(14, h * 0.16);
    return <path d={`M0 ${ry}A${w / 2} ${ry} 0 0 1 ${w} ${ry}V${h - ry}A${w / 2} ${ry} 0 0 1 0 ${h - ry}Z`} {...S} />;
  }
};
const hx: SymbolDef = {
  id: 'hx', label: 'Heat exchanger', w: 46, h: 46, text: 'E-1', labelAt: 'below',
  draw: (w, h) => {
    const r = Math.min(w, h) / 2 - 1, cx = w / 2, cy = h / 2;
    return (
      <g>
        <circle cx={cx} cy={cy} r={r} {...S} />
        <path d={`M0 ${cy}H${cx - r * 0.6}L${cx - r * 0.3} ${cy - r * 0.5}L${cx + r * 0.05} ${cy + r * 0.5}L${cx + r * 0.35} ${cy - r * 0.5}L${cx + r * 0.6} ${cy}H${w}`} {...L} />
      </g>
    );
  }
};
const instrument: SymbolDef = {
  id: 'instrument', label: 'Instrument', w: 38, h: 38, text: 'PI',
  draw: (w, h) => {
    const r = Math.min(w, h) / 2 - 1;
    return <g><circle cx={w / 2} cy={h / 2} r={r} {...S} /><path d={`M${w / 2 - r} ${h / 2}H${w / 2 + r}`} {...L} strokeWidth={1} opacity={0.55} /></g>;
  }
};
const pipe: SymbolDef = {
  id: 'pipe', label: 'Line', w: 80, h: 12, text: '', labelAt: 'above', ports: ['w', 'e'],
  draw: (w, h) => (
    <g>
      <path d={`M0 ${h / 2}H${w}`} {...L} strokeWidth={1.8} />
      <path d={`M${w / 2 + 6} ${h / 2}l-10 -5v10Z`} fill="var(--ink)" />
    </g>
  )
};

const joint: SymbolDef = {
  id: 'joint', label: 'Joint', w: 12, h: 12, text: '', labelAt: 'above', ports: ['c'],
  draw: (w, h) => <circle cx={w / 2} cy={h / 2} r={Math.min(w, h) / 2 - 1} {...S} strokeWidth={1.6} />
};
const member: SymbolDef = {
  id: 'member', label: 'Member', w: 12, h: 12, text: '', compound: 'member', ports: ['c'],
  draw: (w, h) => <path d={`M0 ${h}L${w} 0`} {...L} strokeWidth={3} />
};

export const PACKS: PackDef[] = [
  { id: 'flowchart', label: 'Flowchart', symbols: [process, decision, terminal, io, documentSym, database], edge: { routing: 'ortho', arrow: true, width: 1.5 } },
  { id: 'block', label: 'Block diagram', symbols: [block, sum, gain, integrator], edge: { routing: 'ortho', arrow: true, width: 1.5 } },
  { id: 'freebody', label: 'Free-body', symbols: [body, force, moment, pin, roller, fixed], edge: { routing: 'straight', arrow: false, width: 1.5 } },
  { id: 'circuit', label: 'Circuit', symbols: [resistor, capacitor, inductor, vsource, ground, diode, switchSym, node], edge: { routing: 'ortho', arrow: false, width: 1.5 } },
  { id: 'pid', label: 'P&ID', symbols: [pump, valve, checkValve, tank, hx, instrument, pipe], edge: { routing: 'ortho', arrow: true, width: 1.8 } },
  { id: 'truss', label: 'Truss', symbols: [joint, member, pin, roller], edge: { routing: 'straight', arrow: false, width: 3 } }
];

const ALL: Record<string, SymbolDef> = {};
for (const p of PACKS) for (const s of p.symbols) ALL[s.id] = s;

export const symbolDef = (kind: string): SymbolDef => ALL[kind] ?? process;
export const packDef = (id: string): PackDef => PACKS.find((p) => p.id === id) ?? PACKS[0];

/** Tray preview: the symbol scaled into a small box. */
export function SymbolPreview({ s, size = 34 }: { s: SymbolDef; size?: number }) {
  const pad = 3;
  const k = Math.min((size - 2 * pad) / s.w, (size - 2 * pad) / s.h, 1.4);
  const w = s.w * k, h = s.h * k;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <g transform={`translate(${(size - w) / 2} ${(size - h) / 2}) scale(${k})`}>{s.compound === 'member'
        ? <g><path d={`M0 ${s.h}L${s.w} 0`} stroke="var(--ink)" strokeWidth={3 / k} /><circle cx={0} cy={s.h} r={3 / k} fill="var(--paper)" stroke="var(--ink)" strokeWidth={1.4 / k} /><circle cx={s.w} cy={0} r={3 / k} fill="var(--paper)" stroke="var(--ink)" strokeWidth={1.4 / k} /></g>
        : s.draw(s.w, s.h)}</g>
    </svg>
  );
}
