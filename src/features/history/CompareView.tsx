// Compare two versions of a page side by side (driven by ui.compare = {pageId, a, b}).
// Blocks are aligned by id; added / removed / changed blocks are marked; changed text shows a word diff;
// changed numbers are listed old → new per quantity.
import { useEffect, useMemo, useState } from 'react';
import { GitCompare, ArrowLeftRight, ArrowRight, Plus, Minus, PencilLine, Equal, Hash, MoveVertical } from 'lucide-react';
import type { ID, Page, Revision, Snapshot } from '../../types';
import { useStore, setUI, getSnapshots, getRevisions, statusLabel } from '../../store';
import { Modal } from '../../ui/Modal';
import { isoDateTime } from '../../util/dates';
import { StaticBlock, numbering } from '../print/StaticBlocks';
import { diffBlocks, diffText, wordDiff, quantityMoves, pageAt, type DiffRow, type QtyMove } from './diff';
import './history.css';

interface VersionOpt { id: ID | 'current'; label: string; group: 'Revisions' | 'Snapshots' | 'Now'; at: number; page: Page; by: string }

export function CompareView() {
  const cmp = useStore((s) => s.ui.compare);
  const page = useStore((s) => (cmp ? s.pages[cmp.pageId] : undefined));
  if (!cmp || !page) return null;
  return <Compare page={page} a={cmp.a} b={cmp.b} />;
}

function Compare({ page, a, b }: { page: Page; a: ID | 'current'; b: ID | 'current' }) {
  const [snaps, setSnaps] = useState<Snapshot[] | null>(null);
  const [revs, setRevs] = useState<Revision[]>([]);
  const [onlyChanges, setOnlyChanges] = useState(false);
  useEffect(() => {
    Promise.all([getSnapshots(page.id), getRevisions(page.id)]).then(([s, r]) => { setSnaps(s); setRevs(r); });
  }, [page.id]);

  const options: VersionOpt[] = useMemo(() => {
    const out: VersionOpt[] = [];
    for (const r of [...revs].reverse()) out.push({ id: r.id, group: 'Revisions', at: r.at, by: r.by, label: `Rev ${r.rev} · ${statusLabel(r.status)} · ${isoDateTime(r.at)}`, page: pageAt(page, r) });
    for (const s of [...(snaps ?? [])].reverse()) out.push({ id: s.id, group: 'Snapshots', at: s.at, by: s.author, label: `${isoDateTime(s.at)} · ${s.author}`, page: pageAt(page, s) });
    out.push({ id: 'current', group: 'Now', at: page.updatedAt, by: '', label: `Current · Rev ${page.rev} ${statusLabel(page.status)}`, page });
    return out;
  }, [revs, snaps, page]);

  // "Compare revisions" from the status menu opens current vs current: pick a sensible left side.
  useEffect(() => {
    if (snaps == null || a !== 'current' || b !== 'current') return;
    const left = revs.at(-1)?.id ?? snaps[0]?.id;
    if (left) setUI({ compare: { pageId: page.id, a: left, b: 'current' } });
  }, [snaps, revs, a, b, page.id]);

  const va = options.find((o) => o.id === a) ?? options[options.length - 1];
  const vb = options.find((o) => o.id === b) ?? options[options.length - 1];
  const rows = useMemo(() => diffBlocks(va.page.blocks, vb.page.blocks), [va.page.blocks, vb.page.blocks]);
  const moves = useMemo(() => quantityMoves(va.page, vb.page), [va.page, vb.page]);
  const headerChanges = useMemo(() => {
    const keys = new Set([...Object.keys(va.page.header), ...Object.keys(vb.page.header)]);
    return [...keys].filter((k) => (va.page.header[k] ?? '') !== (vb.page.header[k] ?? '')).map((k) => ({ k, before: va.page.header[k] ?? '', after: vb.page.header[k] ?? '' }));
  }, [va.page.header, vb.page.header]);

  const count = (c: DiffRow['change']) => rows.filter((r) => r.change === c).length;
  const changed = count('changed'), added = count('added'), removed = count('removed');
  const moved = rows.filter((r) => r.moved).length;
  const results = moves.filter((m) => !m.isInput);
  const inputs = moves.filter((m) => m.isInput);
  const blocksChanged = changed + added + removed;
  const eqA = useMemo(() => numbering(va.page.blocks), [va.page.blocks]);
  const eqB = useMemo(() => numbering(vb.page.blocks), [vb.page.blocks]);
  const set = (side: 'a' | 'b', id: string) => setUI({ compare: { pageId: page.id, a: side === 'a' ? id : a, b: side === 'b' ? id : b } });
  const close = () => setUI({ compare: null });
  const shown = onlyChanges ? rows.filter((r) => r.change !== 'same' || r.moved) : rows;
  const movesByBlock = useMemo(() => {
    const m = new Map<ID, QtyMove[]>();
    for (const q of moves) m.set(q.blockId, [...(m.get(q.blockId) ?? []), q]);
    return m;
  }, [moves]);

  return (
    <Modal title={<span>Compare · {page.title || 'Untitled'}</span>} icon={<GitCompare size={17} />} onClose={close} size="full" className="cmp-modal">
      <div className="cmp">
        <div className="cmp-pickers">
          <VersionPicker value={va.id} options={options} onChange={(id) => set('a', id)} label="Before" />
          <button className="btn icon" onClick={() => setUI({ compare: { pageId: page.id, a: b, b: a } })} aria-label="Swap sides" title="Swap"><ArrowLeftRight size={15} /></button>
          <VersionPicker value={vb.id} options={options} onChange={(id) => set('b', id)} label="After" />
        </div>

        <div className="cmp-summary" aria-live="polite">
          <b>{blocksChanged === 0 && !moves.length ? 'No differences' : `${blocksChanged} block${blocksChanged === 1 ? '' : 's'} changed`}</b>
          {results.length > 0 && <span className="cmp-sep">·</span>}
          {results.length > 0 && <b className="cmp-moved">{results.length} result{results.length === 1 ? '' : 's'} moved</b>}
          {inputs.length > 0 && <span className="cmp-sep">·</span>}
          {inputs.length > 0 && <span>{inputs.length} input{inputs.length === 1 ? '' : 's'} changed</span>}
          <span className="spacer" />
          {changed > 0 && <span className="chip amber"><PencilLine size={11} /> {changed} edited</span>}
          {added > 0 && <span className="chip green"><Plus size={11} /> {added} added</span>}
          {removed > 0 && <span className="chip red"><Minus size={11} /> {removed} removed</span>}
          {moved > 0 && <span className="chip hollow"><MoveVertical size={11} /> {moved} moved</span>}
          <label className="row xs cmp-only">
            <button type="button" className="switch" role="switch" aria-checked={onlyChanges} onClick={() => setOnlyChanges(!onlyChanges)} aria-label="Only changes" />
            Only changes
          </label>
        </div>

        {(moves.length > 0 || headerChanges.length > 0 || va.page.title !== vb.page.title) && (
          <div className="cmp-numbers">
            {va.page.title !== vb.page.title && <Move name="Title" before={va.page.title} after={vb.page.title} />}
            {headerChanges.map((h) => <Move key={h.k} name={h.k} before={h.before} after={h.after} />)}
            {inputs.length > 0 && <div className="cmp-nhead"><Hash size={11} /> Inputs changed</div>}
            {inputs.map((q) => <QMove key={'i' + q.name} q={q} />)}
            {results.length > 0 && <div className="cmp-nhead"><Hash size={11} /> Results moved</div>}
            {results.map((q) => <QMove key={'r' + q.name} q={q} />)}
          </div>
        )}

        <div className="cmp-grid">
          <div className="cmp-colhead"><span className="cmp-side">Before</span> {va.label}</div>
          <div className="cmp-colhead"><span className="cmp-side">After</span> {vb.label}</div>
          {snaps == null && <div className="empty cmp-full">Loading…</div>}
          {shown.map((r) => (
            <CompareRow key={r.id} r={r} pa={va.page} pb={vb.page} eqA={eqA.eq} eqB={eqB.eq} moves={movesByBlock.get(r.id)} />
          ))}
          {snaps != null && !shown.length && <div className="empty cmp-full"><Equal size={22} />The two versions are identical.</div>}
        </div>
      </div>
    </Modal>
  );
}

function VersionPicker({ value, options, onChange, label }: { value: string; options: VersionOpt[]; onChange: (id: string) => void; label: string }) {
  const groups = ['Revisions', 'Snapshots', 'Now'] as const;
  return (
    <label className="cmp-picker">
      <span className="xs muted">{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {groups.map((g) => {
          const opts = options.filter((o) => o.group === g);
          if (!opts.length) return null;
          return (
            <optgroup key={g} label={g}>
              {opts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </optgroup>
          );
        })}
      </select>
    </label>
  );
}

function Move({ name, before, after }: { name: string; before: string; after: string }) {
  return (
    <div className="cmp-move">
      <span className="cmp-qname">{name}</span>
      <span className="cmp-old">{before || '—'}</span>
      <ArrowRight size={12} className="muted" />
      <span className="cmp-new">{after || '—'}</span>
    </div>
  );
}

function QMove({ q }: { q: QtyMove }) {
  return (
    <button className={'cmp-move q ' + q.kind} onClick={() => document.querySelector(`[data-cmp-row="${q.blockId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
      <span className="cmp-qname mono">{q.name}</span>
      {q.kind === 'added' ? <span className="cmp-new tnum">new: {q.after}</span>
        : q.kind === 'removed' ? <span className="cmp-old tnum">removed (was {q.before})</span>
        : <><span className="cmp-old tnum">{q.before}</span><ArrowRight size={12} className="muted" /><span className="cmp-new tnum">{q.after}</span></>}
    </button>
  );
}

function CompareRow({ r, pa, pb, eqA, eqB, moves }: { r: DiffRow; pa: Page; pb: Page; eqA: Map<ID, number>; eqB: Map<ID, number>; moves?: QtyMove[] }) {
  const resultsMoved = r.change === 'same' && !!moves?.length;
  const [open, setOpen] = useState(r.change !== 'same' || resultsMoved);
  const Icon = r.change === 'added' ? Plus : r.change === 'removed' ? Minus : r.change === 'changed' ? PencilLine : resultsMoved ? Hash : null;
  const ops = useMemo(() => (r.change === 'changed' ? wordDiff(diffText(r.a), diffText(r.b)) : []), [r]);
  if (r.change === 'same' && !r.moved && !open) {
    return (
      <div className="cmp-row same collapsed" data-cmp-row={r.id} onClick={() => setOpen(true)} title="Unchanged — click to show">
        <div className="cmp-cell"><div className="cmp-mini">{(diffText(r.a) || r.a?.type || '').slice(0, 120)}</div></div>
        <div className="cmp-cell"><div className="cmp-mini">{(diffText(r.b) || r.b?.type || '').slice(0, 120)}</div></div>
      </div>
    );
  }
  const flag = r.change === 'changed' ? 'edited' : r.change === 'added' ? 'added' : r.change === 'removed' ? 'removed' : resultsMoved ? `${moves!.length} result${moves!.length === 1 ? '' : 's'} moved` : '';
  return (
    <div className={'cmp-row ' + r.change + (r.moved ? ' moved' : '') + (resultsMoved ? ' results' : '')} data-cmp-row={r.id}>
      <div className="cmp-cell a">
        {r.a ? <StaticBlock block={r.a} page={pa} ctx={{ index: 0, equationNumbers: eqA }} print={false} /> : <div className="cmp-empty">not in this version</div>}
      </div>
      <div className="cmp-cell b">
        {r.b ? <StaticBlock block={r.b} page={pb} ctx={{ index: 0, equationNumbers: eqB }} print={false} /> : <div className="cmp-empty">removed</div>}
      </div>
      {(flag || r.moved) && (
        <span className={'cmp-flag ' + (resultsMoved ? 'changed' : r.change)}>
          {Icon && <Icon size={10} />} {flag}{r.moved ? (flag ? ' · moved' : 'moved') : ''}
        </span>
      )}
      {(r.change === 'changed' || resultsMoved) && (
        <div className="cmp-strip">
          {moves && moves.length > 0 && (
            <div className="cmp-strip-q">
              {moves.map((q) => (
                <span key={q.name} className={'cmp-qchip' + (q.isInput ? ' input' : '')}>
                  <b className="mono">{q.name}</b>: {q.kind === 'moved' ? <>{q.before} <ArrowRight size={10} /> <b>{q.after}</b></> : q.kind === 'added' ? <>new {q.after}</> : <>removed</>}
                </span>
              ))}
            </div>
          )}
          {ops.length > 0 && (
            <pre className="cmp-words">
              {ops.map((o, i) => (o.op === 'eq' ? <span key={i}>{o.s}</span> : o.op === 'ins' ? <ins key={i}>{o.s}</ins> : <del key={i}>{o.s}</del>))}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
