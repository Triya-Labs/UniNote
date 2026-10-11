// History tab: a timeline scrubber over every snapshot of the page, revisions and status events.
// Dragging previews the page at that moment (overlay over the page); restore the page or single blocks.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  History, RotateCcw, GitCompare, X, Eye, Lock, CheckCircle2, SearchCheck, PencilLine, FileClock, ChevronLeft, ChevronRight,
  Undo2, Filter, Send, ClipboardCheck
} from 'lucide-react';
import type { Block, ID, Page, Revision, Snapshot, StatusEvent, StatusState } from '../../types';
import {
  useStore, setUI, getSnapshots, getRevisions, snapshotNow, restoreBlocks, putPage, toast, statusLabel, canEditBlock, settings
} from '../../store';
import { isoDateTime, relTime, shortDate, hhmm } from '../../util/dates';
import { StaticBlocks, StaticBlock, numbering } from '../print/StaticBlocks';
import { diffBlocks, blockSig, blockChangePoints, pageAt, diffText } from './diff';
import { blockToText } from '../../editor/markdown';
import { REVIEW_PROP } from './review-meta';
import './history.css';

interface Moment {
  id: ID | 'current';
  at: number;
  author: string;
  title: string;
  blocks: Block[];
  header: Record<string, string>;
  kind: 'snapshot' | 'revision' | 'current';
  rev?: Revision;
}

const ST_ICON: Record<StatusState, any> = { draft: PencilLine, check: SearchCheck, checked: CheckCircle2, issued: Lock };

export function useHistoryData(pageId: ID, updatedAt: number) {
  const [snaps, setSnaps] = useState<Snapshot[] | null>(null);
  const [revs, setRevs] = useState<Revision[]>([]);
  const reload = useCallback(async () => {
    const [s, r] = await Promise.all([getSnapshots(pageId), getRevisions(pageId)]);
    setSnaps(s);
    setRevs(r);
    return s;
  }, [pageId]);
  // Baseline: a page with no history gets a first snapshot of its current state.
  useEffect(() => {
    let live = true;
    reload().then(async (s) => {
      if (live && !s.length) { await snapshotNow(pageId); if (live) reload(); }
    });
    return () => { live = false; };
  }, [pageId, reload]);
  useEffect(() => {
    const t = setTimeout(reload, 900);
    return () => clearTimeout(t);
  }, [updatedAt, reload]);
  return { snaps, revs, reload };
}

export function HistoryTab({ page }: { page: Page }) {
  const { snaps, revs, reload } = useHistoryData(page.id, page.updatedAt);
  const preview = useStore((s) => (s.ui.historyPreview?.pageId === page.id ? s.ui.historyPreview.snapshotId : null));
  const flash = useStore((s) => s.ui.flashBlockId);
  const [blockFilter, setBlockFilter] = useState<ID | null>(() => (flash && page.blocks.some((b) => b.id === flash) ? flash : null));

  // Opened from a block's "Show history": filter to that block.
  useEffect(() => {
    if (flash && page.blocks.some((b) => b.id === flash)) setBlockFilter(flash);
  }, [flash]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the tab ends the preview.
  useEffect(() => () => {
    const hp = useStore.getState().ui.historyPreview;
    if (hp?.pageId === page.id) setUI({ historyPreview: null });
  }, [page.id]);

  const current: Moment = { id: 'current', at: page.updatedAt, author: settings().author, title: page.title, blocks: page.blocks, header: page.header, kind: 'current' };
  const allMoments: Moment[] = useMemo(() => {
    const list: Moment[] = (snaps ?? []).map((s) => ({ id: s.id, at: s.at, author: s.author, title: s.title, blocks: s.blocks, header: s.header, kind: 'snapshot' as const }));
    // Drop a trailing snapshot identical to now (it is "now").
    const last = list.at(-1);
    if (last && sameBlocks(last.blocks, page.blocks) && last.title === page.title) list.pop();
    return list;
  }, [snaps, page.blocks, page.title]);

  const filterPoints = useMemo(() => (blockFilter ? new Set(blockChangePoints(allMoments, blockFilter)) : null), [allMoments, blockFilter]);
  const moments = useMemo(() => {
    const base = filterPoints ? allMoments.filter((_, i) => filterPoints.has(i)) : allMoments;
    return [...base, current];
  }, [allMoments, filterPoints, current]); // eslint-disable-line react-hooks/exhaustive-deps

  const selIndex = (() => {
    if (!preview) return moments.length - 1;
    const i = moments.findIndex((m) => m.id === preview);
    return i < 0 ? moments.length - 1 : i;
  })();
  const sel = moments[selIndex];
  const revPreview = preview ? revs.find((r) => r.id === preview) : undefined;

  const select = (i: number) => {
    const m = moments[Math.max(0, Math.min(moments.length - 1, i))];
    setUI({ historyPreview: m.kind === 'current' ? null : { pageId: page.id, snapshotId: m.id as ID } });
  };

  if (snaps == null) return <div className="empty"><History size={22} />Loading history…</div>;

  const reviewMeta = page.props?.[REVIEW_PROP];
  const filterBlock = blockFilter ? page.blocks.find((b) => b.id === blockFilter) : undefined;

  return (
    <div className="hist">
      {reviewMeta && <ReviewCard page={page} meta={reviewMeta} />}

      {blockFilter && (
        <div className="hist-filter">
          <Filter size={12} />
          <span className="ellipsis">History of one block: <b>{filterBlock ? excerpt(filterBlock) || filterBlock.type : 'deleted block'}</b></span>
          <button className="btn icon sm" onClick={() => { setBlockFilter(null); setUI({ historyPreview: null }); }} aria-label="Show whole page history"><X size={12} /></button>
        </div>
      )}

      <div className="ctx-section-head">
        Timeline <span className="badge muted">{moments.length - 1}</span>
        <span className="spacer" />
        <button className="btn sm" onClick={async () => { await snapshotNow(page.id); await reload(); toast('Snapshot saved'); }} title="Save a snapshot now"><FileClock size={12} /> Snapshot</button>
      </div>

      <Scrubber moments={moments} index={selIndex} onChange={select} revs={revs} log={page.statusLog} />

      <div className={'hist-moment' + (sel.kind === 'current' ? ' now' : '')}>
        <div className="row">
          <button className="btn icon sm" disabled={selIndex === 0} onClick={() => select(selIndex - 1)} aria-label="Earlier"><ChevronLeft size={14} /></button>
          <div className="hm-when">
            <b>{sel.kind === 'current' ? 'Now' : relTime(sel.at)}</b>
            <span className="xs muted tnum">{sel.kind === 'current' ? `edited ${relTime(page.updatedAt)}` : `${isoDateTime(sel.at)} · ${sel.author}`}</span>
          </div>
          <button className="btn icon sm" disabled={selIndex === moments.length - 1} onClick={() => select(selIndex + 1)} aria-label="Later"><ChevronRight size={14} /></button>
        </div>
        {sel.kind !== 'current' && <MomentSummary page={page} m={sel} />}
        {sel.kind !== 'current' ? (
          <div className="hm-actions">
            <button className="btn sm primary" disabled={page.locked} onClick={() => restorePage(page, sel)} title={page.locked ? 'Issued pages are locked — start a new revision first' : 'Restore the whole page to this moment'}><RotateCcw size={12} /> Restore page</button>
            <button className="btn sm" onClick={() => setUI({ compare: { pageId: page.id, a: sel.id as ID, b: 'current' } })}><GitCompare size={12} /> Compare</button>
            <button className="btn sm" onClick={() => setUI({ historyPreview: null })}><X size={12} /> Back to now</button>
          </div>
        ) : (
          <p className="xs muted hm-hint">Drag along the timeline to see this page at any past moment. Nothing is ever lost: restoring saves the current state first.</p>
        )}
      </div>

      {blockFilter && <BlockVersions page={page} blockId={blockFilter} moments={moments} />}

      <div className="ctx-section-head hist-gap">Revisions</div>
      <div className="hist-revs">
        <div className="hist-rev current">
          <span className="hr-letter">{page.rev}</span>
          <div className="hr-main">
            <div className="row"><b className="small">Rev {page.rev}</b><StatusWord s={page.status} /><span className="xs muted">current</span></div>
            <div className="xs muted">{page.locked ? 'Issued and locked' : 'Working copy'} · edited {relTime(page.updatedAt)}</div>
          </div>
        </div>
        {[...revs].reverse().map((r) => (
          <div key={r.id} className={'hist-rev' + (preview === r.id ? ' active' : '')}>
            <span className="hr-letter">{r.rev}</span>
            <div className="hr-main">
              <div className="row"><b className="small">Rev {r.rev}</b><StatusWord s={r.status} /></div>
              <div className="xs muted tnum">{r.by} · {isoDateTime(r.at)}</div>
              {r.note && <div className="xs hr-note">{r.note}</div>}
              <div className="row hr-actions">
                <button className="btn sm" onClick={() => setUI({ historyPreview: preview === r.id ? null : { pageId: page.id, snapshotId: r.id } })}><Eye size={12} /> {preview === r.id ? 'Close' : 'Open'}</button>
                <button className="btn sm" onClick={() => setUI({ compare: { pageId: page.id, a: r.id, b: 'current' } })}><GitCompare size={12} /> Compare with current</button>
              </div>
            </div>
          </div>
        ))}
        {!revs.length && <div className="xs muted hist-none">No issued revisions yet. Issuing locks the page as Rev {page.rev}; later changes start Rev {String.fromCharCode(page.rev.charCodeAt(0) + 1)}.</div>}
      </div>

      {page.statusLog.length > 0 && (
        <>
          <div className="ctx-section-head hist-gap">Status trail</div>
          <ol className="hist-trail">
            {[...page.statusLog].reverse().map((e, i) => {
              const Icon = ST_ICON[e.state];
              return (
                <li key={i} className={'st-' + e.state}>
                  <Icon size={12} />
                  <span className="small"><b>{statusLabel(e.state)}</b> · Rev {e.rev}</span>
                  <span className="xs muted tnum">{e.by} · {isoDateTime(e.at)}</span>
                  {e.note && <span className="xs ht-note">{e.note}</span>}
                </li>
              );
            })}
          </ol>
        </>
      )}

      {(preview && (sel.kind !== 'current' || revPreview)) && (
        <PreviewOverlay page={page} m={revPreview ? revMoment(revPreview) : sel} focusBlock={blockFilter} />
      )}
    </div>
  );
}

function revMoment(r: Revision): Moment {
  return { id: r.id, at: r.at, author: r.by, title: r.title, blocks: r.blocks, header: r.header, kind: 'revision', rev: r };
}

function sameBlocks(a: Block[], b: Block[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || blockSig(a[i]) !== blockSig(b[i])) return false;
  return true;
}

function excerpt(b: Block) {
  try { const t = blockToText(b).replace(/\s+/g, ' ').trim(); return t.length > 40 ? t.slice(0, 39) + '…' : t; } catch { return ''; }
}

function StatusWord({ s }: { s: StatusState }) {
  const Icon = ST_ICON[s];
  return <span className={'chip st-' + s}><Icon size={10} /> {statusLabel(s)}</span>;
}

function MomentSummary({ page, m }: { page: Page; m: Moment }) {
  const rows = useMemo(() => diffBlocks(m.blocks, page.blocks), [m.blocks, page.blocks]);
  const changed = rows.filter((r) => r.change === 'changed').length;
  const added = rows.filter((r) => r.change === 'added').length;
  const removed = rows.filter((r) => r.change === 'removed').length;
  if (!changed && !added && !removed && m.title === page.title) return <div className="xs muted hm-diff">Same as now.</div>;
  return (
    <div className="hm-diff xs">
      Since then:
      {changed > 0 && <span className="chip amber">{changed} changed</span>}
      {added > 0 && <span className="chip green">{added} added</span>}
      {removed > 0 && <span className="chip red">{removed} deleted</span>}
      {m.title !== page.title && <span className="chip hollow">title</span>}
    </div>
  );
}

// ------------------------------------------------------------------ scrubber

function Scrubber({ moments, index, onChange, revs, log }: { moments: Moment[]; index: number; onChange: (i: number) => void; revs: Revision[]; log: StatusEvent[] }) {
  const track = useRef<HTMLDivElement>(null);
  const n = moments.length;
  const pos = (i: number) => (n <= 1 ? 100 : (i / (n - 1)) * 100);
  // Place an event in time between moments.
  const posAt = (t: number) => {
    if (n <= 1) return 100;
    let k = 0;
    while (k < n - 1 && moments[k + 1].at <= t) k++;
    const a = moments[k], b = moments[Math.min(n - 1, k + 1)];
    const f = b.at > a.at ? Math.min(1, Math.max(0, (t - a.at) / (b.at - a.at))) : 0;
    return pos(k + (k < n - 1 ? f : 0));
  };
  const fromX = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (x - r.left) / r.width));
    return Math.round(f * (n - 1));
  };
  const drag = useRef(false);
  const days = useMemo(() => {
    const out: { i: number; label: string }[] = [];
    let last = '';
    moments.forEach((m, i) => {
      const d = shortDate(m.at);
      if (d !== last) { out.push({ i, label: d }); last = d; }
    });
    return out.length > 6 ? [out[0], ...out.slice(1, -1).filter((_, k, arr) => k % Math.ceil(arr.length / 4) === 0), out[out.length - 1]] : out;
  }, [moments]);

  return (
    <div className="scrub">
      <div
        ref={track}
        className="scrub-track"
        role="slider"
        tabIndex={0}
        aria-label="Page history timeline"
        aria-valuemin={0}
        aria-valuemax={n - 1}
        aria-valuenow={index}
        aria-valuetext={index === n - 1 ? 'Now' : isoDateTime(moments[index].at)}
        onPointerDown={(e) => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); onChange(fromX(e.clientX)); }}
        onPointerMove={(e) => { if (drag.current) { const i = fromX(e.clientX); if (i !== index) onChange(i); } }}
        onPointerUp={() => { drag.current = false; }}
        onPointerCancel={() => { drag.current = false; }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(index - 1); }
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(index + 1); }
          if (e.key === 'Home') { e.preventDefault(); onChange(0); }
          if (e.key === 'End' || e.key === 'Escape') { e.preventDefault(); onChange(n - 1); }
        }}
      >
        <div className="scrub-rail" />
        <div className="scrub-fill" style={{ width: pos(index) + '%' }} />
        {moments.map((m, i) => (
          <span key={m.id} className={'scrub-tick' + (i === n - 1 ? ' now' : '')} style={{ left: pos(i) + '%' }} />
        ))}
        {log.map((e, i) => (
          <span key={'s' + i} className={'scrub-status st-' + e.state} style={{ left: posAt(e.at) + '%' }} title={`${statusLabel(e.state)} · Rev ${e.rev} · ${e.by} · ${isoDateTime(e.at)}`} />
        ))}
        {revs.map((r) => (
          <span key={r.id} className="scrub-rev" style={{ left: posAt(r.at) + '%' }} title={`Rev ${r.rev} issued ${isoDateTime(r.at)} by ${r.by}`}>{r.rev}</span>
        ))}
        <span className="scrub-thumb" style={{ left: pos(index) + '%' }} />
      </div>
      <div className="scrub-days xs muted tnum">
        {days.map((d) => (
          <span key={d.i} style={{ left: pos(d.i) + '%' }}>{d.i === n - 1 ? 'now' : d.label}</span>
        ))}
        {days[days.length - 1]?.i !== n - 1 && <span style={{ left: '100%' }}>now</span>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ restore

async function restorePage(page: Page, m: Moment) {
  const cur = useStore.getState().pages[page.id];
  if (cur.locked) { toast(`Rev ${cur.rev} is issued and locked — start a new revision to restore into it.`, { tone: 'warn' }); return; }
  if (cur.sealed) { toast('This record is sealed. Restoring would edit it; add an addendum instead.', { tone: 'warn' }); return; }
  restoreBlocks(page.id, m.blocks, m.title);
  setUI({ historyPreview: null });
}

export async function restoreOneBlock(pageId: ID, from: Block[], blockId: ID) {
  const cur = useStore.getState().pages[pageId];
  const src = from.find((b) => b.id === blockId);
  if (!cur || !src) return;
  const existing = cur.blocks.find((b) => b.id === blockId);
  if (cur.locked || (existing ? !canEditBlock(cur, existing) : !canEditBlock(cur, null) && !!cur.sealed)) {
    toast(cur.locked ? `Rev ${cur.rev} is issued and locked.` : 'This block is locked by a signature or seal.', { tone: 'warn' });
    return;
  }
  await snapshotNow(pageId);
  const fresh = useStore.getState().pages[pageId];
  let blocks: Block[];
  if (fresh.blocks.some((b) => b.id === blockId)) {
    blocks = fresh.blocks.map((b) => (b.id === blockId ? { ...structuredClone(src), updatedAt: Date.now(), changed: fresh.statusLog.length > 0 ? true : b.changed } : b));
  } else {
    // Re-insert after the nearest earlier block that still exists.
    const idx = from.findIndex((b) => b.id === blockId);
    let at = 0;
    for (let k = idx - 1; k >= 0; k--) {
      const j = fresh.blocks.findIndex((b) => b.id === from[k].id);
      if (j >= 0) { at = j + 1; break; }
    }
    blocks = fresh.blocks.slice();
    blocks.splice(at, 0, { ...structuredClone(src), updatedAt: Date.now() });
  }
  putPage(pageId, { blocks });
  toast('Block restored. The previous state is kept in History.', {
    action: { label: 'Show', run: () => setUI({ historyPreview: null, flashBlockId: blockId }) }
  });
}

// ------------------------------------------------------------------ block versions (filtered)

function BlockVersions({ page, blockId, moments }: { page: Page; blockId: ID; moments: Moment[] }) {
  const versions = moments.filter((m) => m.kind !== 'current' && m.blocks.some((b) => b.id === blockId)).reverse().slice(0, 30);
  const curBlock = page.blocks.find((b) => b.id === blockId);
  const { eq } = numbering(page.blocks);
  return (
    <div className="hist-bv">
      <div className="ctx-section-head hist-gap">Versions of this block <span className="badge muted">{versions.length}</span></div>
      {!versions.length && <div className="xs muted hist-none">No earlier versions recorded yet. Snapshots are taken while you edit (at most every 45 s).</div>}
      {versions.map((m) => {
        const b = m.blocks.find((x) => x.id === blockId)!;
        const same = curBlock && blockSig(curBlock) === blockSig(b);
        return (
          <div key={m.id} className="hist-bv-item">
            <div className="row xs">
              <b className="tnum">{shortDate(m.at)} {hhmm(m.at)}</b>
              <span className="muted">{m.author}</span>
              <span className="spacer" />
              {same ? <span className="chip hollow">same as now</span> : (
                <button className="btn sm" onClick={() => restoreOneBlock(page.id, m.blocks, blockId)} disabled={page.locked}><Undo2 size={11} /> Restore</button>
              )}
            </div>
            <div className="hist-bv-body" onClick={() => setUI({ historyPreview: { pageId: page.id, snapshotId: m.id as ID } })}>
              {['calc', 'code', 'equation', 'text', 'callout', 'quote', 'section', 'checklist'].includes(b.type)
                ? <pre className="hist-bv-text">{diffText(b) || '—'}</pre>
                : <StaticBlock block={b} page={pageAt(page, m)} ctx={{ index: 0, equationNumbers: eq }} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ preview overlay

function PreviewOverlay({ page, m, focusBlock }: { page: Page; m: Moment; focusBlock: ID | null }) {
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => { setHost(document.querySelector('#main > .pane')); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.modal')) setUI({ historyPreview: null }); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const rows = useMemo(() => diffBlocks(m.blocks, page.blocks), [m.blocks, page.blocks]);
  const status = useMemo(() => new Map(rows.map((r) => [r.id, r.change])), [rows]);
  const added = rows.filter((r) => r.change === 'added').length;
  const changed = rows.filter((r) => r.change === 'changed').length;
  const removed = rows.filter((r) => r.change === 'removed').length;
  const synthetic = useMemo(() => pageAt(page, m), [page, m]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusBlock) return;
    const el = scroller.current?.querySelector(`[data-hb="${focusBlock}"]`);
    el?.scrollIntoView({ block: 'center' });
  }, [focusBlock, m.id]);
  if (!host) return null;
  const label = m.kind === 'revision' ? `Rev ${m.rev!.rev} · ${statusLabel(m.rev!.status)}` : relTime(m.at);
  return createPortal(
    <div className="hp-overlay" role="region" aria-label="History preview">
      <div className="hp-bar">
        <History size={15} />
        <div className="hp-bar-text">
          <b>{label}</b>
          <span className="xs">{isoDateTime(m.at)} · {m.author} · read-only</span>
        </div>
        <div className="hp-chips hide-phone">
          {changed > 0 && <span className="chip amber">{changed} changed since</span>}
          {removed > 0 && <span className="chip red">{removed} deleted since</span>}
          {added > 0 && <span className="chip green">{added} added since</span>}
        </div>
        <span className="spacer" />
        <button className="btn sm" onClick={() => setUI({ compare: { pageId: page.id, a: m.id as ID, b: 'current' } })}><GitCompare size={13} /> <span className="hide-phone">Compare</span></button>
        <button className="btn sm primary" disabled={page.locked} onClick={() => restorePage(page, m)} title={page.locked ? 'Issued pages are locked' : undefined}><RotateCcw size={13} /> Restore page</button>
        <button className="btn icon sm" onClick={() => setUI({ historyPreview: null })} aria-label="Close preview" title="Back to now (Esc)"><X size={15} /></button>
      </div>
      <div className="hp-scroll" ref={scroller}>
        <article className="hp-page">
          <h1 className="hp-title serif">{m.title || 'Untitled'}</h1>
          {m.title !== page.title && <div className="xs muted hp-was">Title now: “{page.title}”</div>}
          <StaticBlocks
            page={synthetic}
            print={false}
            wrap={(b, node) => {
              const st = status.get(b.id) ?? 'same';
              const mark = st === 'removed' ? 'gone' : st;
              return (
                <div className={'hp-block hp-' + mark + (focusBlock === b.id ? ' focus' : '')} data-hb={b.id}>
                  <span className="hp-mark" title={st === 'changed' ? 'Changed since this moment' : st === 'removed' ? 'Deleted since this moment' : ''} />
                  {node}
                  {st !== 'same' && (
                    <div className="hp-side">
                      <span className={'hp-tag ' + mark}>{st === 'changed' ? 'changed since' : 'deleted since'}</span>
                      <button className="btn sm" disabled={page.locked} onClick={() => restoreOneBlock(page.id, m.blocks, b.id)}><Undo2 size={12} /> Restore block</button>
                    </div>
                  )}
                </div>
              );
            }}
          />
          {added > 0 && <div className="hp-added xs muted">{added} block{added > 1 ? 's were' : ' was'} added after this moment.</div>}
        </article>
      </div>
    </div>,
    host
  );
}

// ------------------------------------------------------------------ review copy (checker side)

function ReviewCard({ page, meta }: { page: Page; meta: string }) {
  let info: { author?: string; title?: string; rev?: string; importedAt?: number } = {};
  try { info = JSON.parse(meta); } catch { /* ignore */ }
  const stamp = async (state: StatusState, note?: string) => {
    putPage(page.id, (p) => ({ status: state, statusLog: [...p.statusLog, { state, by: settings().author, at: Date.now(), rev: p.rev, note }] }), { touch: false });
    toast(`Stamped ${statusLabel(state)}`);
  };
  const sendBack = async () => {
    const m = await import('../export/review');
    m.exportReviewFile(useStore.getState().pages[page.id]);
  };
  const open = page.comments.filter((c) => !c.resolved).length;
  return (
    <div className="hist-review">
      <div className="row"><ClipboardCheck size={15} /><b className="small">Review copy</b><span className="spacer" /><StatusWord s={page.status} /></div>
      <p className="xs">From <b>{info.author || 'the author'}</b> · Rev {info.rev ?? page.rev}{info.importedAt ? ` · received ${relTime(info.importedAt)}` : ''}. You can't change the author's blocks: add margin comments (block menu → Add a comment), stamp a status, then send the file back.</p>
      <div className="row hr-actions">
        <button className="btn sm" onClick={() => stamp('checked')}><CheckCircle2 size={12} /> Stamp Checked</button>
        <button className="btn sm" onClick={() => stamp('draft', 'Returned with comments')}><PencilLine size={12} /> Return for changes</button>
        <button className="btn sm primary" onClick={sendBack}><Send size={12} /> Send back ({open} comment{open === 1 ? '' : 's'})</button>
      </div>
    </div>
  );
}
