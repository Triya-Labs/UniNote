import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Replace, Lock } from 'lucide-react';
import { useStore, currentPageId, openPage, setUI, toast } from '../../store';
import { Modal } from '../../ui/Modal';
import { findHits, pagesIn, replaceAll } from './replace';
import './find.css';

const many = (n: number, w: string) => `${n.toLocaleString()} ${n === 1 ? w : w + (w.endsWith('ch') ? 'es' : 's')}`;

export function FindReplace() {
  const open = useStore((s) => s.ui.dialog?.name === 'find');
  return open ? <FindDialog /> : null;
}

function FindDialog() {
  const pageId = useStore((s) => currentPageId(s))!;
  const pages = useStore((s) => s.pages);
  const nb = useStore((s) => (s.pages[pageId] ? s.notebooks[s.pages[pageId].notebookId] : undefined));
  const [query, setQuery] = useState('');
  const [to, setTo] = useState('');
  const [scope, setScope] = useState<'page' | 'notebook'>('page');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const q = useDeferredValue(query);
  const opts = { query: q, matchCase, wholeWord };
  const hits = useMemo(() => findHits(pagesIn(scope, pageId), opts), [pages, scope, pageId, q, matchCase, wholeWord]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = hits.reduce((n, h) => n + h.count, 0), locked = hits.reduce((n, h) => n + h.locked, 0);
  const close = () => setUI({ dialog: null });
  useEffect(() => { if (!pageId) close(); }, [pageId]);

  const run = (ids: string[], n: number) => {
    const r = replaceAll(ids, { query, matchCase, wholeWord }, to);
    if (r.pages.length) toast(`Replaced ${many(n, 'match')} on ${many(r.pages.length, 'page')}`, { action: { label: 'Undo', run: r.undoAll } });
  };

  return (
    <Modal title="Find and replace" icon={<Replace size={18} />} onClose={close} footer={
      <>
        <span className="small muted" style={{ marginRight: 'auto' }} role="status">
          {!q ? '' : total ? `${many(total, 'match')} on ${many(hits.filter((h) => h.count).length, 'page')}` : 'No matches'}
          {locked > 0 && <> · {locked} locked</>}
        </span>
        <button className="btn outline" onClick={close}>Close</button>
        <button className="btn primary" disabled={!total || q !== query} onClick={() => run(hits.map((h) => h.page.id), total)}>Replace all</button>
      </>
    }>
      <div className="col" style={{ gap: 12 }}>
        <div className="field"><label htmlFor="fr-find">Find</label><input id="fr-find" autoFocus className="input" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <div className="field"><label htmlFor="fr-to">Replace with</label><input id="fr-to" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
          <span className="seg" role="group" aria-label="Where">
            <button aria-pressed={scope === 'page'} onClick={() => setScope('page')}>This page</button>
            <button aria-pressed={scope === 'notebook'} onClick={() => setScope('notebook')}>All of {nb?.title ?? 'this notebook'}</button>
          </span>
          <label className="fr-opt small"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case</label>
          <label className="fr-opt small"><input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> Whole words</label>
        </div>
        {hits.length > 0 && (
          <div className="fr-hits">
            {hits.slice(0, 200).map((h) => (
              <div key={h.page.id} className="fr-hit">
                <button className="fr-main" onClick={() => { close(); openPage(h.page.id, h.blockId); }} title="Open the page there">
                  <span className="small"><b>{h.page.title || 'Untitled'}</b> <span className="muted tnum">{h.count + h.locked}</span>{h.locked > 0 && <Lock size={11} className="muted" aria-label={`${h.locked} in locked blocks`} />}</span>
                  {h.sample && <span className="xs muted ellipsis">{h.sample.before}<mark>{h.sample.hit}</mark>{h.sample.after}</span>}
                </button>
                {scope === 'notebook' && h.count > 0 && <button className="btn sm outline" onClick={() => run([h.page.id], h.count)}>Replace</button>}
              </div>
            ))}
          </div>
        )}
        <p className="xs muted" style={{ margin: 0 }}>Text, lists, tables, formulas, calculations and code are searched. Page titles, links to pages and locked blocks are not changed.</p>
      </div>
    </Modal>
  );
}
