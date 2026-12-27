import { useMemo, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import {
  useStore, trashedNotebooks, trashedPages, restorePage, restoreNotebook, deletePageForever, deleteNotebookForever,
  emptyTrash, openPage, navigate, toast
} from '../../store';
import { kindIcon, kindName } from '../../kinds';
import { confirmDialog } from '../../ui/Dialogs';
import { relTime } from '../../util/dates';
import { fmtBytes } from '../../util/misc';
import type { Notebook, Page } from '../../types';
import './trash.css';

const pagesLabel = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

/** Deleted notebooks and pages: put them back, or delete them for good. */
export function TrashView() {
  const pages = useStore((s) => s.pages);
  const notebooks = useStore((s) => s.notebooks);
  const vaultId = useStore((s) => s.vaultId);
  const [busy, setBusy] = useState(false);
  const { nbs, loose, total } = useMemo(() => {
    const s = useStore.getState();
    const all = trashedPages(s);
    const nbs = trashedNotebooks(s).sort((a, b) => b.updatedAt - a.updatedAt)
      .map((nb) => ({ nb, pages: all.filter((p) => p.trashedWith === nb.id) }));
    const grouped = new Set(nbs.flatMap((x) => x.pages.map((p) => p.id)));
    const loose = all.filter((p) => !grouped.has(p.id)).sort((a, b) => (b.trashedAt ?? b.updatedAt) - (a.trashedAt ?? a.updatedAt));
    return { nbs, loose, total: all.length };
  }, [pages, notebooks, vaultId]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (job: () => Promise<{ pages: number; bytes: number }>) => {
    setBusy(true);
    try {
      const r = await job();
      toast(`Deleted ${pagesLabel(r.pages)} for good${r.bytes ? `, freed ${fmtBytes(r.bytes)}` : ''}`);
    } catch (e) {
      console.error('[UniNote] could not delete', e);
      toast('Could not delete. Try again.', { tone: 'err' });
    } finally { setBusy(false); }
  };
  const forever = 'The history goes with it. This cannot be undone.';

  const bringBackPage = (p: Page) => {
    restorePage(p.id);
    toast(`Restored “${p.title || 'Untitled'}”`, { action: { label: 'Open', run: () => openPage(p.id) } });
  };
  const bringBackNotebook = (nb: Notebook) => {
    restoreNotebook(nb.id);
    toast(`Restored “${nb.title}”`, { action: { label: 'Open', run: () => navigate({ name: 'notebook', notebookId: nb.id }) } });
  };

  return (
    <div className="view">
      <header className="view-head">
        <div className="grow">
          <h1 className="serif">Trash</h1>
          <div className="small muted">Deleted pages and notebooks stay here until you empty the trash.</div>
        </div>
        <button className="btn outline" disabled={busy || (!total && !nbs.length)} onClick={async () => {
          const what = [nbs.length ? `${nbs.length} notebook${nbs.length === 1 ? '' : 's'}` : '', total ? pagesLabel(total) : ''].filter(Boolean).join(' and ');
          if (await confirmDialog({ title: 'Empty the trash?', message: `${what} will be deleted for good, with their history and any attachments nothing else uses. This cannot be undone.`, confirm: 'Empty trash', danger: true })) run(emptyTrash);
        }}><Trash2 size={15} /> Empty trash</button>
      </header>
      {!nbs.length && !loose.length && <div className="empty"><Trash2 size={22} />The trash is empty.</div>}
      {nbs.length > 0 && (
        <section aria-label="Notebooks">
          <h2 className="trash-h">Notebooks</h2>
          <div className="trash-list">
            {nbs.map(({ nb, pages: inside }) => (
              <div key={nb.id} className="trash-row">
                <span aria-hidden>{nb.icon}</span>
                <span className="trash-main">
                  <span className="ellipsis">{nb.title}</span>
                  <span className="xs muted ellipsis">{pagesLabel(inside.length)} · deleted {relTime(nb.updatedAt)}</span>
                </span>
                <button className="btn sm outline" onClick={() => bringBackNotebook(nb)} aria-label={`Restore ${nb.title}`}><RotateCcw size={13} /> Restore</button>
                <button className="btn icon sm" disabled={busy} title="Delete forever" aria-label={`Delete ${nb.title} forever`} onClick={async () => {
                  if (await confirmDialog({ title: `Delete “${nb.title}” forever?`, message: `The notebook and every page of it in the trash will be deleted. ${forever}`, confirm: 'Delete forever', danger: true })) run(() => deleteNotebookForever(nb.id));
                }}><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        </section>
      )}
      {loose.length > 0 && (
        <section aria-label="Pages">
          <h2 className="trash-h">Pages</h2>
          <div className="trash-list">
            {loose.map((p) => {
              const Icon = kindIcon(p.kind);
              const nb = notebooks[p.notebookId];
              const title = p.title || 'Untitled';
              return (
                <div key={p.id} className="trash-row">
                  <Icon size={15} className="muted" aria-hidden />
                  <span className="trash-main">
                    <span className="ellipsis">{title}</span>
                    <span className="xs muted ellipsis">{nb ? `${nb.icon} ${nb.title}` : kindName(p.kind)} · deleted {relTime(p.trashedAt ?? p.updatedAt)}</span>
                  </span>
                  <button className="btn sm outline" onClick={() => bringBackPage(p)} aria-label={`Restore ${title}`}><RotateCcw size={13} /> Restore</button>
                  <button className="btn icon sm" disabled={busy} title="Delete forever" aria-label={`Delete ${title} forever`} onClick={async () => {
                    if (await confirmDialog({ title: `Delete “${title}” forever?`, message: forever, confirm: 'Delete forever', danger: true })) run(() => deletePageForever(p.id));
                  }}><Trash2 size={14} /></button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
