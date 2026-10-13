import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Info, HelpCircle, Gavel, AlertTriangle, SearchCheck, Lightbulb, CheckCircle2, Circle, Copy, ChevronRight,
  Clock, CalendarDays, MapPin, PenLine, FilePlus2, Link2, ExternalLink, BookMarked, FileStack
} from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { CalloutData, CalloutType, CodeData, QuoteData, SectionData, StampData, MirrorData, Block } from '../../types';
import { RichText } from '../../editor/RichText';
import { Menu, useMenu } from '../../ui/Popover';
import { SourceChip } from '../../features/sources/SourceChip';
import { pickSource } from '../../features/sources/SourcePicker';
import { useStore, settings, openPage, updateBlock, canEditBlock, toast, vaultPages, putPage, insertBlock } from '../../store';
import { isoDateTime, longDate, isoDate, hhmm } from '../../util/dates';
import { focusBlock } from '../../editor/focus';
import { highlight } from './highlight';

// ------------------------------------------------------------------ Callout

export const CALLOUTS: Record<CalloutType, { label: string; icon: any; tone: string; register: boolean }> = {
  note: { label: 'Note', icon: Lightbulb, tone: 'accent', register: false },
  assumption: { label: 'Assumption', icon: Info, tone: 'violet', register: true },
  question: { label: 'Open question', icon: HelpCircle, tone: 'teal', register: true },
  decision: { label: 'Decision', icon: Gavel, tone: 'green', register: true },
  warning: { label: 'Warning', icon: AlertTriangle, tone: 'red', register: true },
  verify: { label: 'To verify', icon: SearchCheck, tone: 'amber', register: true }
};

export function CalloutBlock({ block, page, editable, update, focus, clearFocus }: BlockProps<CalloutData>) {
  const d = block.data;
  const c = CALLOUTS[d.type] ?? CALLOUTS.note;
  const Icon = c.icon;
  const menu = useMenu();
  return (
    <div className={`callout tone-${c.tone}` + (d.resolved ? ' resolved' : '')}>
      <button className="callout-icon" disabled={!editable} onClick={menu.open} title="Change type">
        <Icon size={17} strokeWidth={2} />
      </button>
      <div className="callout-body">
        <div className="callout-label">
          {c.label}
          {c.register && (
            <button
              className={'chip ' + (d.resolved ? 'green' : 'hollow')}
              onClick={() => editable && update({ resolved: !d.resolved })}
              title="Status in the notebook register"
            >
              {d.resolved ? <CheckCircle2 size={11} /> : <Circle size={11} />} {d.resolved ? 'closed' : 'open'}
            </button>
          )}
        </div>
        <RichText
          value={d.text}
          pageId={page.id}
          editable={editable}
          onChange={(text) => update({ text })}
          placeholder={`${c.label}…`}
          showPlaceholder
          focus={focus}
          onFocused={clearFocus}
          className="callout-text"
        />
      </div>
      {menu.anchor && (
        <Menu
          anchor={menu.anchor}
          onClose={menu.close}
          items={(Object.keys(CALLOUTS) as CalloutType[]).map((t) => ({ label: CALLOUTS[t].label, icon: CALLOUTS[t].icon, onSelect: () => update({ type: t }) }))}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Code

export const LANGS = ['python', 'javascript', 'typescript', 'c', 'cpp', 'rust', 'go', 'java', 'matlab', 'julia', 'bash', 'sql', 'json', 'yaml', 'verilog', 'vhdl', 'gcode', 'plc', 'text'];

export function CodeBlock({ block, editable, update, focus, clearFocus }: BlockProps<CodeData>) {
  const d = block.data;
  const ta = useRef<HTMLTextAreaElement>(null);
  const lines = d.code.split('\n').length;
  const html = useMemo(() => highlight(d.code, d.language), [d.code, d.language]);
  if (focus != null && ta.current && document.activeElement !== ta.current) {
    queueMicrotask(() => { ta.current?.focus(); clearFocus(); });
  }
  return (
    <div className="code-block">
      <div className="code-head">
        <select className="code-lang" value={d.language} disabled={!editable} onChange={(e) => update({ language: e.target.value })}>
          {LANGS.map((l) => <option key={l}>{l}</option>)}
        </select>
        <span className="spacer" />
        <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(d.code); toast('Code copied'); }}><Copy size={12} /> Copy</button>
      </div>
      <div className="code-body">
        <div className="code-gutter mono" aria-hidden>{Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}</div>
        <div className="code-area">
          <pre className="code-hl mono" aria-hidden dangerouslySetInnerHTML={{ __html: html + '\n' }} />
          <textarea
            ref={ta}
            className="code-input mono"
            value={d.code}
            readOnly={!editable}
            spellCheck={false}
            placeholder="// code"
            autoFocus={focus != null}
            onFocus={() => focus != null && clearFocus()}
            onChange={(e) => update({ code: e.target.value })}
            onKeyDown={(e) => {
              const el = e.currentTarget;
              if (e.key === 'Tab') {
                e.preventDefault();
                const s = el.selectionStart;
                const v = el.value.slice(0, s) + '    ' + el.value.slice(el.selectionEnd);
                update({ code: v });
                requestAnimationFrame(() => el.setSelectionRange(s + 4, s + 4));
              }
              if (e.key === 'Escape') el.blur();
            }}
          />
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Quote / excerpt

export function QuoteBlock({ block, page, editable, update, focus, clearFocus }: BlockProps<QuoteData>) {
  const d = block.data;
  return (
    <figure className="quote">
      <blockquote>
        <RichText value={d.text} pageId={page.id} editable={editable} onChange={(text) => update({ text })} placeholder="Excerpt from a source…" showPlaceholder focus={focus} onFocused={clearFocus} className="quote-text" />
      </blockquote>
      <figcaption>
        {d.sourceId ? (
          <SourceChip sourceId={d.sourceId} locator={d.locator} />
        ) : (
          <button className="chip hollow" disabled={!editable} onClick={async (e) => {
            const r = await pickSource(e.currentTarget, { locator: d.locator });
            if (r) update({ sourceId: r.sourceId, locator: r.locator ?? d.locator });
          }}>
            <BookMarked size={11} /> Excerpts always carry a source — add one
          </button>
        )}
        {d.sourceId && editable && (
          <input className="input bare xs quote-locator" style={{ width: 110, height: 22 }} placeholder="page / clause" aria-label="Page or clause" value={d.locator ?? ''} onChange={(e) => update({ locator: e.target.value })} />
        )}
      </figcaption>
    </figure>
  );
}

// ------------------------------------------------------------------ Section break

export function SectionBlock({ block, page, editable, update, focus, clearFocus }: BlockProps<SectionData>) {
  const d = block.data;
  const ref = useRef<HTMLInputElement>(null);
  if (focus != null && ref.current && document.activeElement !== ref.current) queueMicrotask(() => { ref.current?.focus(); clearFocus(); });
  const hidden = useMemo(() => {
    if (!d.collapsed) return 0;
    const i = page.blocks.findIndex((b) => b.id === block.id);
    let n = 0;
    for (let j = i + 1; j < page.blocks.length && page.blocks[j].type !== 'section'; j++) n++;
    return n;
  }, [d.collapsed, page.blocks, block.id]);
  return (
    <div className={'section' + (d.collapsed ? ' collapsed' : '')}>
      <button className="section-toggle" onClick={() => update({ collapsed: !d.collapsed })} aria-label={d.collapsed ? 'Expand' : 'Collapse'} aria-expanded={!d.collapsed}>
        <ChevronRight size={16} />
      </button>
      <input
        ref={ref}
        className="section-title"
        value={d.title}
        readOnly={!editable}
        placeholder="Section"
        autoFocus={focus != null}
        onChange={(e) => update({ title: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const bs = useStore.getState().pages[page.id].blocks;
            const i = bs.findIndex((b) => b.id === block.id);
            const next = bs[i + 1];
            if (next && next.type !== 'section') focusBlock(next.id, 'start');
            else insertBlock(page.id, block.id, 'text');
          }
        }}
      />
      {hidden > 0 && <span className="chip">{hidden} hidden</span>}
      <span className="section-rule" />
      {(editable || d.newSheet) && (
        <button
          type="button"
          className={'chip section-sheet' + (d.newSheet ? ' on' : ' hollow')}
          disabled={!editable}
          aria-pressed={!!d.newSheet}
          title={d.newSheet ? 'This section starts a new printed sheet — click to clear' : 'Start a new printed sheet at this section'}
          onClick={() => update({ newSheet: !d.newSheet })}
        >
          <FileStack size={11} /> {d.newSheet ? 'new sheet' : 'sheet'}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Stamp

export function StampBlock({ block, page, editable, update }: BlockProps<StampData>) {
  const d = block.data;
  const [locating, setLocating] = useState(false);
  const signed = d.kind === 'signature' && d.by;
  let icon: ReactNode, main: ReactNode;
  switch (d.kind) {
    case 'time': icon = <Clock size={14} />; main = <><b className="tnum">{hhmm(d.at)}</b> <span className="muted">{longDate(d.at)}</span></>; break;
    case 'date': icon = <CalendarDays size={14} />; main = <b>{longDate(d.at)}</b>; break;
    case 'place': icon = <MapPin size={14} />; main = d.place ? <><b className="tnum">{d.place.lat.toFixed(5)}, {d.place.lon.toFixed(5)}</b> <span className="muted">{d.place.label ?? ''} · {isoDateTime(d.at)}</span></>
      : <button className="btn sm outline" disabled={!editable || locating} onClick={() => {
        setLocating(true);
        navigator.geolocation?.getCurrentPosition(
          (p) => { update({ place: { lat: p.coords.latitude, lon: p.coords.longitude }, at: Date.now() }); setLocating(false); },
          () => { toast('Location unavailable', { tone: 'warn' }); setLocating(false); },
          { timeout: 8000 }
        );
      }}>{locating ? 'Locating…' : 'Stamp location'}</button>;
      break;
    case 'signature': icon = <PenLine size={14} />; main = signed
      ? <><span className="sig serif">{d.by}</span> <span className="muted">signed {isoDateTime(d.at)} · everything above is locked</span></>
      : <><span className="muted">Signature</span> <button className="btn sm primary" disabled={!editable} onClick={() => update({ by: settings().author, at: Date.now() })}><PenLine size={12} /> Sign as {settings().author}</button></>;
      break;
    case 'addendum': icon = <FilePlus2 size={14} />; main = <><b>Addendum</b> <span className="muted">{isoDateTime(d.at)} · {d.by}</span></>; break;
  }
  return (
    <div className={'stamp stamp-' + d.kind + (signed ? ' signed' : '')}>
      <span className="stamp-icon">{icon}</span>
      <span className="stamp-main">{main}</span>
      {d.kind === 'addendum' && (
        <RichText value={d.text ?? ''} pageId={page.id} editable={editable} onChange={(text) => update({ text })} placeholder="Addendum text…" showPlaceholder className="stamp-text" />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Mirror

export function MirrorBlock({ block, editable, update, ctx }: BlockProps<MirrorData>) {
  const d = block.data;
  const origin = useStore((s) => (d.pageId ? s.pages[d.pageId] : undefined));
  const hit = useMemo(() => {
    const b = origin?.blocks.find((x) => x.id === d.blockId);
    return origin && b ? { page: origin, block: b } : null;
  }, [origin, d.blockId]);
  const [q, setQ] = useState('');
  if (ctx.embedded || ctx.mirror) return <div className="muted small">Mirror (nested mirrors are not shown)</div>;
  if (!hit) {
    const all = vaultPages().flatMap((p) => p.blocks.filter((b) => b.type !== 'mirror').map((b) => ({ p, b })));
    const ql = q.toLowerCase();
    const list = all.filter(({ p, b }) => !ql || (p.title + ' ' + JSON.stringify(b.data)).toLowerCase().includes(ql)).slice(0, 8);
    return (
      <div className="mirror pick">
        <div className="row small muted"><Link2 size={14} /> Mirror a block from another page — edit in either place</div>
        <input className="input" placeholder="Search blocks…" value={q} onChange={(e) => setQ(e.target.value)} disabled={!editable} />
        <div className="mirror-list">
          {list.map(({ p, b }) => (
            <button key={b.id} className="menu-item" onClick={() => update({ pageId: p.id, blockId: b.id })}>
              <span className="chip">{b.type}</span>
              <span className="mi-text"><span className="ellipsis">{previewText(b) || '(empty)'}</span><span className="mi-sub">{p.title || 'Untitled'}</span></span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  const Comp = registryComponent(hit.block.type);
  const originEditable = editable && canEditBlock(hit.page, hit.block);
  return (
    <div className="mirror">
      <div className="mirror-origin">
        <Link2 size={12} /> Mirror of
        <button className="chip accent" onClick={() => openPage(hit.page.id, hit.block.id)}>{hit.page.title || 'Untitled'} <ExternalLink size={10} /></button>
      </div>
      {Comp && (
        <Comp
          block={hit.block}
          page={hit.page}
          editable={originEditable}
          update={(patch: any) => updateBlock(hit.page.id, hit.block.id, patch)}
          focus={null}
          clearFocus={() => {}}
          ctx={{ ...ctx, mirror: true }}
        />
      )}
    </div>
  );
}

function previewText(b: Block) {
  const d = b.data;
  return String(d.text ?? d.caption ?? d.title ?? d.latex ?? d.source ?? d.code ?? '').slice(0, 80);
}

// Late-bound to avoid an import cycle with the registry.
let _registryComponent: (t: string) => any = () => null;
export const setRegistryLookup = (fn: (t: string) => any) => { _registryComponent = fn; };
const registryComponent = (t: string) => _registryComponent(t);

void isoDate; void putPage;
