import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, CheckCircle2, XCircle, Eye, EyeOff, Link2Off, Snowflake, BookMarked, Plus, X, Copy, ExternalLink,
  RefreshCw, History, Info
} from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { CalcData, Page, SourceRef } from '../../types';
import { renderMath } from '../../editor/inline';
import { Popover } from '../../ui/Popover';
import { SourceChip } from '../../features/sources/SourceChip';
import { pickSource } from '../../features/sources/SourcePicker';
import { useStore, putPage, patchBlock, insertBlock, removeBlock, moveBlockBy, toast, openPage, settings } from '../../store';
import { focusBlock } from '../../editor/focus';
import {
  usePageEval, tokenizeLine, unitOptions, isUnit, nameText, type CalcLine, type PageCalc, type RefUse, vaultPagesOf
} from '../../calc/engine';
import { prettyUnit } from '../../calc/api';
import { onCalcLineFlash } from '../../calc/events';
import './math.css';

const LH = 26; // editor line height (px) — results column aligns to it

const TeX = memo(function TeX({ tex, className = '', display = false }: { tex: string; className?: string; display?: boolean }) {
  return <span className={'cx-tex ' + className} dangerouslySetInnerHTML={{ __html: renderMath(display ? '\\displaystyle ' + tex : tex) }} />;
});

/** Unit with real superscripts: "cm⁴" stays, "kJ/(kg·K)" keeps the dot. */
function UnitText({ u }: { u?: string }) {
  if (!u) return null;
  return <span className="cx-unit">{u}</span>;
}

const normTyped = (s: string) => prettyUnit(s.replace(/\s+/g, ' ').trim()).replace(/[\s·]/g, '');
const OP_WORDS: Record<string, string> = { '<': 'less than', '<=': 'at most', '>': 'greater than', '>=': 'at least', '==': 'equal to', '=': 'equal to', '!=': 'not equal to', '≤': 'at most', '≥': 'at least', '≠': 'not equal to' };
/** Plain words for a calc row, read by screen readers: "F_y equals 2.91 mm", "delta less than limit: OK". */
function rowLabel(l: CalcLine): string {
  const name = l.name ? nameText(l.name) : '';
  const head = name || l.body || l.raw;
  if (l.error) return `${head}: error, ${l.error}`;
  if (l.blockedBy) return `${head}: depends on an error in ${nameText(l.blockedBy)}`;
  if (l.kind === 'check' && l.check) return `${name ? name + ': ' : 'check: '}${l.check.lhs} ${OP_WORDS[l.check.op] ?? l.check.op} ${l.check.rhs}: ${l.check.ok ? 'OK' : 'NOT OK'}`;
  const val = l.display ?? '';
  return `${head} equals ${val}${l.frozen != null ? ' (frozen)' : ''}${l.comment ? ', ' + l.comment : ''}`;
}
const lineKey = (l: CalcLine) => l.name ?? `${l.kind}:${(l.body ?? '').replace(/\s+/g, '')}`;
/** What counts as a changed result: the value itself (not its display unit or precision), errors, check outcome. */
const resultSig = (l: CalcLine) =>
  `${l.si && Number.isFinite(l.si.value) ? `${Number(l.si.value.toPrecision(10))}${l.si.dim}${l.flag ?? ''}` : typeof l.value === 'boolean' ? String(l.value) : l.display ?? ''}|${l.frozen ?? ''}|${l.error ?? ''}|${l.blockedBy ?? ''}|${l.check ? `${l.check.ok}${l.check.key ?? ''}` : ''}`;

export function CalcBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<CalcData>) {
  const d = block.data;
  const source = d.source ?? '';
  const pc = usePageEval(page);
  const lines: CalcLine[] = pc?.blocks.get(block.id) ?? [];
  const isStatic = !!(ctx.print || ctx.embedded);
  const [editing, setEditing] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const showWorking = d.working ?? !!page.showWorking;
  const empty = !source.trim();
  const showEditor = editable && !isStatic && (editing || empty);

  // ---------------------------------------------------------------- focus from the editor (e.g. "=" on an empty line)
  useEffect(() => {
    if (focus == null || !editable) return;
    const pos = focus === 'start' ? 0 : focus === 'end' ? source.length : Math.min(focus, source.length);
    pendingCaret.current = pos;
    setEditing(true);
    if (ta.current) placeCaret();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const placeCaret = useCallback(() => {
    const el = ta.current;
    if (!el || pendingCaret.current == null) return;
    const p = pendingCaret.current;
    pendingCaret.current = null;
    el.focus({ preventScroll: true });
    el.setSelectionRange(p, p);
    clearFocus();
  }, [clearFocus]);

  useLayoutEffect(() => { if (showEditor) placeCaret(); }, [showEditor, placeCaret]);

  const startEdit = (lineIdx: number, atEnd = true) => {
    if (!editable || isStatic) return;
    const parts = source.split('\n');
    let pos = 0;
    for (let k = 0; k < lineIdx && k < parts.length; k++) pos += parts[k].length + 1;
    if (atEnd) pos += (parts[lineIdx] ?? '').length;
    pendingCaret.current = Math.min(pos, source.length);
    setEditing(true);
  };

  // ---------------------------------------------------------------- ripple: flash changed results, keep a dot
  const prev = useRef<Map<string, string> | null>(null);
  const prevRaw = useRef<Map<string, string>>(new Map());
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [dots, setDots] = useState<Set<string>>(() => new Set(Object.keys(d.ripple ?? {})));
  useEffect(() => {
    const cur = new Map<string, string>();
    const raw = new Map<string, string>();
    for (const l of lines) if (l.kind === 'assign' || l.kind === 'check' || l.kind === 'expr') { cur.set(lineKey(l), resultSig(l)); raw.set(lineKey(l), l.raw.replace(/\s+/g, '')); }
    const pr = prevRaw.current;
    prevRaw.current = raw;
    const p = prev.current;
    prev.current = cur;
    if (!p || isStatic) return;
    const changed = [...cur].filter(([k, v]) => p.has(k) && p.get(k) !== v).map(([k]) => k);
    if (!changed.length) return;
    setFlash((f) => { const n = { ...f }; for (const k of changed) n[k] = (n[k] ?? 0) + 1; return n; });
    // Dots mark the ripple: results that changed although their own line was not edited. They persist in the block
    // (CalcData.ripple) until the page is issued, so navigating away does not lose them (spec §6.1).
    const ripple = changed.filter((k) => pr.get(k) === raw.get(k));
    if (ripple.length) setDots((s) => new Set([...s, ...ripple]));
    if (!ripple.length || !editable || useStore.getState().tab !== 'writer') return;
    const pg = useStore.getState().pages[page.id];
    const blk = pg?.blocks.find((b) => b.id === block.id);
    if (!pg || !blk) return;
    const rip = { ...(blk.data.ripple ?? {}) };
    ripple.forEach((k) => { rip[k] = true; });
    patchBlock(page.id, block.id, { data: { ...blk.data, ripple: rip }, ...(pg.statusLog.length > 0 && !blk.changed ? { changed: true } : {}) }, { touch: false });
  }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps

  const wasChanged = useRef(block.changed);
  useEffect(() => {
    if (wasChanged.current && !block.changed) setDots(new Set());
    wasChanged.current = block.changed;
  }, [block.changed]);
  // Issuing the page clears CalcData.ripple (store.setStatus); mirror that here.
  useEffect(() => { if (!d.ripple) setDots((s) => (s.size ? new Set() : s)); }, [d.ripple]);

  // ---------------------------------------------------------------- highlight a line on request
  const [hl, setHl] = useState<string | null>(null);
  useEffect(() => onCalcLineFlash((e) => {
    if (e.blockId !== block.id) return;
    const l = e.name ? lines.find((x) => x.name === e.name) : lines[e.line ?? -1];
    if (!l) return;
    setHl(lineKey(l));
    setTimeout(() => setHl(null), 2400);
  }), [block.id, lines]);

  // ---------------------------------------------------------------- cache borrowed values the first time they resolve
  useEffect(() => {
    if (!editable || isStatic) return;
    const missing: Record<string, { pageId: string; value: string; si?: number }> = {};
    for (const l of lines) for (const r of l.refs) {
      if (r.pageId && r.display && !r.error && !d.refs?.[r.key]) missing[r.key] = { pageId: r.pageId, value: r.display, si: r.si };
    }
    if (Object.keys(missing).length && useStore.getState().tab === 'writer') {
      const blk = useStore.getState().pages[page.id]?.blocks.find((b) => b.id === block.id);
      if (blk) patchBlock(page.id, block.id, { data: { ...blk.data, refs: { ...(blk.data.refs ?? {}), ...missing } } }, { touch: false });
    }
  }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps

  const acceptRef = (r: RefUse) => {
    if (!r.pageId || !r.display) return;
    update((dd) => ({ refs: { ...(dd.refs ?? {}), [r.key]: { pageId: r.pageId!, value: r.display!, si: r.si } } }));
    toast('Accepted the new value from ' + r.title);
  };

  // ---------------------------------------------------------------- result popover
  const [pop, setPop] = useState<{ el: HTMLElement; line: CalcLine } | null>(null);

  const addSource = async (name: string, el: HTMLElement) => {
    const r = await pickSource(el);
    if (r) update((dd) => ({ lineSources: { ...(dd.lineSources ?? {}), [name]: [...(dd.lineSources?.[name] ?? []), r] } }));
  };

  const isCalcSheet = page.kind === 'calc';

  return (
    <div className={'calc' + (showEditor ? ' is-editing' : '') + (isStatic ? ' is-static' : '') + (showWorking ? ' with-working' : '')}>
      {!isStatic && (
        <CalcToolbar page={page} showWorking={showWorking} editable={editable}
          onWorking={() => update({ working: !showWorking })} />
      )}
      {showEditor ? (
        <CalcEditor
          ref={ta}
          page={page}
          blockId={block.id}
          source={source}
          lines={lines}
          names={pc}
          onChange={(v) => update({ source: v })}
          onBlur={() => setEditing(false)}
          flash={flash}
        />
      ) : empty ? (
        <div className="cx-empty muted small">Empty calculation</div>
      ) : (
        <div
          className="cx-sheet"
          role="table"
          aria-label="Calculation — press Enter to edit"
          tabIndex={editable && !isStatic ? 0 : undefined}
          onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); startEdit(Math.max(0, lines.length - 1)); } }}
        >
          {lines.map((l) => (
            <CalcRow
              key={l.i}
              l={l}
              data={d}
              page={page}
              working={showWorking}
              editable={editable && !isStatic}
              isStatic={isStatic}
              calcSheet={isCalcSheet}
              flashN={flash[lineKey(l)] ?? 0}
              dot={dots.has(lineKey(l))}
              hl={hl === lineKey(l)}
              onEdit={() => startEdit(l.i)}
              onResult={(el) => setPop({ el, line: l })}
              onAddSource={(el) => l.name && addSource(l.name, el)}
              onAcceptRef={acceptRef}
            />
          ))}
        </div>
      )}
      {pop && pop.line.name && (
        <ResultPopover
          anchor={pop.el}
          line={lines.find((x) => x.name === pop.line.name && x.i === pop.line.i) ?? pop.line}
          data={d}
          page={page}
          update={update}
          onClose={() => setPop(null)}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ toolbar

function CalcToolbar({ page, showWorking, editable, onWorking }: { page: Page; showWorking: boolean; editable: boolean; onWorking: () => void }) {
  const sys = page.unitSystem ?? settings().units;
  return (
    <div className="cx-tools" onMouseDown={(e) => e.preventDefault()}>
      <button className={'cx-tool' + (showWorking ? ' on' : '')} disabled={!editable} onClick={onWorking} title="Show the working: formula → numbers → result" aria-pressed={showWorking}>
        {showWorking ? <EyeOff size={13} /> : <Eye size={13} />}<span>Working</span>
      </button>
      <div className="cx-seg" role="group" aria-label="Unit system for this page">
        {(['SI', 'US'] as const).map((u) => (
          <button key={u} aria-pressed={sys === u} disabled={!editable} onClick={() => putPage(page.id, { unitSystem: u }, { touch: false })} title={u === 'SI' ? 'Show results in SI units' : 'Show results in US customary units'}>{u}</button>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ read view: one row

interface RowProps {
  l: CalcLine;
  data: CalcData;
  page: Page;
  working: boolean;
  editable: boolean;
  isStatic: boolean;
  calcSheet: boolean;
  flashN: number;
  dot: boolean;
  hl: boolean;
  onEdit: () => void;
  onResult: (el: HTMLElement) => void;
  onAddSource: (el: HTMLElement) => void;
  onAcceptRef: (r: RefUse) => void;
}

const CalcRow = memo(function CalcRow({ l, data, working, editable, isStatic, calcSheet, flashN, dot, hl, onEdit, onResult, onAddSource, onAcceptRef }: RowProps) {
  if (l.kind === 'blank') return <div className="cx-row cx-blank" onClick={editable ? onEdit : undefined} />;
  if (l.kind === 'comment') {
    return (
      <div className="cx-row cx-comment" onClick={editable ? onEdit : undefined}>
        <span className="cx-span">{l.comment}</span>
      </div>
    );
  }
  const bad = !!l.error;
  const blocked = !bad && !!l.blockedBy;
  const ok = !bad && !blocked;
  const showSub = working && ok && !l.isInput && !!l.subst && l.kind !== 'check';
  const sources = l.name ? data.lineSources?.[l.name] ?? [] : [];
  const cls = 'cx-row' + ` k-${l.kind}` + (bad ? ' is-err' : '') + (blocked ? ' is-blocked' : '') + (l.isInput ? ' is-input' : '') + (hl ? ' is-hl' : '') + (editable ? ' can-edit' : '');

  const result = (
    <ResultCell l={l} flashN={flashN} dot={dot} editable={editable && !!l.name} onResult={onResult} />
  );

  return (
    <>
      <div className={cls} onClick={(e) => { if (!(e.target as HTMLElement).closest('button,a')) onEdit(); }} role="row" aria-label={rowLabel(l)}>
        {l.kind === 'check' ? (
          <div className="cx-checkexpr" role="cell">
            {l.name && <><TeX tex={l.lhsTex!} /><span className="cx-eqs">=</span></>}
            <TeX tex={l.tex ?? ''} display />
            {ok && l.check && <span className="cx-sides tnum">{l.check.lhs} {l.check.op} {l.check.rhs}</span>}
            <Extras l={l} onAcceptRef={onAcceptRef} />
          </div>
        ) : (
          <>
            <div className="cx-lhs" role="cell">{l.lhsTex && <TeX tex={l.lhsTex} />}</div>
            <div className="cx-eq" role="cell">{l.kind === 'assign' ? '=' : ''}</div>
            <div className="cx-rhs" role="cell">
              {l.tex ? <TeX tex={l.tex} display className={l.isInput ? 'is-lit' : ''} /> : <span className="mono small">{l.body}</span>}
              {l.target && !bad && <span className="cx-arrow" title="Display unit chosen in the line">→ {prettyUnit(l.target)}</span>}
              <Extras l={l} onAcceptRef={onAcceptRef} />
            </div>
          </>
        )}
        <div className="cx-res" role="cell">{showSub ? null : result}</div>
        <div className="cx-src" role="cell">
          {l.isInput && l.name && (
            <>
              {sources.slice(0, 2).map((s: SourceRef, k: number) => <SourceChip key={k} sourceId={s.sourceId} locator={s.locator} />)}
              {sources.length > 2 && <span className="chip xs">+{sources.length - 2}</span>}
              {!sources.length && !l.sourced && editable && (
                <button className={'chip hollow cx-addsrc' + (calcSheet ? ' show' : '')} onClick={(e) => { e.stopPropagation(); onAddSource(e.currentTarget); }} title="Where does this value come from?">
                  <Plus size={11} /> source
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {showSub && (
        <div className={'cx-row cx-work' + (hl ? ' is-hl' : '')} role="row" onClick={editable ? onEdit : undefined}>
          <div className="cx-lhs" />
          <div className="cx-eq">=</div>
          <div className="cx-rhs"><TeX tex={l.subst!} display /></div>
          <div className="cx-res">{result}</div>
          <div className="cx-src" />
        </div>
      )}
    </>
  );
});

function Extras({ l, onAcceptRef }: { l: CalcLine; onAcceptRef: (r: RefUse) => void }) {
  const items: ReactNode[] = [];
  for (const r of l.refs) {
    if (!r.pageId) continue;
    items.push(
      <button key={'r' + r.key} className="chip cx-origin" title={`Borrowed from “${r.title}” — click to open`} onClick={(e) => { e.stopPropagation(); openPage(r.pageId!); }}>
        <ExternalLink size={11} /> <span className="ellipsis">{r.title}</span>
      </button>
    );
    if (r.changed) {
      items.push(
        <span key={'c' + r.key} className="chip amber cx-changed" title="The origin has changed since this value was first used">
          <RefreshCw size={11} /> origin changed (was {r.changed.was})
          <button className="cx-accept" onClick={(e) => { e.stopPropagation(); onAcceptRef(r); }}>accept new value</button>
        </span>
      );
    }
  }
  if (l.redefines) items.push(<span key="rd" className="chip amber" title="This name was already defined above; from here on the new value is used"><Info size={11} /> redefines {l.name}</span>);
  if (l.tag) items.push(<span key="tg" className="chip violet cx-tag" title="Temperature difference">{l.tag}</span>);
  if (l.warn && !l.error) items.push(<span key="wn" className="cx-warn" title={l.warn}><Info size={11} /> <span>{l.warn}</span></span>);
  if (l.comment) items.push(<span key="cm" className="cx-trail">{l.comment}</span>);
  return items.length ? <span className="cx-extras">{items}</span> : null;
}

function ResultCell({ l, flashN, dot, editable, onResult }: { l: CalcLine; flashN: number; dot: boolean; editable: boolean; onResult: (el: HTMLElement) => void }) {
  if (l.error) {
    return (
      <span className="cx-error" role="alert">
        <AlertTriangle size={13} /> <span>{l.error}</span>
      </span>
    );
  }
  if (l.blockedBy) {
    return (
      <span className="cx-blockedmsg" title={`Fix “${l.blockedBy}” first`}>
        <Link2Off size={12} /> depends on an error
      </span>
    );
  }
  if (l.kind === 'check' && l.check) {
    const ok = l.check.ok;
    return (
      <span key={flashN} className={'cx-stamp ' + (ok ? 'ok' : 'nok') + (flashN ? ' flash' : '')} title={`${l.check.lhs} ${l.check.op} ${l.check.rhs}`}>
        {ok ? <CheckCircle2 size={14} strokeWidth={2.2} /> : <XCircle size={14} strokeWidth={2.2} />}
        {ok ? 'OK' : 'NOT OK'}
      </span>
    );
  }
  // An input shown exactly as typed doesn't need repeating in the result column (it appears on hover).
  const same = l.isInput && !dot && l.frozen == null && !!l.body && normTyped(l.body) === normTyped(l.display ?? '');
  const inner = (
    <>
      {dot && <span className="cx-dot" title="Changed since the last revision" />}
      {l.frozen != null && <Snowflake size={11} className="cx-frz" aria-label="Frozen" />}
      <span className="cx-num tnum">{l.num ?? l.display}</span>
      {l.unit && <> <UnitText u={l.unit} /></>}
    </>
  );
  return (
    <span className="cx-resbox">
      {editable ? (
        <button key={flashN} className={'cx-val' + (flashN ? ' flash' : '') + (l.isInput ? ' is-input' : '') + (same ? ' same' : '')} onClick={(e) => { e.stopPropagation(); onResult(e.currentTarget); }} title="Unit, precision, freeze, sources">
          {inner}
        </button>
      ) : (
        <span key={flashN} className={'cx-val' + (flashN ? ' flash' : '') + (l.isInput ? ' is-input' : '') + (same ? ' same' : '')}>{inner}</span>
      )}
      {l.live != null && <span className="cx-live tnum" title="Live value now (the result is frozen)">live {l.live}</span>}
    </span>
  );
}

// ------------------------------------------------------------------ editor (textarea + highlighted overlay + live results)

interface EdProps {
  page: Page;
  blockId: string;
  source: string;
  lines: CalcLine[];
  names: PageCalc | null;
  onChange: (v: string) => void;
  onBlur: () => void;
  flash: Record<string, number>;
  ref: React.Ref<HTMLTextAreaElement>;
}

function CalcEditor({ page, blockId, source, lines, names, onChange, onBlur, flash, ref }: EdProps) {
  const pages = useStore((s) => s.pages);
  const pageList = useMemo(() => vaultPagesOf(useStore.getState(), page.vaultId), [pages, page.vaultId]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = useMemo(() => new Set(names ? [...names.names.keys(), ...names.cards.keys()] : []), [names]);
  const rows = source.split('\n');
  const errNames = useMemo(() => new Set(lines.filter((l) => l.name && l.redefines).map((l) => l.i)), [lines]);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const setRef = (el: HTMLTextAreaElement | null) => {
    taRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) (ref as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
  };

  const caretLineIdx = (el: HTMLTextAreaElement) => el.value.slice(0, el.selectionStart).split('\n').length - 1;

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const val = el.value;
    const s = el.selectionStart, en = el.selectionEnd;
    const lineStart = val.lastIndexOf('\n', s - 1) + 1;
    const col = s - lineStart;
    if (e.key === 'Escape') { e.preventDefault(); el.blur(); return; }
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (e.shiftKey) {
        const before = val.slice(lineStart, s);
        const m = / {1,4}$/.exec(before);
        if (m) {
          const nv = val.slice(0, s - m[0].length) + val.slice(s);
          onChange(nv);
          requestAnimationFrame(() => el.setSelectionRange(s - m[0].length, s - m[0].length));
        }
        return;
      }
      // Alignment stops: where "=" and "->" sit on the other lines.
      // Before this line's "=", align to the other "=" signs; after it, to the "->" columns.
      const stops = new Set<number>();
      const hasEq = val.slice(lineStart, s).includes('=');
      val.split('\n').forEach((ln, k) => {
        if (k === caretLineIdx(el)) return;
        const eq = /^\s*[A-Za-z_Ͱ-Ͽ][\wͰ-Ͽ]*(\s*)=(?!=)/.exec(ln);
        if (eq && !hasEq) stops.add(eq[0].length - 1);
        const ar = ln.indexOf('->');
        if (ar > 0 && hasEq) stops.add(ar);
      });
      const next = [...stops].filter((c) => c > col).sort((a, b) => a - b)[0] ?? (Math.floor(col / 4) + 1) * 4;
      const pad = ' '.repeat(Math.max(1, next - col));
      const nv = val.slice(0, s) + pad + val.slice(en);
      onChange(nv);
      requestAnimationFrame(() => el.setSelectionRange(s + pad.length, s + pad.length));
      return;
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveBlockBy(page.id, blockId, e.key === 'ArrowUp' ? -1 : 1);
      requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s, en); });
      return;
    }
    const blocks = useStore.getState().pages[page.id]?.blocks ?? [];
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (e.key === 'ArrowUp' && !e.shiftKey && s === en && lineStart === 0 && idx > 0) {
      e.preventDefault(); focusBlock(blocks[idx - 1].id, 'end'); return;
    }
    if (e.key === 'ArrowDown' && !e.shiftKey && s === en && val.indexOf('\n', s) === -1 && idx < blocks.length - 1) {
      e.preventDefault(); focusBlock(blocks[idx + 1].id, 'start'); return;
    }
    if (e.key === 'Backspace' && val === '') {
      e.preventDefault();
      const prevB = blocks[idx - 1];
      removeBlock(page.id, blockId, { silent: true });
      if (prevB) focusBlock(prevB.id, 'end');
      return;
    }
    // Enter on an empty last line (or Ctrl+Enter) leaves the calculation for a new line of text.
    if (e.key === 'Enter' && ((e.ctrlKey || e.metaKey) || (s === en && s === val.length && val.endsWith('\n') && !e.shiftKey))) {
      e.preventDefault();
      if (!(e.ctrlKey || e.metaKey)) onChange(val.replace(/\n$/, ''));
      insertBlock(page.id, blockId, 'text', undefined, { focus: true });
      return;
    }
  };

  return (
    <div className="cx-ed" style={{ ['--lh' as any]: LH + 'px' }}>
      <div className="cx-code">
        <div className="cx-inner">
          <pre className="cx-hl" aria-hidden>
            {rows.map((r, i) => (
              <div key={i} className="cx-hline">
                {tokenizeLine(r, known, pageList, errNames.has(i)).map((t, k) => (t.c ? <span key={k} className={'t-' + t.c.split(' ').join(' t-')}>{t.t}</span> : t.t))}
                {'​'}
              </div>
            ))}
          </pre>
          <textarea
            ref={setRef}
            className="cx-input"
            value={source}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            aria-label="Calculation source"
            placeholder={'L = 4.2 m\nw = 12 kN/m\nM = w*L^2/8   -> kN*m\nM < 30 kN*m'}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
          />
        </div>
      </div>
      <div className="cx-live-col" aria-live="polite" onMouseDown={(e) => e.preventDefault()}>
        {rows.map((_, i) => {
          const l = lines[i];
          return <div key={i} className="cx-lr">{l && <LiveResult l={l} flashN={flash[lineKey(l)] ?? 0} />}</div>;
        })}
      </div>
      {!source.trim() && (
        <div className="cx-hint xs muted">
          <span><b>name = value unit</b> per line</span>
          <span><span className="kbd">-&gt; mm</span> picks the unit</span>
          <span><span className="kbd">a &lt; b</span> checks</span>
          <span><span className="kbd">@Page.name</span> borrows</span>
          <span><span className="kbd">Tab</span> aligns · <span className="kbd">Esc</span> done</span>
        </div>
      )}
    </div>
  );
}

function LiveResult({ l, flashN }: { l: CalcLine; flashN: number }) {
  if (l.kind === 'blank' || l.kind === 'comment') return null;
  if (l.error) return <span className="cx-lv err" title={l.error}><AlertTriangle size={12} /> {l.error}</span>;
  if (l.blockedBy) return <span className="cx-lv blocked" title={`depends on an error in ${l.blockedBy}`}><Link2Off size={11} /> depends on an error</span>;
  if (l.kind === 'check') {
    const ok = l.check?.ok;
    return <span key={flashN} className={'cx-lv ' + (ok ? 'ok' : 'nok') + (flashN ? ' flash' : '')}>{ok ? <CheckCircle2 size={12} /> : <XCircle size={12} />} {ok ? 'OK' : 'NOT OK'}</span>;
  }
  return <span key={flashN} className={'cx-lv tnum' + (flashN ? ' flash' : '') + (l.isInput ? ' input' : '')}>{l.frozen != null && <Snowflake size={10} />} {l.display}</span>;
}

// ------------------------------------------------------------------ result popover

function ResultPopover({ anchor, line, data, page, update, onClose }: {
  anchor: HTMLElement; line: CalcLine; data: CalcData; page: Page;
  update: (p: Partial<CalcData> | ((d: CalcData) => Partial<CalcData>)) => void; onClose: () => void;
}) {
  const name = line.name!;
  const opts = unitOptions(line.value, line.flag);
  const current = line.target ?? data.units?.[name];
  const pageSig = page.sigFigs ?? settings().sigFigs;
  const sig = data.sigFigs?.[name];
  const [custom, setCustom] = useState('');
  const frozen = data.frozen?.[name];
  const sources = data.lineSources?.[name] ?? [];

  const setUnit = (u: string | null) => {
    if (line.target) {
      // The line chose its unit in text ("-> mm"): rewrite it there, so what you read is what you get.
      update((dd) => {
        const rows = (dd.source ?? '').split('\n');
        const r = rows[line.i] ?? '';
        const at = r.indexOf('->');
        if (at >= 0) {
          const hash = r.search(/#|\/\//);
          const tail = hash > at ? r.slice(hash) : '';
          rows[line.i] = u ? r.slice(0, at) + '-> ' + u + (tail ? '   ' + tail : '') : r.slice(0, at).replace(/\s+$/, '') + (tail ? '   ' + tail : '');
        }
        return { source: rows.join('\n') };
      });
    } else {
      update((dd) => {
        const units = { ...(dd.units ?? {}) };
        if (u) units[name] = u; else delete units[name];
        return { units };
      });
    }
  };
  const tryCustom = () => {
    const u = custom.trim();
    if (!u) return;
    const base = u.replace(/\((g|a)\)$/, '');
    let ok = isUnit(base);
    if (ok && line.value && typeof line.value.to === 'function') { try { line.value.to(base); } catch { ok = false; } }
    if (!ok) { toast(`Can’t show ${line.display} in “${u}”`, { tone: 'warn' }); return; }
    setUnit(u);
    setCustom('');
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={300} placement="bottom-end" className="cx-pop">
      <div className="cx-pop-head">
        <TeX tex={line.lhsTex ?? name} />
        <span className="cx-eqs">=</span>
        <span className="tnum cx-pop-val">{line.display}</span>
        <span className="spacer" />
        <button className="btn icon sm" title="Copy value" onClick={() => { navigator.clipboard?.writeText(line.display ?? ''); toast('Copied ' + line.display); }}><Copy size={13} /></button>
      </div>
      {opts.length > 0 && (
        <div className="cx-pop-sec">
          <div className="menu-label">Show in</div>
          <div className="cx-units">
            <button className={'chip' + (!current ? ' accent' : '')} onClick={() => setUnit(null)} title="Automatic for the page unit system">auto</button>
            {opts.map((u) => (
              <button key={u} className={'chip' + (current === u ? ' accent' : '')} onClick={() => setUnit(u)}>
                {line.flag === 'dT' && u === 'degR' ? '°F (ΔT)' : line.flag === 'dT' && u === 'K' ? 'K (ΔT)' : prettyUnit(u)}
              </button>
            ))}
          </div>
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            <input className="input" style={{ height: 28 }} placeholder="Other unit, e.g. kN/mm" value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); tryCustom(); } }} />
            <button className="btn sm outline" onClick={tryCustom}>Use</button>
          </div>
        </div>
      )}
      {line.kind !== 'check' && (
        <div className="cx-pop-sec">
          <div className="menu-label">Significant figures</div>
          <div className="seg cx-sig">
            <button aria-pressed={sig == null} onClick={() => update((dd) => { const s = { ...(dd.sigFigs ?? {}) }; delete s[name]; return { sigFigs: s }; })} title="Use the page setting" className="cx-sig-page">page · {pageSig}</button>
            {[2, 3, 4, 5, 6].map((n) => (
              <button key={n} aria-pressed={sig === n} onClick={() => update((dd) => ({ sigFigs: { ...(dd.sigFigs ?? {}), [name]: n } }))}>{n}</button>
            ))}
          </div>
        </div>
      )}
      <div className="cx-pop-sec">
        {frozen != null ? (
          <button className="menu-item" onClick={() => { update((dd) => { const f = { ...(dd.frozen ?? {}) }; delete f[name]; return { frozen: f }; }); onClose(); }}>
            <History size={15} /><span className="mi-text"><span>Unfreeze</span><span className="mi-sub">{line.live ? `Live value is now ${line.live}` : 'Live value is the same'}</span></span>
          </button>
        ) : (
          <button className="menu-item" disabled={!!line.error || !!line.blockedBy} onClick={() => { update((dd) => ({ frozen: { ...(dd.frozen ?? {}), [name]: line.display ?? '' } })); onClose(); }}>
            <Snowflake size={15} /><span className="mi-text"><span>Freeze this result</span><span className="mi-sub">Pin {line.display} as a record; it stops updating</span></span>
          </button>
        )}
      </div>
      {line.isInput && (
        <div className="cx-pop-sec">
          <div className="menu-label">Sources</div>
          <div className="cx-srcs">
            {sources.map((s, k) => (
              <span key={k} className="cx-srcrow">
                <SourceChip sourceId={s.sourceId} locator={s.locator} />
                <button className="btn icon sm" title="Remove this source" onClick={() => update((dd) => ({ lineSources: { ...(dd.lineSources ?? {}), [name]: (dd.lineSources?.[name] ?? []).filter((_, j) => j !== k) } }))}><X size={12} /></button>
              </span>
            ))}
            <button className="chip hollow" onClick={async (e) => {
              const r = await pickSource(e.currentTarget);
              if (r) update((dd) => ({ lineSources: { ...(dd.lineSources ?? {}), [name]: [...(dd.lineSources?.[name] ?? []), r] } }));
            }}><BookMarked size={11} /> Add source</button>
          </div>
        </div>
      )}
    </Popover>
  );
}
