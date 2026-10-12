import { openPage } from '../store';
import { usePageCalc, evalInline, nameUni } from './engine';
import { flashCalcLine } from './events';
import '../blocks/math/math.css';

/** Renders {{name}} (or {{expression}}) inside text with the current value from the page's calculations. */
export function InlineQuantity({ expr, pageId }: { expr: string; pageId?: string }) {
  const pc = usePageCalc(pageId);
  if (!pc) return <span className="chip iq bad" title="No calculations on this page">{expr}</span>;
  const r = evalInline(pc, expr);
  const go = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (r.blockId && pageId) {
      openPage(pageId, r.blockId);
      flashCalcLine({ blockId: r.blockId, name: r.name }, 120);
    }
  };
  if (r.error) {
    return (
      <span className="chip iq bad" title={r.error} onMouseDown={(e) => e.stopPropagation()} onClick={go}>
        {expr}
      </span>
    );
  }
  const label = r.name ? nameUni(r.name) : null;
  return (
    <span className="chip iq" title={r.name ? `${r.name} — click to show its line` : expr} onMouseDown={(e) => e.stopPropagation()} onClick={go}>
      {label ? <>{label.base}{label.sub && <sub>{label.sub}</sub>}</> : expr}
      <span className="iq-eq">=</span>
      {r.display}
    </span>
  );
}
