// The floating pen palette (ui.penActive). Docks to the left or right edge (drag to switch); bottom on phones.
import { useEffect, useRef, useState } from 'react';
import { GripVertical, GripHorizontal, Hand, X, Undo2 } from 'lucide-react';
import { useStore, setUI, useSettings, updateSettings } from '../../store';
import { usePen, setPenState, activeColor, activeWidth, lastSurface } from './penStore';
import { ToolButtons, PenOptions } from './tools';
import { colorVar } from './render';
import './ink.css';

function usePhone() {
  const q = '(max-width: 700px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return m;
}

export function PenPalette() {
  const open = useStore((s) => s.ui.penActive && s.ui.route.name === 'page');
  const st = useSettings();
  const s = usePen();
  const phone = usePhone();
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [optsAt, setOptsAt] = useState<HTMLElement | null>(null);
  const dock = phone ? 'bottom' : st.dock ?? 'right';

  // Escape closes the palette (when focus is not in a field).
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('input,textarea,.pop')) setUI({ penActive: false });
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);

  if (!open) return null;

  const onGripDown = (e: React.PointerEvent) => {
    if (phone) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
  };
  const onGripMove = (e: React.PointerEvent) => {
    if (!drag) return;
    setDrag({ ...drag, dx: e.clientX - drag.x, dy: e.clientY - drag.y });
  };
  const onGripUp = (e: React.PointerEvent) => {
    if (!drag) return;
    const side = e.clientX < window.innerWidth / 2 ? 'left' : 'right';
    setDrag(null);
    if (side !== st.dock) updateSettings({ dock: side });
  };

  const color = activeColor(s);
  const width = activeWidth(s);
  const showOpts = s.tool !== 'eraser' && s.tool !== 'lasso';

  return (
    <div
      ref={ref}
      className={'pen-palette dock-' + dock + (drag ? ' dragging' : '')}
      role="toolbar"
      aria-label="Pen palette"
      aria-orientation={dock === 'bottom' ? 'horizontal' : 'vertical'}
      style={drag ? { transform: `translate(${drag.dx}px, calc(-50% + ${drag.dy}px))` } : undefined}
    >
      <button
        className="pp-grip"
        title={phone ? 'Pen palette' : 'Drag to the other edge for left- or right-handed use'}
        aria-label="Move palette"
        onPointerDown={onGripDown}
        onPointerMove={onGripMove}
        onPointerUp={onGripUp}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={() => updateSettings({ dock: st.dock === 'left' ? 'right' : 'left' })}
      >
        {dock === 'bottom' ? <GripHorizontal size={14} /> : <GripVertical size={14} />}
      </button>
      <ToolButtons vertical={dock !== 'bottom'} />
      <span className="pp-sep" />
      {showOpts && (
        <button className="ink-tool pp-color" title="Colour and width" aria-label="Colour and width" onClick={(e) => setOptsAt(e.currentTarget)}>
          <span className="pp-color-dot" style={{ background: colorVar(color), transform: `scale(${Math.min(1.4, 0.6 + width / 8)})` }} />
        </button>
      )}
      <button
        className="ink-tool"
        aria-pressed={s.fingerDraws}
        title={s.fingerDraws ? 'Finger draws (on) — finger scrolling is off on ink surfaces' : 'Finger draws (off) — finger scrolls, pen draws'}
        aria-label="Finger draws"
        onClick={() => setPenState({ fingerDraws: !s.fingerDraws })}
      >
        <Hand size={18} strokeWidth={1.9} />
      </button>
      <button
        className="ink-tool hide-phone-pp"
        title="Undo the last stroke (Ctrl+Z inside a drawing, or double-tap with a finger)"
        aria-label="Undo last stroke"
        onClick={() => lastSurface.current?.undo()}
      >
        <Undo2 size={17} strokeWidth={1.9} />
      </button>
      <button className="ink-tool pp-close" title="Close palette (P)" aria-label="Close pen palette" onClick={() => setUI({ penActive: false })}>
        <X size={17} strokeWidth={2} />
      </button>
      {optsAt && <PenOptions anchor={optsAt} onClose={() => setOptsAt(null)} placement={dock === 'bottom' ? 'top-start' : 'right-start'} />}
    </div>
  );
}
