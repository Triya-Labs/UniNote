// Paper backgrounds for sketches, drawn in design units with theme tokens.
import type { SketchData } from '../../types';

export type PaperKind = SketchData['paper'];

export const PAPERS: { id: PaperKind; label: string }[] = [
  { id: 'blank', label: 'Blank' },
  { id: 'grid', label: '5 mm grid' },
  { id: 'dot', label: 'Dot grid' },
  { id: 'isometric', label: 'Isometric' },
  { id: 'log', label: 'Log–log' },
  { id: 'polar', label: 'Polar' }
];

const S = 19; // 5 mm at 96 dpi ≈ 18.9 px

/** SVG background for a paper style. `uid` keeps pattern ids unique per block. */
export function Paper({ kind, w, h, uid }: { kind: PaperKind; w: number; h: number; uid: string }) {
  const id = (n: string) => `pp-${n}-${uid}`;
  const thin = 0.7, thick = 1;
  switch (kind) {
    case 'grid':
      return (
        <g className="ink-bg ink-paper">
          <defs>
            <pattern id={id('g')} width={S} height={S} patternUnits="userSpaceOnUse">
              <path d={`M${S} 0H0V${S}`} fill="none" stroke="var(--grid)" strokeWidth={thin} />
            </pattern>
            <pattern id={id('G')} width={S * 5} height={S * 5} patternUnits="userSpaceOnUse">
              <rect width={S * 5} height={S * 5} fill={`url(#${id('g')})`} />
              <path d={`M${S * 5} 0H0V${S * 5}`} fill="none" stroke="var(--grid-strong)" strokeWidth={thick} />
            </pattern>
          </defs>
          <rect width={w} height={h} fill={`url(#${id('G')})`} />
        </g>
      );
    case 'dot':
      return (
        <g className="ink-bg ink-paper">
          <defs>
            <pattern id={id('d')} width={S} height={S} patternUnits="userSpaceOnUse">
              <circle cx={S / 2} cy={S / 2} r={1.15} fill="var(--grid-strong)" />
            </pattern>
          </defs>
          <rect width={w} height={h} fill={`url(#${id('d')})`} />
        </g>
      );
    case 'isometric': {
      const dx = S * Math.cos(Math.PI / 6); // 16.45
      const tw = dx * 2;
      return (
        <g className="ink-bg ink-paper">
          <defs>
            <pattern id={id('i')} width={tw} height={S} patternUnits="userSpaceOnUse">
              <path d={`M0 0V${S}M${dx} 0V${S}M0 0L${tw} ${S}M0 ${S}L${tw} 0`} fill="none" stroke="var(--grid)" strokeWidth={thin} />
            </pattern>
          </defs>
          <rect width={w} height={h} fill={`url(#${id('i')})`} />
        </g>
      );
    }
    case 'log': {
      const dec = Math.max(120, Math.min(w, h) / 2); // decade size
      const lines: string[] = [];
      const strong: string[] = [];
      for (let x0 = 0; x0 <= w; x0 += dec) {
        for (let k = 1; k <= 9; k++) {
          const x = x0 + Math.log10(k) * dec;
          if (x > w) break;
          (k === 1 ? strong : lines).push(`M${x.toFixed(1)} 0V${h}`);
        }
      }
      for (let y0 = h; y0 >= 0; y0 -= dec) {
        for (let k = 1; k <= 9; k++) {
          const y = y0 - Math.log10(k) * dec;
          if (y < 0) break;
          (k === 1 ? strong : lines).push(`M0 ${y.toFixed(1)}H${w}`);
        }
      }
      return (
        <g className="ink-bg ink-paper">
          <path d={lines.join('')} stroke="var(--grid)" strokeWidth={thin} fill="none" />
          <path d={strong.join('')} stroke="var(--grid-strong)" strokeWidth={thick} fill="none" />
        </g>
      );
    }
    case 'polar': {
      const cx = w / 2, cy = h / 2;
      const R = Math.hypot(cx, cy);
      const rings: string[] = [], strongRings: string[] = [];
      for (let r = S * 2, i = 1; r < R; r += S * 2, i++) {
        const d = `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
        (i % 3 === 0 ? strongRings : rings).push(d);
      }
      const rays: string[] = [], strongRays: string[] = [];
      for (let a = 0; a < 360; a += 15) {
        const t = (a * Math.PI) / 180;
        const d = `M${cx} ${cy}L${(cx + R * Math.cos(t)).toFixed(1)} ${(cy - R * Math.sin(t)).toFixed(1)}`;
        (a % 90 === 0 ? strongRays : rays).push(d);
      }
      return (
        <g className="ink-bg ink-paper">
          <path d={rings.join('') + rays.join('')} stroke="var(--grid)" strokeWidth={thin} fill="none" />
          <path d={strongRings.join('') + strongRays.join('')} stroke="var(--grid-strong)" strokeWidth={thick} fill="none" />
          <circle cx={cx} cy={cy} r={2} fill="var(--grid-strong)" />
        </g>
      );
    }
    default:
      return null;
  }
}

/** Tiny preview swatch for the paper picker. */
export function PaperSwatch({ kind }: { kind: PaperKind }) {
  return (
    <svg width="22" height="16" viewBox="0 0 66 48" className="paper-swatch" aria-hidden>
      <rect width="66" height="48" rx="6" fill="var(--paper)" stroke="var(--line-2)" />
      <g transform="scale(0.85) translate(4 3)"><Paper kind={kind} w={66} h={48} uid={'sw-' + kind} /></g>
    </svg>
  );
}
