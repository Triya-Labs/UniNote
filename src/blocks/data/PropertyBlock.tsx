import { useEffect, useRef, useState } from 'react';
import { Package, Droplets, Cog, Shapes, BookOpen, Plus, MoreHorizontal, ArrowUp, ArrowDown, Trash2, AlertTriangle, Info, Atom } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { PropertyCardData, Page } from '../../types';
import { useSettings, insertBlock, toast } from '../../store';
import { Menu, type MenuEntry } from '../../ui/Popover';
import { renderMath } from '../../editor/inline';
import { parseQuantity, prettyUnit } from '../../calc/api';
import { REFERENCE_SETS, type RefSet } from './reference';
import { toIdent } from './TableBlock';
import './data.css';

export const CATEGORIES: Record<PropertyCardData['category'], { label: string; icon: any }> = {
  material: { label: 'Material', icon: Package },
  fluid: { label: 'Fluid', icon: Droplets },
  component: { label: 'Component', icon: Cog },
  other: { label: 'Other', icon: Shapes }
};

const GREEK = new Set(['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Phi', 'Psi', 'Omega']);

const greek = (s: string) => '\\' + (s === 'epsilon' ? 'varepsilon' : s === 'phi' ? 'varphi' : s);
const part = (s: string) => (GREEK.has(s) ? greek(s) : s.length === 1 ? s : `\\mathrm{${s}}`);

/** "S_y" → S_{y}, "epsilon_0" → \epsilon_{0}, "T_abs" → T_{\mathrm{abs}}, "cp" → \mathit{cp}. */
export function keyToTex(key: string): string {
  const k = key.trim();
  if (!k) return '';
  const [base, ...rest] = k.split('_');
  const b = GREEK.has(base) ? greek(base) : base.length === 1 ? base : `\\mathit{${base}}`;
  if (!rest.length) return b;
  const sub = rest.filter(Boolean).map(part).join(',');
  return sub ? `${b}_{${sub}}` : b;
}

const isQuantity = (v: string, dec: '.' | ',') => !!parseQuantity(v, dec);

/** Display a quantity string prettily: "997 kg/m^3" → "997 kg/m³", decimal comma if set. */
function prettyQty(v: string, dec: '.' | ','): string {
  const q = parseQuantity(v, dec);
  if (!q) return v;
  const num = /^\s*([-+]?(?:\d+[.,]?\d*|[.,]\d+)(?:e[-+]?\d+)?)/i.exec(v)?.[1] ?? String(q.value);
  let n = num.replace(/e([-+]?\d+)$/i, (_m, e) => ` × 10${toSup(e)}`);
  if (dec === ',') n = n.replace('.', ',');
  return q.unit ? `${n} ${prettyUnit(q.unit).replace(/\^-1/g, '⁻¹').replace(/\^(-?\d)/g, (_m, e) => toSup(e))}` : n;
}
const SUP: Record<string, string> = { '-': '⁻', '+': '', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
const toSup = (s: string) => s.split('').map((c) => SUP[c] ?? c).join('');

function uniqueName(page: Page, name: string, selfId?: string) {
  const used = new Set(page.blocks.filter((b) => b.id !== selfId && (b.type === 'property' || b.type === 'table' || b.type === 'datalog')).map((b) => b.data.name).filter(Boolean));
  if (!used.has(name)) return name;
  let i = 2;
  while (used.has(`${name}${i}`)) i++;
  return `${name}${i}`;
}

export function PropertyBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<PropertyCardData>) {
  const d = block.data;
  const st = useSettings();
  const dec = st.decimal ?? '.';
  const isStatic = !!(ctx.print || ctx.embedded);
  const canEdit = editable && !isStatic;
  const cat = CATEGORIES[d.category] ?? CATEGORIES.other;
  const CatIcon = d.reference?.startsWith('CODATA') ? Atom : cat.icon;
  const [catMenu, setCatMenu] = useState<HTMLElement | null>(null);
  const [refMenu, setRefMenu] = useState<HTMLElement | null>(null);
  const [rowMenu, setRowMenu] = useState<{ i: number; el: HTMLElement } | null>(null);
  const [focusRow, setFocusRow] = useState<{ i: number; field: 'key' | 'value' } | null>(null);
  const [nm, setNm] = useState(d.name);
  useEffect(() => setNm(d.name), [d.name]);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focus == null) return;
    titleRef.current?.focus();
    clearFocus();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const setProp = (i: number, patch: Partial<PropertyCardData['props'][number]>) =>
    update((dd) => ({ props: dd.props.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));

  const insertRef = (r: RefSet) => {
    const isDefault = d.props.length <= 1 && (d.props[0]?.key === 'E' && d.props[0]?.value === '200 GPa' || !d.props[0]?.value) && (d.title === 'Material' || !d.title);
    if (isDefault) {
      update({ ...structuredClone(r.data), name: uniqueName(page, r.data.name, block.id) });
    } else {
      insertBlock(page.id, block.id, 'property', { ...structuredClone(r.data), name: uniqueName(page, r.data.name) }, { focus: false });
    }
    toast(`Inserted “${r.label}” — reference values, verify for your design`);
  };

  const refItems: MenuEntry[] = [];
  let lastGroup = '';
  for (const r of REFERENCE_SETS) {
    if (r.group !== lastGroup) { if (lastGroup) refItems.push('-'); refItems.push({ heading: r.group }); lastGroup = r.group; }
    refItems.push({ label: r.label, sub: r.sub, onSelect: () => insertRef(r) });
  }

  const commitName = () => {
    const v = toIdent(nm) || 'item';
    setNm(v);
    if (v !== d.name) update({ name: v });
  };

  return (
    <div className={'pc' + (isStatic ? ' static' : '')}>
      <div className="pc-head">
        <button className={'pc-cat cat-' + d.category} disabled={!canEdit} onClick={(e) => setCatMenu(e.currentTarget)} title={`${cat.label} — change category`} aria-label={`Category: ${cat.label}`}>
          <CatIcon size={17} strokeWidth={1.8} />
        </button>
        <div className="pc-titles">
          {canEdit ? (
            <input ref={titleRef} className="pc-title" value={d.title} placeholder="Untitled card" aria-label="Card title" onChange={(e) => update({ title: e.target.value })} />
          ) : <div className="pc-title static">{d.title || 'Untitled card'}</div>}
          <div className="pc-sub">
            <span className="pc-cat-label">{cat.label}</span>
            <span className="pc-dot" aria-hidden>·</span>
            <span className="pc-use">use as</span>
            {canEdit ? (
              <input
                className="pc-name mono"
                value={nm}
                size={Math.max(3, nm.length)}
                aria-label="Name used in calculations"
                title="Name used in calculations"
                onChange={(e) => setNm(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              />
            ) : <code className="pc-name static mono">{d.name}</code>}
            {d.props[0]?.key && <span className="pc-example mono">{d.name}.{d.props[0].key}</span>}
          </div>
        </div>
        {canEdit && (
          <button className="btn sm pc-refbtn" onClick={(e) => setRefMenu(e.currentTarget)} title="Insert from reference (non-licensed data only)">
            <BookOpen size={13} /> <span className="pc-refbtn-text">Reference</span>
          </button>
        )}
      </div>

      <div className="pc-list" role="table" aria-label={`${d.title} properties`}>
        {d.props.map((p, i) => {
          const ok = !p.value.trim() || isQuantity(p.value, dec);
          const keyOk = !p.key || /^[A-Za-z_]\w*$/.test(p.key);
          return (
            <div key={i} className="pc-row" role="row">
              <div className="pc-left" role="cell">
                <KeyField value={p.key} editable={canEdit} ok={keyOk} autoFocus={focusRow?.i === i && focusRow.field === 'key'} onFocused={() => setFocusRow(null)}
                  onChange={(key) => setProp(i, { key })} />
                {canEdit ? (
                  <input className="pc-label" value={p.label ?? ''} placeholder="label" aria-label="Label" onChange={(e) => setProp(i, { label: e.target.value || undefined })} />
                ) : p.label ? <span className="pc-label static">{p.label}</span> : null}
              </div>
              <div className="pc-right" role="cell">
                <ValueField value={p.value} dec={dec} editable={canEdit} ok={ok}
                  autoFocus={focusRow?.i === i && focusRow.field === 'value'} onFocused={() => setFocusRow(null)}
                  onChange={(value) => setProp(i, { value })}
                  onEnter={() => {
                    if (i === d.props.length - 1) { update((dd) => ({ props: [...dd.props, { key: '', value: '' }] })); setFocusRow({ i: i + 1, field: 'key' }); }
                    else setFocusRow({ i: i + 1, field: 'value' });
                  }} />
                {!ok && <div className="pc-err" role="alert"><AlertTriangle size={11} /> Not a quantity — e.g. 250 MPa</div>}
                {!keyOk && <div className="pc-err" role="alert"><AlertTriangle size={11} /> Key must be a name like S_y</div>}
              </div>
              {canEdit && (
                <button className="btn icon sm pc-more" onClick={(e) => setRowMenu({ i, el: e.currentTarget })} aria-label={`Property ${p.key} menu`}>
                  <MoreHorizontal size={14} />
                </button>
              )}
            </div>
          );
        })}
        {!d.props.length && <div className="pc-empty xs muted">No properties yet.</div>}
      </div>

      {canEdit && (
        <button className="pc-add" onClick={() => { update((dd) => ({ props: [...dd.props, { key: '', value: '' }] })); setFocusRow({ i: d.props.length, field: 'key' }); }}>
          <Plus size={13} /> Property
        </button>
      )}
      {(d.note || d.reference) && (
        <div className="pc-note">
          <Info size={12} aria-hidden />
          <span>{d.note}{d.note && d.reference ? ' · ' : ''}{d.reference && <span className="muted">{d.reference}</span>}</span>
        </div>
      )}

      {catMenu && (
        <Menu anchor={catMenu} onClose={() => setCatMenu(null)} width={190} items={[
          { heading: 'Category' },
          ...(Object.keys(CATEGORIES) as PropertyCardData['category'][]).map((c) => ({ label: CATEGORIES[c].label, icon: CATEGORIES[c].icon, onSelect: () => update({ category: c }) }))
        ]} />
      )}
      {refMenu && <Menu anchor={refMenu} onClose={() => setRefMenu(null)} width={290} items={refItems} />}
      {rowMenu && (
        <Menu anchor={rowMenu.el} onClose={() => setRowMenu(null)} width={190} items={[
          { label: 'Move up', icon: ArrowUp, disabled: rowMenu.i === 0, onSelect: () => update((dd) => { const p = dd.props.slice(); [p[rowMenu.i - 1], p[rowMenu.i]] = [p[rowMenu.i], p[rowMenu.i - 1]]; return { props: p }; }) },
          { label: 'Move down', icon: ArrowDown, disabled: rowMenu.i === d.props.length - 1, onSelect: () => update((dd) => { const p = dd.props.slice(); [p[rowMenu.i + 1], p[rowMenu.i]] = [p[rowMenu.i], p[rowMenu.i + 1]]; return { props: p }; }) },
          '-',
          { label: 'Remove property', icon: Trash2, danger: true, onSelect: () => update((dd) => ({ props: dd.props.filter((_, j) => j !== rowMenu.i) })) }
        ]} />
      )}
    </div>
  );
}

function KeyField({ value, editable, ok, onChange, autoFocus, onFocused }: { value: string; editable: boolean; ok: boolean; onChange: (v: string) => void; autoFocus?: boolean; onFocused?: () => void }) {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus) { setEditing(true); onFocused?.(); } }, [autoFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (editing) { ref.current?.focus(); ref.current?.select(); } }, [editing]);
  if (editing || (editable && !value)) {
    return (
      <input
        ref={ref}
        className={'pc-key-input mono' + (ok ? '' : ' bad')}
        value={value}
        placeholder="key"
        aria-label="Key (name used in calculations)"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value.replace(/\s+/g, '_'))}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
      />
    );
  }
  return (
    <button className="pc-key" disabled={!editable} onClick={() => setEditing(true)} title={`${value} — click to edit`} aria-label={`Key ${value}`}>
      <span dangerouslySetInnerHTML={{ __html: renderMath(keyToTex(value)) }} />
    </button>
  );
}

function ValueField({ value, dec, editable, ok, onChange, onEnter, autoFocus, onFocused }: {
  value: string; dec: '.' | ','; editable: boolean; ok: boolean; onChange: (v: string) => void; onEnter: () => void; autoFocus?: boolean; onFocused?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus) { setEditing(true); onFocused?.(); } }, [autoFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (editing) { ref.current?.focus(); ref.current?.select(); } }, [editing]);
  if (editing || (editable && !value)) {
    return (
      <input
        ref={ref}
        className={'pc-val-input mono' + (ok ? '' : ' bad')}
        value={value}
        placeholder="250 MPa"
        aria-label="Value with unit"
        aria-invalid={!ok}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); onEnter(); }
          if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
    );
  }
  return (
    <button className={'pc-val tnum' + (ok ? '' : ' bad')} disabled={!editable} onClick={() => setEditing(true)} title={value} aria-label={`Value ${value}`}>
      {prettyQty(value, dec)}
    </button>
  );
}

export function propertyToText(d: PropertyCardData): string {
  return [d.title, d.name, ...d.props.map((p) => `${d.name}.${p.key} ${p.label ?? ''} = ${p.value}`), d.note ?? ''].filter(Boolean).join('\n');
}

export function propertyToMarkdown(d: PropertyCardData): string {
  const rows = d.props.map((p) => `| \`${d.name}.${p.key}\` | ${p.label ?? ''} | ${p.value} |`);
  return [`**${d.title}** (\`${d.name}\`, ${d.category})`, '', '| Key | Property | Value |', '| --- | --- | ---: |', ...rows, ...(d.note ? ['', `*${d.note}${d.reference ? ' — ' + d.reference : ''}*`] : [])].join('\n');
}
