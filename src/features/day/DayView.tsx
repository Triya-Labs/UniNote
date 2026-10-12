import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, BookOpenText, FilePlus2, Pencil, Stamp, CheckCircle2, CalendarX2, ShieldCheck } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, navigate, openPage, openJournal, statusLabel, sealPage } from '../../store';
import { confirmDialog } from '../../ui/Dialogs';
import { relTime } from '../../util/dates';
import { db } from '../../db';
import { kindIcon, kindName } from '../../kinds';
import { addDays, hhmm, isoDate, longDate, parseIso, pad } from '../../util/dates';
import type { ID, Page } from '../../types';
import './day.css';

interface Ev { at: number; what: 'created' | 'edited' | 'status' | 'journal'; label?: string }
interface Entry { page: Page; events: Ev[]; first: number }

const dayBounds = (date: string) => { const s = parseIso(date).getTime(); return [s, s + 864e5 - 1] as const; };

export function DayView({ date }: { date: string }) {
  const { pages, notebooks, vaultId } = useStore(useShallow((s) => ({ pages: s.pages, notebooks: s.notebooks, vaultId: s.vaultId })));
  const [snaps, setSnaps] = useState<{ pageId: ID; at: number }[]>([]);
  const [month, setMonth] = useState(date.slice(0, 7));
  useEffect(() => setMonth(date.slice(0, 7)), [date]);

  // Edits recorded in history snapshots on that day (true edit times, not just the last one).
  useEffect(() => {
    let alive = true;
    const [a, b] = dayBounds(date);
    db.snapshots.where('at').between(a, b, true, true).toArray()
      .then((rows) => { if (alive) setSnaps(rows.map((r) => ({ pageId: r.pageId, at: r.at }))); })
      .catch(() => alive && setSnaps([]));
    return () => { alive = false; };
  }, [date, pages]);

  const entries = useMemo(() => {
    const [a, b] = dayBounds(date);
    const inDay = (t: number) => t >= a && t <= b;
    const m = new Map<ID, Entry>();
    const add = (p: Page, ev: Ev) => {
      let e = m.get(p.id);
      if (!e) { e = { page: p, events: [], first: ev.at }; m.set(p.id, e); }
      e.events.push(ev);
      e.first = Math.min(e.first, ev.at);
    };
    for (const p of Object.values(pages)) {
      if (p.vaultId !== vaultId || p.trashed) continue;
      if (p.journalDate === date) add(p, { at: p.createdAt, what: 'journal' });
      if (inDay(p.createdAt)) add(p, { at: p.createdAt, what: 'created' });
      if (inDay(p.updatedAt) && p.updatedAt - p.createdAt > 60_000) add(p, { at: p.updatedAt, what: 'edited' });
      for (const s of p.statusLog ?? []) if (inDay(s.at)) add(p, { at: s.at, what: 'status', label: s.note?.startsWith('Started Rev') ? s.note : `${statusLabel(s.state)}${s.state === 'issued' ? ` Rev ${s.rev}` : ''} · ${s.by}` });
    }
    for (const s of snaps) {
      const p = pages[s.pageId];
      if (!p || p.trashed || p.vaultId !== vaultId) continue;
      if (Math.abs(s.at - p.createdAt) < 60_000) continue;
      add(p, { at: s.at, what: 'edited' });
    }
    const list = [...m.values()];
    for (const e of list) e.events.sort((x, y) => x.at - y.at);
    list.sort((x, y) => (x.page.kind === 'journal' ? -1 : 0) - (y.page.kind === 'journal' ? -1 : 0) || x.first - y.first);
    return list;
  }, [pages, vaultId, date, snaps]);

  const today = isoDate();
  const isFuture = date > today;
  const journal = entries.find((e) => e.page.kind === 'journal')?.page;

  return (
    <div className="view day-view">
      <div className="view-head day-head">
        <span className="vw-ico"><CalendarDays size={22} /></span>
        <div className="grow">
          <div className="label">{date === today ? 'Today' : date === addDays(today, -1) ? 'Yesterday' : date}</div>
          <h1 className="serif">{longDate(date)}</h1>
        </div>
        <div className="day-nav">
          <button className="btn icon outline" onClick={() => navigate({ name: 'day', date: addDays(date, -1) }, { replace: true })} aria-label="Previous day" title="Previous day"><ChevronLeft size={17} /></button>
          {date !== today && <button className="btn outline" onClick={() => navigate({ name: 'day', date: today }, { replace: true })}>Today</button>}
          <button className="btn icon outline" onClick={() => navigate({ name: 'day', date: addDays(date, 1) }, { replace: true })} aria-label="Next day" title="Next day"><ChevronRight size={17} /></button>
        </div>
      </div>

      <div className="day-grid">
        <div className="day-main">
          <button className="day-journal card" onClick={() => openJournal(date)}>
            <span className="day-journal-ico"><BookOpenText size={18} /></span>
            <span className="grow">
              <b>Open the journal for this day</b>
              <span className="xs muted">{entries.some((e) => e.page.kind === 'journal') ? 'Continue writing where you left off' : 'Creates the page if it does not exist yet'}</span>
            </span>
            <ChevronRight size={16} className="muted" />
          </button>
          {journal && (journal.sealed ? (
            <div className="day-seal small muted"><ShieldCheck size={14} /> Sealed by {journal.sealed.by} {relTime(journal.sealed.at)} — only dated addenda can be added.</div>
          ) : (
            <button className="btn outline day-seal-btn" onClick={async () => {
              if (await confirmDialog({ title: `Seal ${longDate(date)}?`, message: 'Like ruling a line under a lab notebook entry: the day\'s journal page then accepts only dated addenda at the bottom, never edits.', confirm: 'Seal this day' })) sealPage(journal.id);
            }}><ShieldCheck size={15} /> Seal this day</button>
          ))}

          <h2 className="vw-group-h">Pages created or edited <span className="badge muted tnum">{entries.length}</span></h2>
          {entries.length === 0 ? (
            <div className="vw-empty day-empty">
              <CalendarX2 size={32} />
              <b>{isFuture ? 'This day has not happened yet' : 'Nothing was written on this day'}</b>
              <span className="small muted">Days with entries have a dot in the calendar.</span>
            </div>
          ) : (
            <ol className="day-list">
              {entries.map((e) => <DayRow key={e.page.id} e={e} nb={notebooks[e.page.notebookId]} />)}
            </ol>
          )}
        </div>
        <aside className="day-side">
          <MonthCal month={month} setMonth={setMonth} selected={date} />
        </aside>
      </div>
    </div>
  );
}

function DayRow({ e, nb }: { e: Entry; nb?: { icon: string; title: string } }) {
  const Icon = kindIcon(e.page.kind);
  const created = e.events.find((x) => x.what === 'created');
  const edits = e.events.filter((x) => x.what === 'edited');
  const status = e.events.filter((x) => x.what === 'status');
  const isJournal = e.page.kind === 'journal';
  const preview = useMemo(() => {
    for (const b of e.page.blocks) {
      const t = b.type === 'text' ? b.data.text : b.type === 'callout' ? b.data.text : '';
      if (t?.trim()) return t.replace(/[*_`$#[\]()]/g, '').slice(0, 140);
    }
    return '';
  }, [e.page.blocks]);
  return (
    <li className={'day-row' + (isJournal ? ' journal' : '')}>
      <span className="day-time tnum">{hhmm(e.first)}</span>
      <span className="day-dot" aria-hidden />
      <button className="day-card card" onClick={() => openPage(e.page.id)}>
        <span className="day-card-top">
          <Icon size={15} className="day-kind" />
          <span className="day-title ellipsis">{e.page.title || 'Untitled'}</span>
          <span className="spacer" />
          <span className="chip">{nb?.icon} {nb?.title}</span>
        </span>
        {preview && <span className="day-preview small muted">{preview}</span>}
        <span className="day-evs">
          <span className="xs muted">{kindName(e.page.kind)}</span>
          {created && <span className="chip green"><FilePlus2 size={11} /> Created {hhmm(created.at)}</span>}
          {edits.length > 0 && (
            <span className="chip"><Pencil size={11} /> Edited{edits.length > 1 ? ` ${edits.length}×` : ''} {edits.length > 1 ? `${hhmm(edits[0].at)}–${hhmm(edits[edits.length - 1].at)}` : hhmm(edits[0].at)}</span>
          )}
          {status.map((s, i) => (
            <span key={i} className={'chip ' + (s.label?.startsWith('Issued') ? 'accent' : 'violet')}>{s.label?.startsWith('Issued') ? <Stamp size={11} /> : <CheckCircle2 size={11} />} {s.label} {hhmm(s.at)}</span>
          ))}
        </span>
      </button>
    </li>
  );
}

// ------------------------------------------------------------------ month calendar

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function MonthCal({ month, setMonth, selected, onPick }: { month: string; setMonth: (m: string) => void; selected?: string; onPick?: (d: string) => void }) {
  const { pages, vaultId } = useStore(useShallow((s) => ({ pages: s.pages, vaultId: s.vaultId })));
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday first
  const [snapDays, setSnapDays] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    const a = first.getTime(), b = new Date(y, m, 1).getTime() - 1;
    db.snapshots.where('at').between(a, b, true, true).keys()
      .then((ks) => { if (alive) setSnapDays(new Set((ks as number[]).map((t) => isoDate(t)))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [month]); // eslint-disable-line react-hooks/exhaustive-deps

  const activity = useMemo(() => {
    const c = new Map<string, number>();
    const bump = (d: string) => { if (d.startsWith(month)) c.set(d, (c.get(d) ?? 0) + 1); };
    for (const p of Object.values(pages)) {
      if (p.vaultId !== vaultId || p.trashed) continue;
      if (p.journalDate) bump(p.journalDate);
      bump(isoDate(p.createdAt));
      if (isoDate(p.updatedAt) !== isoDate(p.createdAt)) bump(isoDate(p.updatedAt));
      for (const s of p.statusLog ?? []) bump(isoDate(s.at));
    }
    for (const d of snapDays) if (!c.has(d)) c.set(d, 1);
    return c;
  }, [pages, vaultId, month, snapDays]);

  const today = isoDate();
  const shift = (n: number) => { const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); };
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`)];
  while (cells.length % 7) cells.push(null);
  const pick = onPick ?? ((d: string) => navigate({ name: 'day', date: d }, { replace: true }));

  return (
    <div className="mcal card" aria-label="Calendar">
      <div className="mcal-head">
        <button className="btn icon sm" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={15} /></button>
        <b className="grow">{MONTHS[m - 1]} <span className="muted tnum">{y}</span></b>
        <button className="btn icon sm" onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={15} /></button>
      </div>
      <div className="mcal-grid">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d} className="mcal-wd">{d}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const n = activity.get(d) ?? 0;
          return (
            <button
              key={d}
              className={'mcal-day tnum' + (d === today ? ' today' : '') + (d === selected ? ' sel' : '') + (n ? ' has' : '')}
              onClick={() => pick(d)}
              title={n ? `${d} — ${n} ${n === 1 ? 'entry' : 'entries'}` : d}
              aria-label={`${longDate(d)}${n ? `, ${n} entries` : ''}`}
            >
              {Number(d.slice(8))}
              {n > 0 && <i style={{ opacity: Math.min(1, 0.45 + n * 0.15) }} />}
            </button>
          );
        })}
      </div>
      <div className="mcal-foot xs muted"><i className="mcal-legend" /> days with entries</div>
    </div>
  );
}
