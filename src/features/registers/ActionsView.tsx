import { useMemo, useState } from 'react';
import { CalendarPlus, ListTodo, Check, User, CalendarClock, AlertTriangle, ArrowUpRight, Lock, PartyPopper, ChevronDown } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, navigate, openPage, updateBlock, canEditBlock, settings, toast, useSettings } from '../../store';
import { Inline } from '../../editor/inline';
import { kindIcon } from '../../kinds';
import { addDays, isoDate, relTime, parseIso } from '../../util/dates';
import type { Block, ChecklistData, ChecklistItem, ID, Page } from '../../types';
import { download } from '../../util/misc';
import { actionsToIcs } from './ics';
import { NotebookSelect, useLocalPref } from './shared';
import './registers.css';

export interface ActionItem {
  page: Page;
  block: Block<ChecklistData>;
  item: ChecklistItem;
}

/** Checklist items across the vault (or a notebook). By default only items with an owner or a due date. */
export function actionItems(pages: Record<ID, Page>, vaultId: ID, opts: { notebookId?: ID; all?: boolean } = {}): ActionItem[] {
  const out: ActionItem[] = [];
  for (const p of Object.values(pages)) {
    if (p.vaultId !== vaultId || p.trashed || (opts.notebookId && p.notebookId !== opts.notebookId)) continue;
    for (const b of p.blocks) {
      if (b.type !== 'checklist') continue;
      for (const it of (b.data as ChecklistData).items ?? []) {
        if (!(it.text ?? '').trim()) continue;
        if (!opts.all && !it.owner && !it.due) continue;
        out.push({ page: p, block: b as Block<ChecklistData>, item: it });
      }
    }
  }
  return out;
}

/** Tick or untick an action wherever it lives; records who and when. */
export function tickAction(a: ActionItem, done: boolean) {
  const author = settings().author;
  updateBlock<ChecklistData>(a.page.id, a.block.id, (d) => ({
    items: d.items.map((x) => (x.id === a.item.id ? { ...x, done, doneBy: done ? author : undefined, doneAt: done ? Date.now() : undefined } : x))
  }));
}

type GroupKey = 'overdue' | 'week' | 'later' | 'nodate' | 'done';
const GROUPS: { key: GroupKey; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'week', label: 'This week' },
  { key: 'later', label: 'Later' },
  { key: 'nodate', label: 'No date' },
  { key: 'done', label: 'Done' }
];

export function ActionsView({ notebookId }: { notebookId?: string }) {
  const { pages, vaultId } = useStore(useShallow((s) => ({ pages: s.pages, vaultId: s.vaultId })));
  const nb = useStore((s) => (notebookId ? s.notebooks[notebookId] : undefined));
  const me = useSettings().author;
  const [all, setAll] = useLocalPref('uninote.actions.all', false);
  const [owner, setOwner] = useLocalPref<string>('uninote.actions.owner', '');
  const [showDone, setShowDone] = useState(false);
  const items = useMemo(() => actionItems(pages, vaultId, { notebookId, all }), [pages, vaultId, notebookId, all]);
  const owners = useMemo(() => [...new Set(items.map((a) => (a.item.owner ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [items]);
  const today = isoDate();
  const weekEnd = addDays(today, 7);

  const filtered = items.filter((a) => !owner || (owner === '__none__' ? !a.item.owner?.trim() : (a.item.owner ?? '').trim() === owner));
  const grouped = useMemo(() => {
    const g: Record<GroupKey, ActionItem[]> = { overdue: [], week: [], later: [], nodate: [], done: [] };
    for (const a of filtered) {
      const d = a.item.due;
      if (a.item.done) g.done.push(a);
      else if (!d) g.nodate.push(a);
      else if (d < today) g.overdue.push(a);
      else if (d < weekEnd) g.week.push(a);
      else g.later.push(a);
    }
    const byDue = (x: ActionItem, y: ActionItem) => (x.item.due ?? '').localeCompare(y.item.due ?? '') || y.page.updatedAt - x.page.updatedAt;
    g.overdue.sort(byDue); g.week.sort(byDue); g.later.sort(byDue);
    g.nodate.sort((x, y) => y.page.updatedAt - x.page.updatedAt);
    g.done.sort((x, y) => (y.item.doneAt ?? 0) - (x.item.doneAt ?? 0));
    return g;
  }, [filtered, today, weekEnd]);
  const dated = filtered.filter((a) => !a.item.done && a.item.due);
  const toCalendar = () => {
    download(`UniNote-actions-${today}.ics`, new Blob([actionsToIcs(dated)], { type: 'text/calendar' }));
    toast(`${dated.length} due date${dated.length === 1 ? '' : 's'} saved as a calendar file. Open it to add them to your calendar.`);
  };
  const openN = filtered.length - grouped.done.length;

  return (
    <div className="view act-view">
      <div className="view-head">
        <span className="vw-ico green"><ListTodo size={22} /></span>
        <div className="grow">
          <h1>Actions{nb && <span className="vw-h1-sub"> · {nb.icon} {nb.title}</span>}</h1>
          <p className="small muted vw-lede">Checklist items with an owner or a due date, from every page, sorted by due date. Ticking one here ticks it on its page too, with the date and who did it. <b className="tnum">{openN}</b> open{grouped.overdue.length ? <>, <b className="act-red tnum">{grouped.overdue.length} overdue</b></> : null}.</p>
        </div>
      </div>

      <div className="vw-toolbar">
        <NotebookSelect value={notebookId} onChange={(id) => navigate({ name: 'actions', notebookId: id }, { replace: true })} />
        <select className="select vw-select" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">Every owner</option>
          {me && <option value={me}>Mine ({me})</option>}
          {owners.filter((o) => o !== me).map((o) => <option key={o} value={o}>{o}</option>)}
          <option value="__none__">No owner</option>
        </select>
        <label className="vw-check">
          <button className="switch" role="switch" aria-checked={all} onClick={() => setAll(!all)} aria-label="Include every checklist item" />
          <span className="small">Every checklist item</span>
        </label>
        <button className="btn sm outline" style={{ marginLeft: 'auto' }} disabled={!dated.length} onClick={toCalendar} title="A file with every open due date shown here, for Google, Outlook or Apple Calendar"><CalendarPlus size={14} /> Add to calendar</button>
      </div>

      {filtered.length === 0 ? (
        <div className="vw-empty">
          <PartyPopper size={34} />
          <b>No actions{owner ? ' for this owner' : ''}</b>
          <span className="small muted">Give a checklist item an owner or a due date (the <User size={12} style={{ verticalAlign: -1 }} /> button beside it) and it shows up here.</span>
        </div>
      ) : (
        <div className="act-groups">
          {GROUPS.map(({ key, label }) => {
            const list = grouped[key];
            if (!list.length) return null;
            const collapsed = key === 'done' && !showDone;
            return (
              <section key={key} className={'act-group g-' + key}>
                <h2 className="vw-group-h">
                  {key === 'overdue' && <AlertTriangle size={14} />}
                  {key === 'done' && <Check size={14} />}
                  {label} <span className="badge muted tnum">{list.length}</span>
                  {key === 'done' && (
                    <button className="btn sm" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} <ChevronDown size={13} className={'chev' + (showDone ? ' open' : '')} style={{ transform: showDone ? 'rotate(180deg)' : undefined }} /></button>
                  )}
                </h2>
                {!collapsed && (
                  <div className="act-list card">
                    {list.map((a) => <ActRow key={a.block.id + a.item.id} a={a} today={today} />)}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ActRow({ a, today }: { a: ActionItem; today: string }) {
  const { item, page } = a;
  const Icon = kindIcon(page.kind);
  const editable = canEditBlock(page, a.block);
  const overdue = !item.done && !!item.due && item.due < today;
  const dueLabel = item.due ? dueText(item.due, today) : '';
  return (
    <div className={'act-row' + (item.done ? ' done' : '') + (overdue ? ' overdue' : '')}>
      <button
        className={'act-check' + (item.done ? ' on' : '')}
        role="checkbox"
        aria-checked={item.done}
        aria-label={item.done ? 'Mark as not done' : 'Mark as done'}
        onClick={() => {
          if (!editable) { toast(page.locked ? `Rev ${page.rev} is issued and locked — start a new revision first.` : 'This record is sealed.', { tone: 'warn' }); return; }
          tickAction(a, !item.done);
        }}
      >
        {editable ? <Check size={13} strokeWidth={3} /> : <Lock size={11} />}
      </button>
      <div className="act-main">
        <div className="act-text"><Inline text={item.text} pageId={page.id} /></div>
        <div className="act-meta">
          {item.owner && <span className="chip"><User size={11} /> {item.owner}</span>}
          {item.due && (
            <span className={'chip tnum' + (overdue ? ' red' : '')} title={item.due}>
              {overdue ? <AlertTriangle size={11} /> : <CalendarClock size={11} />} {overdue ? 'Overdue · ' : ''}{dueLabel}
            </span>
          )}
          {item.done && item.doneAt && <span className="chip green"><Check size={11} /> {item.doneBy ?? 'Done'} · {relTime(item.doneAt)}</span>}
          <button className="act-page" onClick={() => openPage(page.id, a.block.id)} title="Open the page at this checklist">
            <Icon size={12} /> <span className="ellipsis">{page.title || 'Untitled'}</span> <ArrowUpRight size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}

function dueText(due: string, today: string) {
  if (due === today) return 'today';
  if (due === addDays(today, 1)) return 'tomorrow';
  if (due === addDays(today, -1)) return 'yesterday';
  const d = parseIso(due);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  return `${wd} ${due}`;
}
