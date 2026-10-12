import { useMemo } from 'react';
import { ClipboardList, CheckCircle2, Circle, ArrowUpRight, Lock, Download, ClipboardCheck } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, navigate, openPage, updateBlock, canEditBlock, toast } from '../../store';
import { CALLOUTS } from '../../blocks/core/misc';
import { Inline, inlineToText } from '../../editor/inline';
import { kindIcon } from '../../kinds';
import { download } from '../../util/misc';
import { isoDate } from '../../util/dates';
import type { Block, CalloutData, CalloutType, ID, Notebook, Page } from '../../types';
import { NotebookSelect, useLocalPref } from './shared';
import './registers.css';

export const REGISTER_TYPES: CalloutType[] = ['assumption', 'question', 'decision', 'warning', 'verify'];

export interface RegisterItem {
  page: Page;
  block: Block<CalloutData>;
  type: CalloutType;
  resolved: boolean;
  index: number;
}

/** Every register callout in the vault (or one notebook), in notebook / page order. */
export function registerItems(pages: Record<ID, Page>, vaultId: ID, notebookId?: ID): RegisterItem[] {
  const out: RegisterItem[] = [];
  const list = Object.values(pages)
    .filter((p) => p.vaultId === vaultId && !p.trashed && (!notebookId || p.notebookId === notebookId))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (const p of list) {
    p.blocks.forEach((b, i) => {
      if (b.type !== 'callout') return;
      const d = b.data as CalloutData;
      if (!REGISTER_TYPES.includes(d.type) || !(d.text ?? '').trim()) return;
      out.push({ page: p, block: b as Block<CalloutData>, type: d.type, resolved: !!d.resolved, index: i });
    });
  }
  return out;
}

type StatusF = 'open' | 'closed' | 'all';

export function RegisterView({ notebookId, type }: { notebookId?: string; type?: string }) {
  const { pages, notebooks, vaultId } = useStore(useShallow((s) => ({ pages: s.pages, notebooks: s.notebooks, vaultId: s.vaultId })));
  const [status, setStatus] = useLocalPref<StatusF>('uninote.register.status', 'open');
  const all = useMemo(() => registerItems(pages, vaultId, notebookId), [pages, vaultId, notebookId]);
  const sel = (REGISTER_TYPES as string[]).includes(type ?? '') ? (type as CalloutType) : undefined;
  const byStatus = all.filter((it) => status === 'all' || (status === 'open' ? !it.resolved : it.resolved));
  const shown = byStatus.filter((it) => !sel || it.type === sel);
  const counts = Object.fromEntries(REGISTER_TYPES.map((t) => [t, byStatus.filter((it) => it.type === t).length])) as Record<CalloutType, number>;
  const openCount = all.filter((it) => !it.resolved).length;
  const nb = notebookId ? notebooks[notebookId] : undefined;
  const go = (patch: { notebookId?: string; type?: string }) => navigate({ name: 'register', notebookId, type: sel, ...patch }, { replace: true });

  // Group by notebook then page.
  const groups = useMemo(() => {
    const m = new Map<ID, { nb?: Notebook; pages: Map<ID, RegisterItem[]> }>();
    for (const it of shown) {
      let g = m.get(it.page.notebookId);
      if (!g) { g = { nb: notebooks[it.page.notebookId], pages: new Map() }; m.set(it.page.notebookId, g); }
      const arr = g.pages.get(it.page.id) ?? [];
      arr.push(it);
      g.pages.set(it.page.id, arr);
    }
    return [...m.values()];
  }, [shown, notebooks]);

  const exportMd = () => {
    const lines = [`# Register — ${nb?.title ?? 'All notebooks'}`, '', `Exported ${isoDate()} · ${status} items`, '', '| Type | Status | Text | Page |', '| --- | --- | --- | --- |'];
    for (const it of shown) lines.push(`| ${CALLOUTS[it.type].label} | ${it.resolved ? 'Closed' : 'Open'} | ${inlineToText(it.block.data.text).replace(/\|/g, '\\|').replace(/\n/g, ' ')} | ${it.page.title || 'Untitled'} |`);
    download(`register-${(nb?.title ?? 'all').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`, lines.join('\n') + '\n', 'text/markdown');
  };

  return (
    <div className="view reg-view">
      <div className="view-head">
        <span className="vw-ico violet"><ClipboardList size={22} /></span>
        <div className="grow">
          <h1>Registers{nb && <span className="vw-h1-sub"> · {nb.icon} {nb.title}</span>}</h1>
          <p className="small muted vw-lede">Every assumption, open question, decision, warning and to-verify note, collected from the pages themselves. Nobody maintains this by hand — close an item here or on its page. <b className="tnum">{openCount}</b> open.</p>
        </div>
      </div>

      <div className="vw-toolbar">
        <NotebookSelect value={notebookId} onChange={(id) => go({ notebookId: id })} />
        <div className="seg" role="group" aria-label="Status">
          {(['open', 'closed', 'all'] as StatusF[]).map((s) => (
            <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)}>{s === 'open' ? 'Open' : s === 'closed' ? 'Closed' : 'All'}</button>
          ))}
        </div>
        <span className="spacer" />
        <button className="btn sm outline" onClick={exportMd} disabled={!shown.length}><Download size={13} /> Markdown</button>
      </div>

      <div className="tabs vw-tabs" role="tablist">
        <button role="tab" className="tab" aria-selected={!sel} onClick={() => go({ type: undefined })}>All <span className="badge muted tnum">{byStatus.length}</span></button>
        {REGISTER_TYPES.map((t) => {
          const c = CALLOUTS[t];
          const Icon = c.icon;
          return (
            <button key={t} role="tab" className={'tab tone-' + c.tone} aria-selected={sel === t} onClick={() => go({ type: t })}>
              <Icon size={14} /> <span>{c.label}</span> <span className="badge muted tnum">{counts[t]}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <div className="vw-empty">
          <ClipboardCheck size={34} />
          <b>{status === 'open' ? 'Nothing open here' : 'Nothing to show'}</b>
          <span className="small muted">Add an Assumption, Open question, Decision, Warning or To-verify callout to any page (type <kbd>/</kbd> then the name) and it appears here.</span>
        </div>
      ) : (
        <div className="reg-groups">
          {groups.map((g) => (
            <section key={g.nb?.id ?? 'x'} className="reg-group">
              {!notebookId && <h2 className="vw-group-h"><span>{g.nb?.icon}</span> {g.nb?.title ?? 'Notebook'}</h2>}
              {[...g.pages.values()].map((items) => <PageItems key={items[0].page.id} items={items} />)}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function PageItems({ items }: { items: RegisterItem[] }) {
  const page = items[0].page;
  const Icon = kindIcon(page.kind);
  return (
    <div className="reg-page card">
      <button className="reg-page-h" onClick={() => openPage(page.id)}>
        <Icon size={14} /> <span className="ellipsis">{page.title || 'Untitled'}</span> <ArrowUpRight size={13} className="muted" />
        <span className="spacer" />
        <span className="xs muted tnum">{isoDate(page.updatedAt)}</span>
      </button>
      {items.map((it) => <RegRow key={it.block.id} it={it} />)}
    </div>
  );
}

function RegRow({ it }: { it: RegisterItem }) {
  const c = CALLOUTS[it.type];
  const Icon = c.icon;
  const editable = canEditBlock(it.page, it.block);
  const toggle = () => {
    if (!editable) { toast(it.page.locked ? `Rev ${it.page.rev} is issued and locked — start a new revision to change its register items.` : 'This record is sealed.', { tone: 'warn' }); return; }
    updateBlock(it.page.id, it.block.id, { resolved: !it.resolved });
  };
  return (
    <div className={'reg-row tone-' + c.tone + (it.resolved ? ' resolved' : '')}>
      <span className="reg-type"><Icon size={15} /> <span className="reg-type-l">{c.label}</span></span>
      <button className="reg-text" onClick={() => openPage(it.page.id, it.block.id)} title="Open at this block">
        <Inline text={it.block.data.text} pageId={it.page.id} />
      </button>
      <button className={'reg-status' + (it.resolved ? ' closed' : '')} onClick={toggle} aria-pressed={it.resolved} title={it.resolved ? 'Closed — click to reopen' : 'Open — click to close'}>
        {!editable ? <Lock size={13} /> : it.resolved ? <CheckCircle2 size={14} /> : <Circle size={14} />}
        <span>{it.resolved ? 'Closed' : 'Open'}</span>
      </button>
    </div>
  );
}
