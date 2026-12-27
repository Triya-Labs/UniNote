import { useEffect, useMemo, useState } from 'react';
import { GalleryVerticalEnd, Plus, Play, ArrowUpRight, Pencil, Trash2, CheckCircle2 } from 'lucide-react';
import { useStore, putCard, deleteCard, openPage, toast } from '../../store';
import { isoDate, longDate } from '../../util/dates';
import { inlineToText } from '../../editor/inline';
import type { ID, StudyCard } from '../../types';
import { CardText } from './CardText';
import { openCardDialog } from './cards';
import { GRADES, daysLabel, dueCards, schedule, type Grade } from './srs';
import './study.css';

const cardsLabel = (n: number) => `${n} card${n === 1 ? '' : 's'}`;
const GRADE_LABEL: Record<Grade, string> = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' };
const plain = (s: string) => inlineToText(s.replace(/\$\$/g, '$'));

export function StudyView() {
  const all = useStore((s) => s.cards);
  const vaultId = useStore((s) => s.vaultId);
  const cards = useMemo(() => Object.values(all).filter((c) => c.vaultId === vaultId), [all, vaultId]);
  const [running, setRunning] = useState(false);
  const [filter, setFilter] = useState('');
  const today = isoDate();
  const due = dueCards(cards, today);
  const next = cards.filter((c) => c.due > today).sort((a, b) => a.due.localeCompare(b.due))[0];
  const f = filter.trim().toLowerCase();
  const list = cards.filter((c) => !f || plain(c.front + ' ' + c.back).toLowerCase().includes(f)).sort((a, b) => a.due.localeCompare(b.due) || b.createdAt - a.createdAt);

  if (running) return <Session onDone={() => setRunning(false)} />;
  return (
    <div className="view">
      <div className="view-head">
        <span className="vw-ico violet"><GalleryVerticalEnd size={22} /></span>
        <div className="grow">
          <h1>Review</h1>
          <p className="small muted vw-lede">Study cards made from your notes. Each one returns just before you would forget it: sooner when it was hard, later when it was easy.</p>
        </div>
        <button className="btn outline" onClick={() => openCardDialog({ front: '', back: '' })}><Plus size={15} /> New card</button>
        {due.length > 0 && <button className="btn primary" onClick={() => setRunning(true)}><Play size={15} /> Review {cardsLabel(due.length)}</button>}
      </div>
      {!cards.length ? (
        <div className="vw-empty">
          <GalleryVerticalEnd size={34} />
          <b>No study cards yet</b>
          <span className="small muted">On any page, open the menu beside an equation, a callout or a paragraph and choose “Make a study card”. Select a phrase first to turn it into a gap to fill in.</span>
        </div>
      ) : (
        <>
          {!due.length && <div className="stc-done card"><CheckCircle2 size={18} /> <span><b>All done for today.</b>{next && <> The next card is due on {longDate(next.due)}.</>}</span></div>}
          <div className="vw-toolbar">
            <span className="small muted tnum">{cardsLabel(cards.length)}, {due.length} due</span>
            {cards.length > 8 && <input className="input" style={{ maxWidth: 260, marginLeft: 'auto' }} placeholder="Find a card" aria-label="Find a card" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          </div>
          <div className="stc-list card">
            {list.map((c) => <CardRow key={c.id} c={c} today={today} />)}
            {!list.length && <div className="empty">No card matches “{filter}”</div>}
          </div>
        </>
      )}
    </div>
  );
}

function Origin({ c }: { c: StudyCard }) {
  const page = useStore((s) => (c.pageId ? s.pages[c.pageId] : undefined));
  if (!page || page.trashed) return null;
  return <button className="stc-origin xs" onClick={() => openPage(page.id, c.blockId)} title="Open the page this came from"><span className="ellipsis">{page.title || 'Untitled'}</span> <ArrowUpRight size={12} /></button>;
}

function CardRow({ c, today }: { c: StudyCard; today: string }) {
  const remove = () => { deleteCard(c.id); toast('Card deleted', { action: { label: 'Undo', run: () => putCard(c) } }); };
  return (
    <div className="stc-item">
      <div className="stc-main">
        <span className="small ellipsis"><b>{plain(c.front)}</b></span>
        <span className="xs muted ellipsis">{plain(c.back)}</span>
        <Origin c={c} />
      </div>
      <span className={'chip tnum' + (c.due <= today ? ' amber' : '')}>{c.due <= today ? 'Due' : c.due}</span>
      <button className="btn icon sm" aria-label="Edit card" title="Edit" onClick={() => openCardDialog(c)}><Pencil size={14} /></button>
      <button className="btn icon sm" aria-label="Delete card" title="Delete" onClick={remove}><Trash2 size={14} /></button>
    </div>
  );
}

/** One card at a time. The queue is read from the store, so a card answered "Again" comes back at its end. */
function Session({ onDone }: { onDone: () => void }) {
  const all = useStore((s) => s.cards);
  const vaultId = useStore((s) => s.vaultId);
  const today = isoDate();
  const queue = useMemo(() => dueCards(Object.values(all).filter((c) => c.vaultId === vaultId), today), [all, vaultId, today]);
  const [shown, setShown] = useState<ID | null>(null);
  const [done, setDone] = useState(0);
  const card = queue[0] as StudyCard | undefined;
  const open = !!card && shown === card.id;

  const answer = (g: Grade) => {
    if (!card) return;
    putCard({ ...card, ...schedule(card, g, today), reviewedAt: Date.now() });
    setShown(null);
    if (g !== 'again') setDone((n) => n + 1);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.('input,textarea,select,[role="dialog"]')) return;
      if (e.key === 'Escape') onDone();
      else if (!card) return;
      else if (!open && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setShown(card.id); }
      else if (open && /^[1-4]$/.test(e.key)) { e.preventDefault(); answer(GRADES[Number(e.key) - 1]); }
      else if (open && (e.key === ' ' || e.key === 'Enter') && !(e.target as HTMLElement)?.closest?.('button')) { e.preventDefault(); answer('good'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!card) {
    return (
      <div className="view">
        <div className="vw-empty">
          <CheckCircle2 size={34} />
          <b>All done for today</b>
          <span className="small muted">{done ? `You reviewed ${cardsLabel(done)}.` : 'Nothing is due.'}</span>
          <button className="btn primary" onClick={onDone}>Back to cards</button>
        </div>
      </div>
    );
  }
  return (
    <div className="view">
      <div className="stc-session">
        <div className="row small muted"><span className="tnum">{queue.length} left</span><span className="spacer" /><button className="btn sm" onClick={onDone}>Finish for now</button></div>
        <div className="stc-card card">
          <CardText text={card.front} />
          {open && <><hr /><div className="stc-answer"><CardText text={card.back} /></div></>}
          <Origin c={card} />
        </div>
        {open ? (
          <div className="stc-grades">
            {GRADES.map((g, i) => (
              <button key={g} className={'btn outline stc-g ' + g} onClick={() => answer(g)}>
                <span>{GRADE_LABEL[g]} <kbd className="hide-phone">{i + 1}</kbd></span>
                <span className="xs muted">{g === 'again' ? 'soon' : daysLabel(schedule(card, g, today).interval)}</span>
              </button>
            ))}
          </div>
        ) : (
          <button className="btn primary stc-show" onClick={() => setShown(card.id)}>Show the answer <kbd className="hide-phone">Space</kbd></button>
        )}
      </div>
    </div>
  );
}
