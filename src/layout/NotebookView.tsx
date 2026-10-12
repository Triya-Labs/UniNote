import { useShallow } from 'zustand/react/shallow';
import { FilePlus2, ClipboardList, ListTodo } from 'lucide-react';
import { useStore, vaultPages, navigate, setUI, statusLabel } from '../store';
import { kindIcon, kindName } from '../kinds';
import { relTime } from '../util/dates';
import { blockToText } from '../editor/markdown';

/** Overview of a notebook: every page as a card. */
export function NotebookView({ notebookId }: { notebookId: string }) {
  const nb = useStore((s) => s.notebooks[notebookId]);
  const pages = useStore(useShallow((s) => vaultPages(s).filter((p) => p.notebookId === notebookId).sort((a, b) => b.updatedAt - a.updatedAt)));
  if (!nb) return <div className="empty">Notebook not found.</div>;
  return (
    <div className="view">
      <header className="view-head">
        <span className="view-emoji">{nb.icon}</span>
        <div className="grow">
          <h1 className="serif">{nb.title}</h1>
          <div className="small muted">{pages.length} page{pages.length === 1 ? '' : 's'}</div>
        </div>
        <button className="btn outline" onClick={() => navigate({ name: 'register', notebookId })}><ClipboardList size={15} /> Registers</button>
        <button className="btn outline" onClick={() => navigate({ name: 'actions', notebookId })}><ListTodo size={15} /> Actions</button>
        <button className="btn primary" onClick={() => setUI({ newPageOpen: { notebookId } })}><FilePlus2 size={15} /> New page</button>
      </header>
      <div className="card-grid">
        {pages.map((p) => {
          const Icon = kindIcon(p.kind);
          const preview = p.blocks.map(blockToText).filter(Boolean).join(' · ').slice(0, 180);
          return (
            <button key={p.id} className="page-card card" onClick={() => navigate({ name: 'page', pageId: p.id })}>
              <div className="row xs muted"><Icon size={13} /> {kindName(p.kind)} <span className="spacer" />
                {p.status !== 'draft' && <span className={'chip st-chip st-' + p.status}>{statusLabel(p.status)} · {p.rev}</span>}
              </div>
              <div className="pc-title serif">{p.title || 'Untitled'}</div>
              <div className="pc-preview small muted">{preview || 'Empty page'}</div>
              <div className="xs muted">Edited {relTime(p.updatedAt)}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
