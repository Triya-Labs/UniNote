import { Fragment, memo, useMemo, type ReactNode } from 'react';
import katex from 'katex';
import { useStore, openPage, findPageByTitle, findBlock, createPage, systemNotebook, currentPageId, setUI } from '../store';
import { SourceChip } from '../features/sources/SourceChip';
import { InlineQuantity } from '../calc/InlineQuantity';

// Inline markdown used by every text-like block:
//   **bold**  *italic*  `code`  ~~strike~~  ==highlight==  $math$
//   [[Page title]]  [[Page title|alias]]  ((blockId))  @[label](sourceId)  #tag  {{quantity}}  https://url

export type Seg =
  | { t: 'text'; s: string; rs: number }
  | { t: 'b' | 'i' | 'code' | 's' | 'mark'; s: string; rs: number; start: number; end: number }
  | { t: 'math'; s: string; start: number; end: number }
  | { t: 'link'; title: string; alias?: string; start: number; end: number }
  | { t: 'bref'; id: string; start: number; end: number }
  | { t: 'cite'; label: string; id: string; start: number; end: number }
  | { t: 'tag'; s: string; start: number; end: number }
  | { t: 'qty'; s: string; start: number; end: number }
  | { t: 'url'; s: string; start: number; end: number };

const RULES: { re: RegExp; make: (m: RegExpExecArray, start: number) => Seg }[] = [
  { re: /\$([^$\n]+?)\$/y, make: (m, i) => ({ t: 'math', s: m[1], start: i, end: i + m[0].length }) },
  { re: /\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/y, make: (m, i) => ({ t: 'link', title: m[1].trim(), alias: m[2]?.trim(), start: i, end: i + m[0].length }) },
  { re: /\(\(([a-z0-9]{6,})\)\)/y, make: (m, i) => ({ t: 'bref', id: m[1], start: i, end: i + m[0].length }) },
  { re: /@\[([^\]\n]+)\]\(([a-z0-9]+)\)/y, make: (m, i) => ({ t: 'cite', label: m[1], id: m[2], start: i, end: i + m[0].length }) },
  { re: /\{\{([^}\n]+)\}\}/y, make: (m, i) => ({ t: 'qty', s: m[1].trim(), start: i, end: i + m[0].length }) },
  { re: /`([^`\n]+)`/y, make: (m, i) => ({ t: 'code', s: m[1], rs: i + 1, start: i, end: i + m[0].length }) },
  { re: /\*\*([^*\n]+)\*\*/y, make: (m, i) => ({ t: 'b', s: m[1], rs: i + 2, start: i, end: i + m[0].length }) },
  { re: /~~([^~\n]+)~~/y, make: (m, i) => ({ t: 's', s: m[1], rs: i + 2, start: i, end: i + m[0].length }) },
  { re: /==([^=\n]+)==/y, make: (m, i) => ({ t: 'mark', s: m[1], rs: i + 2, start: i, end: i + m[0].length }) },
  { re: /(?<![\w*])\*([^*\n]+)\*(?!\w)/y, make: (m, i) => ({ t: 'i', s: m[1], rs: i + 1, start: i, end: i + m[0].length }) },
  { re: /(?<![\w])_([^_\n]+)_(?![\w])/y, make: (m, i) => ({ t: 'i', s: m[1], rs: i + 1, start: i, end: i + m[0].length }) },
  { re: /(?<![\w&/])#([A-Za-z][\w\-/]*)/y, make: (m, i) => ({ t: 'tag', s: m[1], start: i, end: i + m[0].length }) },
  { re: /https?:\/\/[^\s)]+/y, make: (m, i) => ({ t: 'url', s: m[0], start: i, end: i + m[0].length }) }
];
const TRIGGERS = new Set(['$', '[', '(', '@', '{', '`', '*', '~', '=', '_', '#', 'h']);

export function parseInline(src: string): Seg[] {
  const out: Seg[] = [];
  let buf = '', bufStart = 0, i = 0;
  const flush = () => { if (buf) out.push({ t: 'text', s: buf, rs: bufStart }); buf = ''; };
  while (i < src.length) {
    const ch = src[i];
    let hit: Seg | null = null;
    if (TRIGGERS.has(ch)) {
      for (const r of RULES) {
        r.re.lastIndex = i;
        const m = r.re.exec(src);
        if (m && m.index === i) { hit = r.make(m, i); break; }
      }
    }
    if (hit) {
      flush();
      out.push(hit);
      i = (hit as any).end;
      bufStart = i;
    } else {
      if (!buf) bufStart = i;
      buf += ch;
      i++;
    }
  }
  flush();
  return out;
}

/** Plain text (for search, outline, exports). */
export function inlineToText(src: string): string {
  return parseInline(src)
    .map((s) => {
      switch (s.t) {
        case 'text': case 'b': case 'i': case 'code': case 's': case 'mark': return s.s;
        case 'math': return s.s;
        case 'link': return s.alias ?? s.title;
        case 'cite': return s.label;
        case 'tag': return '#' + s.s;
        case 'qty': return s.s;
        case 'url': return s.s;
        case 'bref': return '';
      }
    })
    .join('');
}

export function extractLinks(src: string): string[] {
  return parseInline(src).filter((s): s is Extract<Seg, { t: 'link' }> => s.t === 'link').map((s) => s.title);
}
export function extractTags(src: string): string[] {
  return parseInline(src).filter((s): s is Extract<Seg, { t: 'tag' }> => s.t === 'tag').map((s) => s.s.toLowerCase());
}

const mathCache = new Map<string, string>();
/** KaTeX HTML plus a visually hidden MathML copy, which screen readers announce. */
export function renderMath(tex: string, display = false): string {
  const k = (display ? 'D' : 'I') + tex;
  let h = mathCache.get(k);
  if (h == null) {
    try {
      h = katex.renderToString(tex, { throwOnError: false, displayMode: display, strict: 'ignore', output: 'htmlAndMathml' });
    } catch {
      h = `<span class="math-err">${tex}</span>`;
    }
    if (mathCache.size > 2000) mathCache.clear();
    mathCache.set(k, h);
  }
  return h;
}

export function Math({ tex, display = false, className = '' }: { tex: string; display?: boolean; className?: string }) {
  return <span className={'math ' + className} dangerouslySetInnerHTML={{ __html: renderMath(tex, display) }} />;
}

function PageLink({ title, alias, rs, re }: { title: string; alias?: string; rs: number; re: number }) {
  const page = useStore((s) => findPageByTitle(title, s));
  return (
    <a
      className={'ilink' + (page ? '' : ' missing')}
      data-atom={`${rs}:${re}`}
      data-page={page?.id}
      href="#"
      title={page ? `Open ${page.title}` : `Create “${title}”`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (page) openPage(page.id);
        else {
          const cur = currentPageId();
          const nb = cur ? useStore.getState().pages[cur].notebookId : systemNotebook('scratch').id;
          createPage({ notebookId: nb, title, open: true });
        }
      }}
    >
      {alias ?? title}
    </a>
  );
}

function BlockRef({ id, rs, re }: { id: string; rs: number; re: number }) {
  const pages = useStore((s) => s.pages);
  const hit = useMemo(() => findBlock(id), [pages, id]); // eslint-disable-line
  if (!hit) return <span className="bref missing" data-atom={`${rs}:${re}`}>missing block</span>;
  let label = '';
  if (hit.block.type === 'equation') {
    const n = hit.page.blocks.filter((b) => b.type === 'equation' && b.data.numbered).findIndex((b) => b.id === id);
    label = n >= 0 ? `Eq. ${n + 1}` : 'Equation';
  } else if (hit.block.type === 'section') label = '§ ' + hit.block.data.title;
  else label = (inlineToText(hit.block.data.text ?? hit.block.data.caption ?? hit.block.data.title ?? '') || hit.block.type).slice(0, 60);
  return (
    <a
      className="bref"
      href="#"
      data-atom={`${rs}:${re}`}
      data-page={hit.page.id}
      data-block={id}
      title={`In ${hit.page.title || 'Untitled'}`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); openPage(hit.page.id, id); }}
    >
      {label}
    </a>
  );
}

function renderSeg(s: Seg, k: number, pageId?: string): ReactNode {
  switch (s.t) {
    case 'text': return <span key={k} data-rs={s.rs}>{s.s}</span>;
    case 'b': return <strong key={k} data-rs={s.rs}>{s.s}</strong>;
    case 'i': return <em key={k} data-rs={s.rs}>{s.s}</em>;
    case 's': return <s key={k} data-rs={s.rs}>{s.s}</s>;
    case 'mark': return <mark key={k} data-rs={s.rs}>{s.s}</mark>;
    case 'code': return <code key={k} className="icode" data-rs={s.rs}>{s.s}</code>;
    case 'math': return <span key={k} data-atom={`${s.start}:${s.end}`} className="imath" dangerouslySetInnerHTML={{ __html: renderMath(s.s) }} />;
    case 'link': return <PageLink key={k} title={s.title} alias={s.alias} rs={s.start} re={s.end} />;
    case 'bref': return <BlockRef key={k} id={s.id} rs={s.start} re={s.end} />;
    case 'cite': return <span key={k} data-atom={`${s.start}:${s.end}`}><SourceChip sourceId={s.id} label={s.label} /></span>;
    case 'tag': return (
      <a key={k} href="#" className="itag" data-atom={`${s.start}:${s.end}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setUI({ searchOpen: true, searchQuery: '#' + s.s }); }}>
        #{s.s}
      </a>
    );
    case 'qty': return <span key={k} data-atom={`${s.start}:${s.end}`}><InlineQuantity expr={s.s} pageId={pageId} /></span>;
    case 'url': return (
      <a key={k} href={s.s} target="_blank" rel="noreferrer" className="iurl" data-atom={`${s.start}:${s.end}`} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        {s.s.replace(/^https?:\/\//, '').slice(0, 48)}
      </a>
    );
  }
}

/** Render inline markdown as React. */
export const Inline = memo(function Inline({ text, pageId }: { text: string; pageId?: string }) {
  const segs = parseInline(text);
  return <Fragment>{segs.map((s, i) => renderSeg(s, i, pageId))}</Fragment>;
});

/** Map a click inside rendered inline text back to a raw-text caret offset. */
export function rawOffsetFromPoint(container: HTMLElement, x: number, y: number, rawLen: number): number {
  let node: Node | null = null, off = 0;
  const d = document as any;
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    if (p) { node = p.offsetNode; off = p.offset; }
  } else if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    if (r) { node = r.startContainer; off = r.startOffset; }
  }
  if (!node || !container.contains(node)) return rawLen;
  let el: HTMLElement | null = node.nodeType === 3 ? node.parentElement : (node as HTMLElement);
  while (el && el !== container) {
    if (el.dataset.atom) return Number(el.dataset.atom.split(':')[1]);
    if (el.dataset.rs != null) return Number(el.dataset.rs) + (node.nodeType === 3 ? off : 0);
    el = el.parentElement;
  }
  return rawLen;
}

// ------------------------------------------------------------------ symbol typing

export const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', chi: 'χ',
  psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ',
  Psi: 'Ψ', Omega: 'Ω', deg: '°', pm: '±', ohm: 'Ω', micro: 'µ', approx: '≈', neq: '≠', le: '≤', ge: '≥', leq: '≤', geq: '≥',
  inf: '∞', infty: '∞', sqrt: '√', sum: '∑', int: '∫', partial: '∂', nabla: '∇', times: '×', cdot: '·', div: '÷',
  to: '→', rarr: '→', larr: '←', implies: '⇒', iff: '⇔', degC: '°C', degF: '°F', perp: '⊥', parallel: '∥',
  angle: '∠', diameter: '⌀', dia: '⌀', check: '✓', cross: '✗', half: '½', quarter: '¼', sq: '²', cube: '³', prop: '∝',
  in: '∈', subset: '⊂', forall: '∀', exists: '∃', therefore: '∴', because: '∵'
};

/** If text just before caret is "\name", return replacement info. */
export function symbolBeforeCaret(text: string, caret: number): { start: number; sym: string } | null {
  const m = /\\([A-Za-z]+)$/.exec(text.slice(0, caret));
  if (!m) return null;
  const sym = SYMBOLS[m[1]];
  if (!sym) return null;
  // Not inside $math$
  const before = text.slice(0, m.index);
  if ((before.match(/\$/g)?.length ?? 0) % 2 === 1) return null;
  return { start: m.index, sym };
}
