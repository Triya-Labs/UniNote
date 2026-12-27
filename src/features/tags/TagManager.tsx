import { useMemo, useState } from 'react';
import { Tags, Pencil } from 'lucide-react';
import { useStore, setUI, toast } from '../../store';
import { Modal } from '../../ui/Modal';
import { confirmDialog } from '../../ui/Dialogs';
import { allTags, cleanTag, renameTag, validTag } from './tags';
import '../find/find.css';

const pagesLabel = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

/** Every tag in the vault: rename one, or give it another tag's name to merge the two. */
export function TagManager() {
  const open = useStore((s) => s.ui.dialog?.name === 'tags');
  return open ? <TagDialog /> : null;
}

function TagDialog() {
  const pages = useStore((s) => s.pages);
  const tags = useMemo(allTags, [pages]);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const close = () => setUI({ dialog: null });
  const shown = tags.filter((t) => t.tag.includes(cleanTag(filter)));

  const save = async () => {
    const from = editing!, to = cleanTag(name);
    if (!to || to === from) { setEditing(null); return; }
    if (!validTag(to)) { toast('A tag starts with a letter and has no spaces', { tone: 'warn' }); return; }
    const other = tags.find((t) => t.tag === to);
    if (other) {
      const ok = await confirmDialog({ title: `Merge #${from} into #${to}?`, message: `#${to} is already on ${pagesLabel(other.pages)}. The two tags become one.`, confirm: 'Merge' });
      if (!ok) return;
    }
    const r = renameTag(from, to);
    setEditing(null);
    toast(`${other ? 'Merged into' : 'Renamed to'} #${to} on ${pagesLabel(r.changed)}${r.kept ? `. ${pagesLabel(r.kept)} with locked content still ${r.kept === 1 ? 'has' : 'have'} #${from}` : ''}`, { action: { label: 'Undo', run: r.undo } });
  };

  return (
    <Modal title="Tags" icon={<Tags size={18} />} onClose={close}>
      {tags.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>No tags yet. Type #name in any text, or use the tag button under a page title.</p>
      ) : (
        <div className="col" style={{ gap: 10 }}>
          <p className="small muted" style={{ margin: 0 }}>Rename a tag on every page at once. Give it the name of another tag to merge them.</p>
          {tags.length > 8 && <input className="input" placeholder="Filter tags" aria-label="Filter tags" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          <div className="tm-list">
            {shown.map((t) => (
              <div key={t.tag} className="tm-row">
                {editing === t.tag ? (
                  <form className="row grow" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                    <input autoFocus className="input" aria-label={`New name for ${t.tag}`} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }} />
                    <button className="btn sm primary">Save</button>
                    <button type="button" className="btn sm" onClick={() => setEditing(null)}>Cancel</button>
                  </form>
                ) : (
                  <>
                    <button className="grow ellipsis" style={{ textAlign: 'left' }} onClick={() => { close(); setUI({ searchOpen: true, searchQuery: '#' + t.tag }); }}>#{t.tag}</button>
                    <span className="xs muted tnum">{pagesLabel(t.pages)}</span>
                    <button className="btn sm outline" onClick={() => { setEditing(t.tag); setName(t.tag); }}><Pencil size={12} /> Rename</button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
