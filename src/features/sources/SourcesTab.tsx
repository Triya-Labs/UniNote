import { useMemo } from 'react';
import { BookMarked, Plus, TriangleAlert, CircleDashed, CircleHelp, Library, BookOpenText, Check } from 'lucide-react';
import type { Page } from '../../types';
import { useStore, openPage, insertBlocks, canEditPage, toast } from '../../store';
import { makeBlock } from '../../blocks/defaults';
import { pageSources, unsourcedOnPage, type Citation } from './citations';
import { shortLabel, sourceIcon, sourceTone, typeLabel } from './model';
import { pickSource } from './SourcePicker';
import { pageQuantities } from '../../calc/api';
import { citeMarkup, openInLibrary, openSourcePdf } from './actions';
import './sources.css';

const WHERE: Record<Citation['where'], string> = {
  inline: 'Text', block: 'Block', quote: 'Excerpt', calc: 'Input', file: 'File', header: 'Header', cell: 'Table cell'
};

/** Context-panel tab: every source cited on this page, grouped, plus what is still unsourced. */
export function SourcesTab({ page }: { page: Page }) {
  const sources = useStore((s) => s.sources);
  const groups = useMemo(() => pageSources(page), [page]);
  const unsourced = useMemo(() => unsourcedOnPage(page), [page]);
  const superseded = groups.filter((g) => sources[g.sourceId]?.superseded).length;
  const inputs = unsourced.filter((u) => u.kind === 'input');
  const hasInputs = useMemo(() => pageQuantities(page).some((q) => q.isInput), [page]);
  const claims = unsourced.filter((u) => u.kind !== 'input');

  const addToPage = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = await pickSource(e.currentTarget);
    if (!r) return;
    const src = useStore.getState().sources[r.sourceId];
    if (!src) return;
    const p = useStore.getState().pages[page.id];
    // Land under a "References" section if the page has one, else at the end.
    const refIdx = p.blocks.findIndex((b) => b.type === 'section' && /^(references?|sources?|bibliography)$/i.test((b.data.title ?? '').trim()));
    let after = p.blocks.at(-1)?.id ?? null;
    if (refIdx >= 0 && !p.sealed) {
      let j = refIdx;
      while (j + 1 < p.blocks.length && p.blocks[j + 1].type !== 'section') j++;
      after = p.blocks[j].id;
    }
    insertBlocks(page.id, after, [makeBlock('text', { text: citeMarkup(src, r.locator), variant: 'bullet' })]);
    toast(`Cited ${shortLabel(src)} on this page`);
  };

  return (
    <div className="st">
      <div className="st-summary">
        <span className="chip tnum"><BookMarked size={12} /> {groups.length} source{groups.length === 1 ? '' : 's'}</span>
        {superseded > 0 && <span className="chip amber tnum"><TriangleAlert size={12} /> {superseded} superseded</span>}
        {inputs.length > 0
          ? <span className="chip hollow tnum"><CircleDashed size={12} /> {inputs.length} input{inputs.length === 1 ? '' : 's'} unsourced</span>
          : hasInputs && <span className="chip green"><Check size={12} /> All inputs sourced</span>}
        <span className="spacer" />
      </div>

      {!groups.length && (
        <div className="empty">
          <BookMarked size={22} />
          Nothing on this page cites a source yet. Type <span className="kbd">@</span> in any text, or use a block's menu → Add a source.
        </div>
      )}

      {groups.map(({ sourceId, refs }) => <SourceGroup key={sourceId} page={page} sourceId={sourceId} refs={refs} />)}

      {(inputs.length > 0 || claims.length > 0) && (
        <div>
          <div className="st-section-title"><CircleDashed size={13} /> Unsourced</div>
          <div className="st-unsourced">
            {inputs.map((u, i) => (
              <button key={'i' + i} className="st-un" onClick={() => openPage(page.id, u.blockId)} title="Jump to the input">
                <CircleDashed size={13} className="muted" />
                <span className="mono">{u.label}</span>
                <span className="st-text tnum">{u.detail}</span>
                <span className="xs muted">input</span>
              </button>
            ))}
            {claims.map((u, i) => (
              <button key={'c' + i} className="st-un" onClick={() => openPage(page.id, u.blockId)} title="Jump to the block">
                <CircleHelp size={13} className="muted" />
                <b>{u.label}</b>
                <span className="st-text">{u.detail}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {canEditPage(page) && (
        <button className="btn outline sm st-add" onClick={addToPage}><Plus size={14} /> Add source to page</button>
      )}
    </div>
  );
}

function SourceGroup({ page, sourceId, refs }: { page: Page; sourceId: string; refs: Citation[] }) {
  const src = useStore((s) => s.sources[sourceId]);
  const repl = useStore((s) => (src?.supersededBy ? s.sources[src.supersededBy] : undefined));
  const pageTitle = useStore((s) => (src?.kind === 'page' && src.pageId ? s.pages[src.pageId]?.title : undefined));
  const Icon = src ? sourceIcon(src) : CircleHelp;
  const locators = [...new Set(refs.map((r) => r.locator).filter(Boolean))];
  return (
    <section className={`st-group tone-${src ? sourceTone({ ...src, superseded: false }) : 'red'}` + (src?.superseded ? ' is-superseded' : '')}>
      <div className="st-head">
        <span className="sc-icon"><Icon size={15} strokeWidth={1.75} /></span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="st-title">{src ? (src.kind === 'page' ? pageTitle ?? src.title : src.title) : 'Missing source'}</div>
          <div className="st-sub">
            {src ? <>{typeLabel(src)}{src.identifier ? ` · ${src.identifier}` : src.authors ? ` · ${shortLabel(src)}` : ''}</> : 'Deleted from the Library'}
            {locators.length > 0 && <span className="tnum"> · {locators.join(', ')}</span>}
          </div>
        </div>
        {src?.fileId && (
          <button className="btn icon sm" title="Open PDF" aria-label="Open PDF" onClick={() => openSourcePdf(src, refs.find((r) => r.locator)?.locator)}><BookOpenText size={15} /></button>
        )}
        {src && <button className="btn icon sm" title="Open in Library" aria-label="Open in Library" onClick={() => openInLibrary(src.id)}><Library size={15} /></button>}
      </div>
      {src?.superseded && (
        <button className="sc-warn" onClick={() => openInLibrary(repl?.id ?? src.id)}>
          <TriangleAlert size={14} />
          <span>Superseded{repl ? <> by <b>{shortLabel(repl)}</b></> : ''} — check the values below.</span>
        </button>
      )}
      <div className="st-refs">
        {refs.map((r, i) => (
          <button key={i} className="st-ref" onClick={() => r.blockId && openPage(page.id, r.blockId)} disabled={!r.blockId}>
            <span className="st-where">{WHERE[r.where]}</span>
            <span className="st-text">{r.where === 'calc' ? <span className="mono">{r.snippet}</span> : r.snippet || <i className="muted">(empty block)</i>}</span>
            {r.locator && <span className="st-locator">{r.locator}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}
