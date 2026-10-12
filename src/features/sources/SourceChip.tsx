import { useEffect, useRef, useState } from 'react';
import { TriangleAlert, Library, BookOpenText, FileSymlink, CircleHelp, ArrowRight, Quote } from 'lucide-react';
import type { Source } from '../../types';
import { useStore } from '../../store';
import { Popover } from '../../ui/Popover';
import { fullCitation, locatorPage, shortLabel, sourceIcon, sourceTone, typeLabel, usePageTitle } from './model';
import { openInLibrary, openSourcePage, openSourcePdf } from './actions';
import { useCitingBlocks } from './citations';
import './sources.css';

/** Small chip showing a cited source. Hover (or click / tap) opens a citation card. */
export function SourceChip({ sourceId, label, locator }: { sourceId: string; label?: string; locator?: string }) {
  const src = useStore((s) => s.sources[sourceId]);
  const repl = useStore((s) => (src?.supersededBy ? s.sources[src.supersededBy] : undefined));
  const pageTitle = usePageTitle(src);
  const [open, setOpen] = useState<null | 'hover' | 'pin'>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const timer = useRef<any>(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const Icon = src?.superseded ? TriangleAlert : src ? sourceIcon(src) : CircleHelp;
  const tone = sourceTone(src);
  // A label that just repeats the stored title is replaced by the tidier short label ("Brennen 1994").
  const text = label && src && (label === src.title || label === src.identifier) ? shortLabel(src, pageTitle) : label ?? shortLabel(src, pageTitle);
  const title = !src ? 'This source was deleted from the Library'
    : src.superseded ? `Superseded${repl ? ` by ${shortLabel(repl)}` : ''} — ${src.title}`
    : `${typeLabel(src)}: ${src.title}${locator ? ` (${locator})` : ''}${src.fileId ? ' — click to open the PDF' : ''}`;

  const hoverIn = () => {
    clearTimeout(timer.current);
    if (!open) timer.current = setTimeout(() => setOpen((o) => o ?? 'hover'), 420);
  };
  const hoverOut = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen((o) => (o === 'hover' ? null : o)), 240);
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`chip src-chip tone-${tone}` + (src?.superseded ? ' is-superseded' : '') + (!src ? ' is-missing' : '')}
        title={open ? undefined : title}
        aria-label={`Source: ${title}`}
        aria-expanded={!!open}
        data-source-id={sourceId}
        // Don't take focus on press: inside rich text, focus would switch the paragraph into editing and swallow the click.
        onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseEnter={hoverIn}
        onMouseLeave={hoverOut}
        onFocus={(e) => { e.stopPropagation(); if (e.currentTarget.matches(':focus-visible')) hoverIn(); }}
        onBlur={hoverOut}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen('pin'); } }}
        onClick={(e) => {
          e.stopPropagation(); e.preventDefault(); clearTimeout(timer.current);
          // Flow D: a chip whose source has a PDF reopens it at the cited page; otherwise the card stays open.
          // On touch screens (no hover) the first tap shows the card, which has the same button.
          const noHover = window.matchMedia?.('(hover: none)').matches;
          if (src?.fileId && !e.altKey && !noHover) { setOpen(null); openSourcePdf(src, locator); return; }
          setOpen('pin');
        }}
      >
        <Icon size={11} strokeWidth={2} />
        <span className="ellipsis">{text}</span>
        {locator && <span className="src-loc">{locator}</span>}
        {src?.superseded && <span className="sr-only">(superseded)</span>}
      </button>
      {open && btn.current && (
        <Popover anchor={btn.current} onClose={() => setOpen(null)} width={340} className="src-pop">
          <div onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={() => open === 'hover' && hoverOut()}>
            <SourceCard sourceId={sourceId} locator={locator} onDone={() => setOpen(null)} />
          </div>
        </Popover>
      )}
    </>
  );
}

/** The citation card: full citation, kind, locator, summary and the ways to open it. */
export function SourceCard({ sourceId, locator, onDone }: { sourceId: string; locator?: string; onDone?: () => void }) {
  const src: Source | undefined = useStore((s) => s.sources[sourceId]);
  const repl = useStore((s) => (src?.supersededBy ? s.sources[src.supersededBy] : undefined));
  const pageTitle = usePageTitle(src);
  const cites = useCitingBlocks(sourceId);
  const notes = new Set(cites.map((c) => c.pageId)).size;
  if (!src) {
    return (
      <div className="src-card">
        <div className="sc-warn red"><CircleHelp size={14} /> This source is no longer in the Library.</div>
      </div>
    );
  }
  const Icon = sourceIcon(src);
  const pdfPage = locatorPage(locator) ?? src.lastPage ?? 1;
  const go = (fn: () => void) => () => { onDone?.(); fn(); };
  return (
    <div className={`src-card tone-${sourceTone({ ...src, superseded: false })}`}>
      <div className="sc-head">
        <span className="sc-icon"><Icon size={16} strokeWidth={1.75} /></span>
        <div className="sc-kind">
          <div className="sc-type">{typeLabel(src)}{src.year ? <span className="tnum"> · {src.year}</span> : null}</div>
          {src.identifier && <div className="sc-ident mono">{src.identifier}</div>}
        </div>
        {locator && <span className="chip sc-locator" title="Cited at"><Quote size={10} />{locator}</span>}
      </div>
      {src.superseded && (
        <button className="sc-warn" onClick={go(() => openInLibrary(repl?.id ?? src.id))}>
          <TriangleAlert size={14} />
          <span>Superseded{repl ? <> by <b>{shortLabel(repl)}</b></> : ''}. Check the citing notes.</span>
          <ArrowRight size={13} />
        </button>
      )}
      <div className="sc-title serif">{src.kind === 'page' ? pageTitle ?? src.title : src.title}</div>
      <div className="sc-cite">{fullCitation(src, pageTitle)}</div>
      {src.kind === 'measurement' && (
        <dl className="sc-dl">
          {src.instrument && <><dt>Instrument</dt><dd>{src.instrument}</dd></>}
          {src.measuredBy && <><dt>By</dt><dd>{src.measuredBy}</dd></>}
          {src.measuredAt && <><dt>Date</dt><dd className="tnum">{new Date(src.measuredAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</dd></>}
        </dl>
      )}
      {src.summary && <p className="sc-summary">{src.summary}</p>}
      <div className="sc-foot">
        <span className="xs muted tnum">{notes ? `Cited in ${notes} note${notes === 1 ? '' : 's'}` : 'Not cited yet'}</span>
        <span className="spacer" />
      </div>
      <div className="sc-actions">
        {src.fileId && (
          <button className="btn sm primary" onClick={go(() => openSourcePdf(src, locator))}>
            <BookOpenText size={14} /> Open PDF at p. {pdfPage}
          </button>
        )}
        {src.kind === 'page' && src.pageId && (
          <button className="btn sm primary" onClick={go(() => openSourcePage(src))}><FileSymlink size={14} /> Open page</button>
        )}
        <button className="btn sm outline" onClick={go(() => openInLibrary(src.id))}><Library size={14} /> Open in Library</button>
      </div>
    </div>
  );
}
