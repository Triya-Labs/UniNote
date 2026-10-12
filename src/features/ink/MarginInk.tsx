import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Block, InkStroke, Page } from '../../types';
import { useStore, patchBlock } from '../../store';
import { InkSurface } from './InkSurface';
import { StrokesLayer, defaultLabels } from './render';
import './ink.css';

/** Design width of the margin column: margin strokes are stored in CSS px from the column's top-left at this width. */
export const MARGIN_W = 150;

/**
 * Ink drawn in the margin beside a block. Always shows the block's margin strokes; becomes a drawing surface while
 * the pen palette is open. Margin notes are allowed on sealed pages (not on issued / locked ones).
 */
export function MarginInk({ page, block, editable }: { page: Page; block: Block; editable: boolean }) {
  const penActive = useStore((s) => s.ui.penActive);
  const roomy = useRoomyMargin();
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  const strokes = block.margin ?? [];
  // The margin is a drawing surface only where the layout has a real margin column (desktop widths).
  const canDraw = penActive && editable && roomy;
  const show = strokes.length > 0 || canDraw;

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

  const label = useMemo(() => defaultLabels(page), [page]);
  const onChange = useCallback((margin: InkStroke[]) => patchBlock(page.id, block.id, { margin }), [page.id, block.id]);

  if (!show) return null;
  // Room for ink that runs past the block's bottom edge.
  const contentBottom = strokes.reduce((m, s) => Math.max(m, ...s.points.map((p) => p.y)), 0);
  const height = Math.max(h, 28);
  const active = canDraw;

  return (
    <div ref={ref} className={'margin-ink' + (active ? ' is-active' : '')} style={{ height }} aria-label={strokes.length ? 'Margin ink' : undefined}>
      {active ? (
        <InkSurface
          strokes={strokes}
          onChange={onChange}
          width={MARGIN_W}
          height={height}
          editable
          active
          page={page}
          label={label}
          historyKey={'margin:' + block.id}
          ariaLabel="Margin — draw notes beside this block"
        />
      ) : (
        <svg className="ink-svg" viewBox={`0 0 ${MARGIN_W} ${Math.max(height, contentBottom)}`} width={MARGIN_W} height={Math.max(height, contentBottom)} aria-hidden>
          <StrokesLayer strokes={strokes} label={label} />
        </svg>
      )}
    </div>
  );
}

const ROOMY = '(min-width: 1101px)';
function useRoomyMargin() {
  const [m, setM] = useState(() => typeof window === 'undefined' || window.matchMedia(ROOMY).matches);
  useEffect(() => {
    const mq = window.matchMedia(ROOMY);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return m;
}
