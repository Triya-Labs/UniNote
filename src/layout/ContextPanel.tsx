import { useMemo, useState } from 'react';
import { ListTree, Hash, BookMarked, Link2, History, MessageSquare, X, Check, CornerDownRight, Send } from 'lucide-react';
import type { ContextTab } from '../store';
import { useStore, setUI, currentPageId, openPage, addComment, updateComment, findPageByTitle } from '../store';
import { formerTitles, titleKey } from '../util/titles';
import type { Block, ID, Page } from '../types';
import { inlineToText, extractLinks } from '../editor/inline';
import { QuantitiesTab } from '../calc/QuantitiesTab';
import { SourcesTab } from '../features/sources/SourcesTab';
import { HistoryTab } from '../features/history/HistoryTab';
import { relTime } from '../util/dates';
import { uid } from '../util/id';
import { blockToText } from '../editor/markdown';

const TABS: { id: ContextTab; label: string; icon: any }[] = [
  { id: 'outline', label: 'Outline', icon: ListTree },
  { id: 'quantities', label: 'Quantities', icon: Hash },
  { id: 'sources', label: 'Sources', icon: BookMarked },
  { id: 'links', label: 'Linked', icon: Link2 },
  { id: 'history', label: 'History', icon: History },
  { id: 'comments', label: 'Comments', icon: MessageSquare }
];

export function ContextPanel() {
  const open = useStore((s) => s.ui.contextOpen);
  const tab = useStore((s) => s.ui.contextTab);
  const pageId = useStore((s) => currentPageId(s));
  const page = useStore((s) => (pageId ? s.pages[pageId] : undefined));
  const comments = page?.comments.filter((c) => !c.resolved).length ?? 0;

  return (
    <aside className={'context' + (open ? ' open' : '')} aria-label="Context panel">
      <div className="ctx-grip show-phone" onClick={() => setUI({ contextOpen: false })} />
      <div className="tabs" role="tablist">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setUI({ contextTab: t.id })} title={t.label}>
              <Icon size={14} />
              <span className="tab-label">{t.label}</span>
              {t.id === 'comments' && comments > 0 && <span className="badge">{comments}</span>}
            </button>
          );
        })}
        <span className="spacer" />
        <button className="btn icon sm" onClick={() => setUI({ contextOpen: false })} aria-label="Close panel"><X size={14} /></button>
      </div>
      <div className="ctx-body">
        {!page ? (
          <div className="empty">Open a page to see its outline, quantities, sources, links, history and comments.</div>
        ) : tab === 'outline' ? <Outline page={page} />
          : tab === 'quantities' ? <QuantitiesTab page={page} />
          : tab === 'sources' ? <SourcesTab page={page} />
          : tab === 'links' ? <Links page={page} />
          : tab === 'history' ? <HistoryTab page={page} />
          : <Comments page={page} />}
      </div>
    </aside>
  );
}

function Outline({ page }: { page: Page }) {
  const items = page.blocks.flatMap((b) => {
    if (b.type === 'section') return [{ id: b.id, level: 1, text: b.data.title || 'Section', kind: 'section' }];
    if (b.type === 'text' && /^h[1-6]$/.test(b.data.variant)) return [{ id: b.id, level: Number(b.data.variant[1]) + 1, text: inlineToText(b.data.text) || 'Heading', kind: 'h' }];
    if (b.type === 'equation' && b.data.numbered) return [{ id: b.id, level: 3, text: 'Eq. ' + (page.blocks.filter((x) => x.type === 'equation' && x.data.numbered).indexOf(b) + 1), kind: 'eq' }];
    return [];
  });
  if (!items.length) return <div className="empty"><ListTree size={22} />Headings and sections appear here.</div>;
  return (
    <div className="ctx-outline">
      {items.map((it) => (
        <button key={it.id} className={'ol-item ol-' + it.kind} style={{ paddingLeft: 10 + (it.level - 1) * 12 }} onClick={() => openPage(page.id, it.id)}>
          {it.text}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ backlinks index
// What a block points at, memoised per block object (like the search engine's pageMemo): [[titles]], ((block ids)),
// mirrors and @Page.name borrows in calcs. A keystroke replaces one block object, so only that block is re-scanned.
interface LinkFacts { id: ID; block: Block; links: string[]; linksL: string[]; refs: string[]; mirror?: ID; calc?: string }
interface PageLinks { blocks: LinkFacts[] }
const blockLinkMemo = new WeakMap<Block, LinkFacts>();
const pageLinkMemo = new WeakMap<Page, PageLinks>();

function linkFacts(b: Block): LinkFacts {
  let f = blockLinkMemo.get(b);
  if (f) return f;
  const raw = JSON.stringify(b.data);
  const links = extractLinks(raw.replace(/\\n/g, ' '));
  f = {
    id: b.id, block: b, links, linksL: links.map(titleKey),
    refs: [...raw.matchAll(/\(\(([a-z0-9]+)\)\)/g)].map((m) => m[1]),
    mirror: b.type === 'mirror' ? b.data.pageId : undefined,
    calc: b.type === 'calc' ? raw.toLowerCase() : undefined
  };
  blockLinkMemo.set(b, f);
  return f;
}

/** Blocks of a page that link anywhere at all, memoised per page object. */
function pageLinks(p: Page): PageLinks {
  let pl = pageLinkMemo.get(p);
  if (pl) return pl;
  const blocks: LinkFacts[] = [];
  for (const b of p.blocks) {
    const f = linkFacts(b);
    if (f.links.length || f.refs.length || f.mirror || (f.calc && f.calc.includes('@'))) blocks.push(f);
  }
  pl = { blocks };
  pageLinkMemo.set(p, pl);
  return pl;
}

function Links({ page }: { page: Page }) {
  const pages = useStore((s) => s.pages);
  const vaultId = useStore((s) => s.vaultId);
  const { incoming, outgoing } = useMemo(() => {
    const titles = [page.title, ...formerTitles(page)].map(titleKey).filter(Boolean);
    const calcTitles = [page.title, ...formerTitles(page)].map((t) => t.trim().toLowerCase()).filter(Boolean);
    const blockIds = new Set(page.blocks.map((b) => b.id));
    const incoming: { page: Page; blockId: string; text: string }[] = [];
    for (const p of Object.values(pages)) {
      if (p.trashed || p.vaultId !== vaultId) continue;
      if (p.id === page.id) continue;
      for (const f of pageLinks(p).blocks) {
        const hitsTitle = titles.some((t) => f.linksL.includes(t));
        const hitsBlock = f.refs.some((id) => blockIds.has(id));
        const hitsMirror = f.mirror === page.id;
        const hitsCalc = !!f.calc && calcTitles.some((t) => f.calc!.includes('@' + t + '.'));
        if (hitsTitle || hitsBlock || hitsMirror || hitsCalc) incoming.push({ page: p, blockId: f.id, text: blockToText(f.block).slice(0, 140) });
      }
    }
    const outgoing = [...new Set(page.blocks.flatMap((b) => linkFacts(b).links))];
    return { incoming, outgoing };
  }, [page, pages, vaultId]);
  return (
    <div className="links-tab">
      <div className="ctx-section-head">Linked from <span className="badge muted">{incoming.length}</span></div>
      {!incoming.length && <div className="empty small">Nothing links here yet. Type [[{page.title || 'this page'}]] anywhere.</div>}
      {incoming.map((l) => (
        <button key={l.blockId} className="link-card" onClick={() => openPage(l.page.id, l.blockId)}>
          <div className="lc-title">{l.page.title || 'Untitled'}</div>
          <div className="lc-text small muted">{l.text}</div>
        </button>
      ))}
      <div className="ctx-section-head" style={{ marginTop: 18 }}>Links to <span className="badge muted">{outgoing.length}</span></div>
      {outgoing.map((t) => {
        const p = findPageByTitle(t);
        return (
          <button key={t} className="link-card" disabled={!p} onClick={() => p && openPage(p.id)}>
            <div className="lc-title">{t}</div>
            {!p && <div className="xs muted">not created yet</div>}
          </button>
        );
      })}
    </div>
  );
}

function Comments({ page }: { page: Page }) {
  const [text, setText] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const [reply, setReply] = useState<{ id: string; text: string } | null>(null);
  const author = useStore((s) => s.vaults.find((v) => v.id === s.vaultId)?.settings.author ?? 'Me');
  const list = page.comments.filter((c) => showResolved || !c.resolved).sort((a, b) => a.at - b.at);
  return (
    <div className="comments">
      <form className="comment-new" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { addComment(page.id, text.trim()); setText(''); } }}>
        <textarea className="textarea" rows={2} placeholder="Comment on this page… (use the block menu to comment on a block)" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
        <button className="btn primary sm" disabled={!text.trim()}><Send size={12} /> Comment</button>
      </form>
      <label className="row xs muted" style={{ margin: '10px 0' }}>
        <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved
      </label>
      {!list.length && <div className="empty"><MessageSquare size={22} />No comments. Review is turn-based: the checker comments, the author resolves.</div>}
      {list.map((c) => {
        const b = c.blockId ? page.blocks.find((x) => x.id === c.blockId) : null;
        return (
          <div key={c.id} className={'comment' + (c.resolved ? ' resolved' : '')}>
            <div className="row">
              <span className="avatar">{c.author.slice(0, 1).toUpperCase()}</span>
              <b className="small">{c.author}</b>
              <span className="xs muted">{relTime(c.at)}</span>
              <span className="spacer" />
              <button className="btn icon sm" title={c.resolved ? 'Reopen' : 'Resolve'} onClick={() => updateComment(page.id, c.id, { resolved: !c.resolved })}><Check size={13} /></button>
            </div>
            {b && <button className="comment-anchor xs" onClick={() => openPage(page.id, b.id)}><CornerDownRight size={11} /> {blockToText(b).slice(0, 60) || b.type}</button>}
            <div className="comment-text small">{c.text}</div>
            {c.replies?.map((r) => (
              <div key={r.id} className="comment-reply small"><b>{r.author}</b> {r.text} <span className="xs muted">{relTime(r.at)}</span></div>
            ))}
            {reply?.id === c.id ? (
              <form className="row" onSubmit={(e) => {
                e.preventDefault();
                if (!reply.text.trim()) return;
                updateComment(page.id, c.id, { replies: [...(c.replies ?? []), { id: uid(), text: reply.text.trim(), author, at: Date.now() }] });
                setReply(null);
              }}>
                <input autoFocus className="input" style={{ height: 28 }} value={reply.text} onChange={(e) => setReply({ id: c.id, text: e.target.value })} placeholder="Reply…" />
              </form>
            ) : (
              <button className="btn sm" onClick={() => setReply({ id: c.id, text: '' })}>Reply</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
