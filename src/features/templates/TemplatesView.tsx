import { useState } from 'react';
import { Download, LayoutTemplate, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useStore, addCustomKind, createPage, deleteCustomKind, renameCustomKind, setUI, toast, vaultNotebooks } from '../../store';
import type { CustomKind } from '../../types';
import { ask } from '../../ui/Dialogs';
import { chooseNotebook } from '../export/archive';
import { pickFile } from '../export';
import { DISCIPLINES, EXAMPLES, type Discipline, type Example } from './gallery';
import { exportTemplate, importTemplate } from './share';
import './templates.css';

async function useExample(x: Example) {
  const notebookId = await chooseNotebook(`Add “${x.title}” to`, 'Worked examples', 'Add');
  if (notebookId) createPage({ notebookId, title: x.title, kind: 'calc', tags: x.tags, blocks: x.blocks(), open: true });
}

async function pickTemplate() {
  const f = (await pickFile('.json,application/json'))?.[0];
  if (!f) return;
  try { importTemplate(JSON.parse(await f.text())); }
  catch (e: any) { toast(e instanceof SyntaxError ? 'That is not a UniNote template' : e?.message ?? String(e), { tone: 'err' }); }
}

export function TemplatesView() {
  const kinds = useStore((s) => s.customKinds);
  const [only, setOnly] = useState<Discipline | ''>('');
  return (
    <div className="view">
      <div className="view-head">
        <span className="vw-ico teal"><LayoutTemplate size={22} /></span>
        <div className="grow">
          <h1>Templates</h1>
          <p className="small muted vw-lede">Worked examples to copy and change, and your own page kinds to reuse or share.</p>
        </div>
        <button className="btn outline" onClick={() => { void pickTemplate(); }}><Upload size={15} /> Import a template</button>
      </div>

      <div className="vw-group-h">Your page kinds</div>
      {kinds.length ? (
        <div className="tg-list card">{kinds.map((k) => <KindRow key={k.id} k={k} />)}</div>
      ) : (
        <p className="small muted tg-none">None yet. Open a page laid out the way you like, and choose “Save as page kind” in its menu.</p>
      )}

      <div className="vw-group-h">Worked examples</div>
      <div className="vw-toolbar">
        <span className="seg tg-seg" role="group" aria-label="Discipline">
          <button aria-pressed={!only} onClick={() => setOnly('')}>All</button>
          {DISCIPLINES.map((d) => <button key={d.id} aria-pressed={only === d.id} onClick={() => setOnly(d.id)}>{d.name.split(' ')[0]}</button>)}
        </span>
      </div>
      {DISCIPLINES.filter((d) => !only || d.id === only).map((d) => (
        <section key={d.id} className="tg-group" aria-label={d.name}>
          <h2 className="tg-h">{d.name}</h2>
          <div className="tg-grid">
            {EXAMPLES.filter((x) => x.discipline === d.id).map((x) => (
              <button key={x.id} className="tg-card card" onClick={() => { void useExample(x); }}>
                <b>{x.title}</b>
                <span className="small muted">{x.blurb}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function KindRow({ k }: { k: CustomKind }) {
  const remove = () => {
    const { id: _id, vaultId: _v, ...rest } = k;
    const used = Object.values(useStore.getState().pages).filter((p) => p.kind === `custom:${k.id}` && !p.trashed).length;
    deleteCustomKind(k.id);
    toast(`Page kind “${k.name}” deleted${used ? `. The ${used} page${used === 1 ? '' : 's'} made from it stay` : ''}`, { action: { label: 'Undo', run: () => { addCustomKind(rest, k.id); } } });
  };
  const rename = async () => { const n = (await ask({ title: 'Rename page kind', label: 'Name', initial: k.name }))?.trim(); if (n) renameCustomKind(k.id, n); };
  const notebookId = vaultNotebooks().find((n) => !n.system)?.id;
  return (
    <div className="tg-row">
      <span className="grow ellipsis"><b className="small">{k.name}</b> <span className="xs muted tnum">{k.blocks.length} block{k.blocks.length === 1 ? '' : 's'}</span></span>
      <button className="btn sm outline" onClick={() => setUI({ newPageOpen: { kind: `custom:${k.id}`, notebookId } })}><Plus size={13} /> New page</button>
      <button className="btn sm outline" onClick={() => exportTemplate(k)}><Download size={13} /> Share<span className="hide-phone"> as file</span></button>
      <button className="btn icon sm" title="Rename" aria-label={`Rename ${k.name}`} onClick={rename}><Pencil size={14} /></button>
      <button className="btn icon sm" title="Delete" aria-label={`Delete ${k.name}`} onClick={remove}><Trash2 size={14} /></button>
    </div>
  );
}
