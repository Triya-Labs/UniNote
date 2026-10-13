import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Block, InkStroke, Page } from '../../types';
import { useStore, setUI, patchBlock } from '../../store';
import { InkSurface } from './InkSurface';
import { StrokesLayer, defaultLabels } from './render';
import { penWake, usePen } from './penStore';
import './ink.css';

/** Design width of the margin column: margin strokes are stored in CSS px from the column's top-left at this width. */
export const MARGIN_W = 150;
/** The narrowest strip worth drawing in (an iPad portrait page gives 40 px of column + the desk beside the sheet). */
export const MARGIN_MIN_W = 56;
/** How far past the sheet's edge the strip may spill when the column alone is too tight. */
const MARGIN_SPILL_MAX = 32;

/**
 * Ink drawn in the margin beside a block. Always shows the block's margin strokes; becomes a drawing surface while
 * the pen palette is open — or the moment a stylus touches the strip (no mode to enter first). Margin notes are
 * allowed on sealed pages (not on issued / locked ones).
 */
export function MarginInk({ page, block, editable }: { page: Page; block: Block; editable: boolean }) {
  const penActive = useStore((s) => s.ui.penActive);
  const penSeen = usePen((s) => s.penSeen);
  const ref = useRef<HTMLDivElement>(null);
  const room = useMarginRoom(ref);
  const [h, setH] = useState(0);
  const strokes = block.margin ?? [];
  // The margin is a drawing surface only where the layout gives it a real strip (≥ MARGIN_MIN_W px, spilling a little
  // over the sheet's edge when the column is tight).
  const roomy = room.w >= MARGIN_MIN_W;
  const canDraw = penActive && editable && roomy;
  // A strip that is not drawing yet still listens for a pen so the first stroke wakes it.
  const wakeable = !penActive && editable && roomy;
  const show = strokes.length > 0 || canDraw || wakeable;

  useLayoutEffect(() => {
    if (!show) return;
    const blockEl = ref.current?.closest('.block') as HTMLElement | null;
    if (!blockEl) return;
    const m = () => setH(Math.max(28, Math.round(blockEl.getBoundingClientRect().height)));
    m();
    const ro = new ResizeObserver(m);
    ro.observe(blockEl);
    return () => ro.disconnect();
  }, [show]);

  // iPad: a stylus touching the sleeping strip must not scroll the page (the surface takes over).
  useEffect(() => {
    const el = ref.current;
    if (!el || !wakeable) return;
    const ts = (e: TouchEvent) => { const t: any = e.touches[0]; if (t && t.touchType === 'stylus') e.preventDefault(); };
    el.addEventListener('touchstart', ts, { passive: false });
    return () => el.removeEventListener('touchstart', ts);
  }, [wakeable]);

  const label = useMemo(() => defaultLabels(page), [page]);
  const onChange = useCallback((margin: InkStroke[]) => patchBlock(page.id, block.id, { margin }), [page.id, block.id]);

  // Nothing to show: keep a zero-size node so the room beside this block can still be measured.
  if (!show) return <div ref={ref} className="margin-ink empty" aria-hidden />;
  // Room for ink that runs past the block's bottom edge.
  const contentBottom = strokes.reduce((m, s) => Math.max(m, ...s.points.map((p) => p.y)), 0);
  const height = Math.max(h, 28);
  const active = canDraw;
  const stripW = roomy ? Math.min(MARGIN_W, room.w) : MARGIN_W;
  // The strip hugs the column's left edge and may spill over the sheet's edge (negative right offset).
  const style = { height, width: stripW, right: roomy ? Math.min(0, room.col - stripW) : 0 };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!wakeable || e.pointerType !== 'pen') return; // fingers and the mouse still need the palette
    penWake(e.nativeEvent, ref.current, () => setUI({ penActive: true }));
  };

  return (
    <div
      ref={ref}
      className={'margin-ink' + (active ? ' is-active' : '') + (wakeable ? ' wakeable' : '')}
      style={{ ...style, touchAction: wakeable && penSeen ? 'none' : undefined }}
      aria-label={strokes.length ? 'Margin ink' : undefined}
      onPointerDown={wakeable ? onPointerDown : undefined}
    >
      {active ? (
        <InkSurface
          strokes={strokes}
          onChange={onChange}
          width={stripW}
          height={height}
          editable
          active
          page={page}
          label={label}
          historyKey={'margin:' + block.id}
          ariaLabel="Margin — draw notes beside this block"
        />
      ) : (
        <svg className="ink-svg" viewBox={`0 0 ${stripW} ${Math.max(height, contentBottom)}`} width={stripW} height={Math.max(height, contentBottom)} aria-hidden>
          <StrokesLayer strokes={strokes} label={label} />
        </svg>
      )}
    </div>
  );
}

/**
 * How much room the layout gives a margin strip: `col` is the sheet's right column (`.bmargin`, 150 px on a desktop,
 * 40 px on a tablet, 16 px on a phone) and `w` is that column plus the desk visible beside the sheet (capped), which
 * the strip may spill onto. Measured from the DOM, so it follows the sidebar, the split pane and the window.
 */
export function marginRoom(el: HTMLElement | null): { col: number; w: number } {
  const colEl = el?.closest('.bmargin') as HTMLElement | null;
  const pageEl = el?.closest('.page') as HTMLElement | null;
  if (!colEl || !pageEl) return { col: 0, w: 0 };
  const col = Math.round(colEl.getBoundingClientRect().width);
  const scrollEl = (pageEl.closest('.page-scroll') as HTMLElement | null) ?? pageEl.parentElement;
  const pageRight = pageEl.getBoundingClientRect().right;
  const outerRight = scrollEl ? scrollEl.getBoundingClientRect().right - (scrollEl.offsetWidth - scrollEl.clientWidth) : window.innerWidth;
  const desk = Math.max(0, Math.round(outerRight - pageRight));
  return { col, w: col + Math.min(desk, MARGIN_SPILL_MAX) };
}

function useMarginRoom(ref: React.RefObject<HTMLDivElement | null>) {
  const [room, setRoom] = useState<{ col: number; w: number }>({ col: 0, w: 0 });
  const roomRef = useRef(room);
  useLayoutEffect(() => {
    const measure = () => {
      const r = marginRoom(ref.current);
      if (r.col !== roomRef.current.col || r.w !== roomRef.current.w) { roomRef.current = r; setRoom(r); }
    };
    measure();
    const pageEl = ref.current?.closest('.page') as HTMLElement | null;
    let ro: ResizeObserver | null = null;
    if (pageEl && typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(measure); ro.observe(pageEl); }
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, []); // eslint-disable-line
  return room;
}
