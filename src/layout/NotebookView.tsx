import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { FilePlus2, ClipboardList, ListTodo, ListPlus, X, Plus } from 'lucide-react';
import { useStore, vaultPages, navigate, setUI, statusLabel, updateNotebook, toast } from '../store';
import { kindIcon, kindName } from '../kinds';
import { relTime } from '../util/dates';
import { blockToText } from '../editor/markdown';
import { slug } from '../util/misc';
import type { Notebook, PropertyDef } from '../types';

/** Overview of a notebook: every page as a card. */
export function NotebookView({ notebookId }: { notebookId: string }) {
  const nb = useStore((s) => s.notebooks[notebookId]);
  const pages = useStore(useShallow((s) => vaultPages(s).filter((p) => p.notebookId === notebookId).sort((a, b) => b.updatedAt - a.updatedAt)));
  if (!nb || nb.trashed) return <div className="empty">Notebook not found.</div>;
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
      {!nb.system && <Properties nb={nb} />}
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

// ------------------------------------------------------------------ typed properties (spec §3, §7: defined once per notebook)

const TYPES: [PropertyDef['type'], string][] = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['choice', 'Choice']];

function Properties({ nb }: { nb: Notebook }) {
  const defs = nb.properties ?? [];
  const [open, setOpen] = useState(defs.length > 0);
  const [label, setLabel] = useState('');
  const [type, setType] = useState<PropertyDef['type']>('text');
  const [options, setOptions] = useState('');
  const save = (next: PropertyDef[]) => updateNotebook(nb.id, { properties: next });
  const add = () => {
    const l = label.trim();
    if (!l) return;
    let key = slug(l) || 'prop';
    while (defs.some((d) => d.key === key)) key += '-2';
    const def: PropertyDef = { key, label: l, type, options: type === 'choice' ? options.split(',').map((o) => o.trim()).filter(Boolean) : undefined };
    save([...defs, def]);
    setLabel(''); setOptions(''); setType('text');
    toast(`Property “${l}” added to every page in ${nb.title}`);
  };
  return (
    <section className="nb-props card">
      <button className="nb-props-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ListPlus size={15} /> <b>Properties</b>
        <span className="xs muted">{defs.length ? defs.map((d) => d.label).join(' · ') : 'Typed fields every page in this notebook carries, e.g. Equipment no., Discipline, Sample ID'}</span>
      </button>
      {open && (
        <div className="nb-props-body">
          {defs.map((d) => (
            <div key={d.key} className="nb-prop">
              <span className="grow"><b>{d.label}</b> <span className="xs muted">{TYPES.find((t) => t[0] === d.type)?.[1]}{d.type === 'choice' && d.options?.length ? `: ${d.options.join(', ')}` : ''}</span></span>
              <button className="btn icon sm" aria-label={`Remove property ${d.label}`} title="Remove (values stay on the pages)" onClick={() => save(defs.filter((x) => x.key !== d.key))}><X size={13} /></button>
            </div>
          ))}
          <form className="nb-prop-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <input className="input" placeholder="Label, e.g. Equipment no." value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Property label" />
            <select className="select" value={type} onChange={(e) => setType(e.target.value as PropertyDef['type'])} aria-label="Property type">
              {TYPES.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
            </select>
            {type === 'choice' && <input className="input" placeholder="Options, comma-separated" value={options} onChange={(e) => setOptions(e.target.value)} aria-label="Choices" />}
            <button className="btn outline" disabled={!label.trim()}><Plus size={14} /> Add</button>
          </form>
          <p className="xs muted">Search them with <code>prop:Equipment=P-101</code>. They export in each page's Markdown front matter.</p>
        </div>
      )}
    </section>
  );
}
