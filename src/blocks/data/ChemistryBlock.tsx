import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, FlaskConical } from 'lucide-react';
import 'katex/contrib/mhchem';
import type { BlockProps } from '../../editor/types';
import type { ChemistryData } from '../../types';
import { renderMath } from '../../editor/inline';
import { checkBalance, chemToUnicode, type Balance } from './chem';
import './data.css';

const lines = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
/** mhchem is forgiving; just guard braces so a half-typed line cannot break the render. */
const ce = (l: string) => {
  let open = 0;
  for (const c of l) { if (c === '{') open++; if (c === '}') open = Math.max(0, open - 1); }
  return `\\ce{${l.replace(/\\(?!\w)/g, '')}${'}'.repeat(open)}}`;
};

function BalanceChip({ b }: { b: Balance }) {
  if (b.ok) return <span className="ch-bal ok"><CheckCircle2 size={12} /> balanced</span>;
  const parts = b.diffs.map((x) => `${x.el} ${fmt(x.left)}→${fmt(x.right)}`);
  if (b.charge) parts.push(`charge ${sgn(b.charge.left)}→${sgn(b.charge.right)}`);
  return <span className="ch-bal bad" title="Atoms on the left → atoms on the right"><AlertTriangle size={12} /> not balanced: {parts.join(', ')}</span>;
}
const fmt = (n: number) => String(+n.toFixed(3));
const sgn = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(+n.toFixed(3));

function Rendered({ text }: { text: string }) {
  const ls = lines(text);
  return (
    <div className="ch-lines">
      {ls.map((l, i) => {
        const b = checkBalance(l);
        return (
          <div key={i} className="ch-line">
            <span className="ch-math" dangerouslySetInnerHTML={{ __html: renderMath(ce(l), true) }} />
            {b && <BalanceChip b={b} />}
          </div>
        );
      })}
    </div>
  );
}

export function ChemistryBlock({ block, editable, update, focus, clearFocus, ctx }: BlockProps<ChemistryData>) {
  const d = block.data;
  const [editing, setEditing] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const isStatic = !!(ctx.print || ctx.embedded);
  const canEdit = editable && !isStatic;

  useEffect(() => {
    if (focus == null) return;
    if (canEdit) setEditing(true);
    clearFocus();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = ta.current;
    if (!editing || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }, [d.text, editing]);

  const empty = !d.text.trim();

  if (editing && canEdit) {
    return (
      <div className="ch editing">
        <div className="ch-edit">
          <FlaskConical size={14} className="ch-edit-icon" aria-hidden />
          <textarea
            ref={ta}
            className="ch-ta mono"
            value={d.text}
            rows={1}
            spellCheck={false}
            placeholder="2H2 + O2 -> 2H2O"
            aria-label="Chemical formula or reaction"
            onChange={(e) => update({ text: e.target.value })}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); setEditing(false); }
            }}
          />
        </div>
        <div className="ch-preview" aria-live="polite">
          {empty ? <span className="xs muted">Type formulas: H2O, SO4^2-, Fe^3+, (aq), arrows -&gt; &lt;=&gt; and conditions -&gt;[heat]</span> : <Rendered text={d.text} />}
        </div>
      </div>
    );
  }

  return (
    <div
      className={'ch' + (canEdit ? ' can-edit' : '') + (empty ? ' empty' : '')}
      role={canEdit ? 'button' : undefined}
      tabIndex={canEdit ? 0 : undefined}
      aria-label={canEdit ? `Chemistry: ${d.text || 'empty'} — press Enter to edit` : undefined}
      onClick={() => canEdit && setEditing(true)}
      onKeyDown={(e) => { if (canEdit && e.key === 'Enter') { e.preventDefault(); setEditing(true); } }}
    >
      {empty ? <span className="ch-placeholder"><FlaskConical size={14} /> Chemistry — type a formula or reaction</span> : <Rendered text={d.text} />}
    </div>
  );
}

export const chemToText = (d: ChemistryData) => (d.text ? `${d.text}\n${chemToUnicode(d.text)}` : '');
export const chemToMarkdown = (d: ChemistryData) => lines(d.text).map((l) => `$$\\ce{${l}}$$`).join('\n\n');
