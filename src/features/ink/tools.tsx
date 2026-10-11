// Shared tool buttons for the pen palette and the mini tool rows on sketch / image blocks.
import { useState } from 'react';
import {
  PenLine, Highlighter, Eraser, Lasso, Minus, MoveUpRight, Square, Circle, RulerDimensionLine, Type, ChevronDown,
  MessageSquareText, Shapes
} from 'lucide-react';
import { Popover } from '../../ui/Popover';
import {
  usePen, setTool, setActiveColor, setActiveWidth, activeColor, activeWidth, INK_COLORS, COLOR_LABEL, SHAPE_TOOLS,
  type InkTool, type ShapeTool
} from './penStore';
import { colorVar } from './render';

export const TOOL_META: Record<InkTool, { label: string; icon: any; key?: string }> = {
  pen: { label: 'Pen', icon: PenLine, key: '1–3' },
  highlighter: { label: 'Highlighter', icon: Highlighter, key: 'H' },
  eraser: { label: 'Eraser — erases whole strokes', icon: Eraser, key: 'E' },
  lasso: { label: 'Lasso — select, move, scale, recolour, copy', icon: Lasso, key: 'L' },
  line: { label: 'Line', icon: Minus },
  arrow: { label: 'Arrow', icon: MoveUpRight },
  rect: { label: 'Rectangle', icon: Square },
  ellipse: { label: 'Ellipse', icon: Circle },
  dimension: { label: 'Dimension line', icon: RulerDimensionLine, key: 'D' },
  text: { label: 'Text label', icon: Type, key: 'T' },
  callout: { label: 'Callout', icon: MessageSquareText }
};

const WIDTHS: Record<string, number[]> = {
  pen: [1.2, 2, 3.2, 5],
  highlighter: [8, 14, 22],
  shape: [1, 1.6, 2.6, 4],
  text: [12, 15, 19, 26]
};
const widthKind = (t: InkTool) => (t === 'pen' ? 'pen' : t === 'highlighter' ? 'highlighter' : t === 'text' || t === 'callout' ? 'text' : 'shape');

/** The three pens, highlighter, eraser, lasso and a shapes button. */
export function ToolButtons({ compact = false, vertical = false, extra }: { compact?: boolean; vertical?: boolean; extra?: InkTool[] }) {
  const s = usePen();
  const [shapesAt, setShapesAt] = useState<HTMLElement | null>(null);
  const [optsAt, setOptsAt] = useState<HTMLElement | null>(null);
  const isShape = (SHAPE_TOOLS as string[]).includes(s.tool);
  const ShapeIcon = TOOL_META[isShape ? s.tool : s.lastShape].icon;
  const cls = 'ink-tool' + (compact ? ' compact' : '');
  return (
    <>
      {s.pens.map((p, i) => {
        const on = s.tool === 'pen' && s.pen === i;
        return (
          <button
            key={i}
            className={cls + ' pen'}
            aria-pressed={on}
            title={`Pen ${i + 1} · ${COLOR_LABEL[p.color] ?? p.color} (${i + 1})${on ? ' — click again for colour & width' : ''}`}
            aria-label={`Pen ${i + 1}, ${COLOR_LABEL[p.color] ?? p.color}`}
            style={{ ['--sw' as any]: colorVar(p.color) }}
            onClick={(e) => (on ? setOptsAt(e.currentTarget) : setTool('pen', i))}
          >
            <PenLine size={compact ? 15 : 18} strokeWidth={1.9} />
            <span className="ink-tool-dot" style={{ width: 3 + p.width * 1.2, height: 3 + p.width * 1.2 }} />
          </button>
        );
      })}
      <button
        className={cls + ' hl'}
        aria-pressed={s.tool === 'highlighter'}
        title="Highlighter (H)"
        aria-label="Highlighter"
        style={{ ['--sw' as any]: colorVar(s.highlighter.color) }}
        onClick={(e) => (s.tool === 'highlighter' ? setOptsAt(e.currentTarget) : setTool('highlighter'))}
      >
        <Highlighter size={compact ? 15 : 18} strokeWidth={1.9} />
      </button>
      <button className={cls} aria-pressed={s.tool === 'eraser'} title="Eraser (E) — erases whole strokes. The pen's eraser end and barrel button erase too." aria-label="Eraser" onClick={() => setTool('eraser')}>
        <Eraser size={compact ? 15 : 18} strokeWidth={1.9} />
      </button>
      <button className={cls} aria-pressed={s.tool === 'lasso'} title="Lasso (L) — select ink to move, scale, recolour or copy" aria-label="Lasso" onClick={() => setTool('lasso')}>
        <Lasso size={compact ? 15 : 18} strokeWidth={1.9} />
      </button>
      {extra?.map((t) => {
        const M = TOOL_META[t];
        return (
          <button key={t} className={cls} aria-pressed={s.tool === t} title={M.label} aria-label={M.label} onClick={(e) => (s.tool === t ? setOptsAt(e.currentTarget) : setTool(t))}>
            <M.icon size={compact ? 15 : 18} strokeWidth={1.9} />
          </button>
        );
      })}
      <button
        className={cls + ' shapes'}
        aria-pressed={isShape}
        title="Shapes: line, arrow, rectangle, ellipse, dimension, text"
        aria-label="Shapes"
        aria-haspopup="menu"
        onClick={(e) => setShapesAt(e.currentTarget)}
      >
        {isShape ? <ShapeIcon size={compact ? 15 : 18} strokeWidth={1.9} /> : <Shapes size={compact ? 15 : 18} strokeWidth={1.9} />}
        <ChevronDown size={9} className="ink-tool-caret" />
      </button>
      {shapesAt && (
        <Popover anchor={shapesAt} onClose={() => setShapesAt(null)} placement={vertical ? 'right-start' : 'bottom-start'} width={210} className="ink-shapes-pop">
          <div className="menu-label">Shapes</div>
          {SHAPE_TOOLS.map((t: ShapeTool) => {
            const M = TOOL_META[t];
            return (
              <button key={t} className="menu-item" data-active={s.tool === t} onClick={() => { setTool(t); setShapesAt(null); }}>
                <M.icon size={16} strokeWidth={1.75} />
                <span className="mi-text"><span>{M.label}</span></span>
                {M.key && <span className="mi-kbd">{M.key}</span>}
              </button>
            );
          })}
          <div className="menu-sep" />
          <div className="xs muted ink-pop-note">Tip: hold the pen still at the end of a stroke to straighten it.</div>
        </Popover>
      )}
      {optsAt && <PenOptions anchor={optsAt} onClose={() => setOptsAt(null)} placement={vertical ? 'right-start' : 'bottom-start'} />}
    </>
  );
}

/** Colour and width for the current tool. */
export function PenOptions({ anchor, onClose, placement = 'bottom-start' }: { anchor: HTMLElement; onClose: () => void; placement?: any }) {
  const s = usePen();
  const color = activeColor(s);
  const width = activeWidth(s);
  const kind = widthKind(s.tool);
  const widths = WIDTHS[kind];
  const label = s.tool === 'pen' ? `Pen ${s.pen + 1}` : TOOL_META[s.tool]?.label.split(' — ')[0];
  return (
    <Popover anchor={anchor} onClose={onClose} placement={placement} width={232} className="ink-opts">
      <div className="menu-label">{label}</div>
      {s.tool !== 'eraser' && s.tool !== 'lasso' && (
        <div className="ink-swatches" role="radiogroup" aria-label="Colour">
          {INK_COLORS.map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={color === c}
              className="ink-swatch"
              style={{ ['--sw' as any]: colorVar(c) }}
              title={COLOR_LABEL[c]}
              aria-label={COLOR_LABEL[c]}
              onClick={() => setActiveColor(c)}
            />
          ))}
        </div>
      )}
      <div className="menu-label">{kind === 'text' ? 'Text size' : 'Width'}</div>
      <div className="ink-widths" role="radiogroup" aria-label="Width">
        {widths.map((w) => (
          <button key={w} role="radio" aria-checked={Math.abs(width - w) < 0.01} className="ink-width" title={String(w)} onClick={() => setActiveWidth(w)}>
            {kind === 'text'
              ? <span style={{ fontSize: Math.min(22, w) }}>Aa</span>
              : <span className="ink-width-bar" style={{ height: Math.max(1.5, Math.min(14, kind === 'highlighter' ? w * 0.6 : w * 1.3)), background: colorVar(color) }} />}
          </button>
        ))}
      </div>
    </Popover>
  );
}
