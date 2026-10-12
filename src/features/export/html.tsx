// "A file that carries itself": pages rendered by their own block components, then frozen into one
// offline HTML file with inlined CSS, KaTeX fonts and images, working links between exported pages and
// calculations with expandable working (<details>), and no scripts.
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import type { Block, ID, Notebook, Page, Revision } from '../../types';
import { useStore, getRevisions } from '../../store';
import { kindName } from '../../kinds';
import { isoDate, isoDateTime } from '../../util/dates';
import { escapeHtml } from '../../util/misc';
import { StaticBlock, numbering } from '../print/StaticBlocks';
import { pageReferences, refListTitle } from '../print/references';
import { ReferenceList, RevisionTable, StatusStamp, revisionRows } from '../print/sheet';
import { blobToDataUrl } from './files';
import { svgToString } from '../ink/render';
import '../print/print.css';
import './export.css';

// ------------------------------------------------------------------ the document

function ExportPage({ page, nb, revisions, single }: { page: Page; nb?: Notebook; revisions: Revision[]; single: boolean }) {
  const { eq, list } = numbering(page.blocks);
  const plain: Page = { ...page, showWorking: false };
  const working: Page = { ...page, showWorking: true };
  const refs = pageReferences(page);
  const rows = revisionRows(page, revisions);
  const fields = Object.entries(page.header).filter(([, v]) => v);
  return (
    <article className="ux-page" id={'p-' + page.id} data-ux-title={page.title}>
      <header className="ux-head">
        <div className="ux-kicker">{kindName(page.kind)}{nb && !nb.system ? ` · ${nb.icon} ${nb.title}` : ''}</div>
        <div className="ux-titlerow">
          {single ? <h1 className="ux-title">{page.title || 'Untitled'}</h1> : <h2 className="ux-title">{page.title || 'Untitled'}</h2>}
          {page.statusLog.length > 0 && <StatusStamp page={page} big />}
        </div>
        {fields.length > 0 && (
          <div className="ux-fields">
            {fields.map(([k, v]) => <div key={k} className="ux-field"><span className="tbk-label">{k}</span><span>{v}</span></div>)}
          </div>
        )}
        {page.tags.length > 0 && <div className="ux-tags">{page.tags.map((t) => <span key={t}>#{t}</span>)}</div>}
      </header>
      <div className="ux-blocks sb-list">
        {page.blocks.map((b: Block, i) => {
          const ctx = { index: i, equationNumbers: eq, listNumber: list.get(b.id) };
          if (b.type === 'calc') {
            return (
              <div key={b.id} id={'b-' + b.id} className="sb-block ux-calc" data-type={b.type}>
                <div className="ux-calc-main"><StaticBlock block={b} page={plain} ctx={ctx} /></div>
                <details className="ux-working" data-ux-working>
                  <summary>Show the working</summary>
                  <div className="ux-calc-work"><StaticBlock block={b} page={working} ctx={ctx} /></div>
                </details>
              </div>
            );
          }
          return (
            <div key={b.id} id={'b-' + b.id} className={'sb-block' + (b.type === 'section' ? ' ux-section' : '')} data-type={b.type}>
              <StaticBlock block={b} page={page} ctx={ctx} />
            </div>
          );
        })}
      </div>
      <ReferenceList refs={refs} title={refListTitle(page)} />
      {page.statusLog.length > 0 && <div className="ux-revs"><RevisionTable rows={rows} /></div>}
      <footer className="ux-pagefoot">Rev {page.rev} · created {isoDate(page.createdAt)} · last edited {isoDateTime(page.updatedAt)}</footer>
    </article>
  );
}

function ExportDoc({ pages, nb, revs, title }: { pages: Page[]; nb?: Notebook; revs: Map<ID, Revision[]>; title: string }) {
  const single = pages.length === 1;
  const nbs = useStore.getState().notebooks;
  return (
    <div className="ux-doc">
      {!single && (
        <header className="ux-cover">
          <div className="ux-kicker">Notebook</div>
          <h1 className="ux-title">{nb ? `${nb.icon} ${nb.title}` : title}</h1>
          <nav className="ux-toc" aria-label="Contents">
            <ol>
              {pages.map((p) => <li key={p.id}><a href={'#p-' + p.id}>{p.title || 'Untitled'}</a><span className="ux-toc-kind">{kindName(p.kind)}</span></li>)}
            </ol>
          </nav>
        </header>
      )}
      {pages.map((p) => <ExportPage key={p.id} page={p} nb={nbs[p.notebookId]} revisions={revs.get(p.id) ?? []} single={single} />)}
      <footer className="ux-foot">Exported from UniNote on {isoDateTime(Date.now())}. This file carries itself: it opens in any browser, offline, with no scripts.</footer>
    </div>
  );
}

// ------------------------------------------------------------------ rendering & freezing

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

/** Render a React node off-screen with the app's styles, let it settle, then run `fn` on the live DOM. */
export async function withRendered<T>(node: ReactNode, width: number, fn: (host: HTMLElement) => Promise<T>): Promise<T> {
  const host = document.createElement('div');
  host.className = 'ux-host';
  host.setAttribute('data-theme', 'paper');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;opacity:0;pointer-events:none;z-index:-5;`;
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(node));
    await frames();
    await settle(250);
    await Promise.all([...host.querySelectorAll('img')].map((img) => (img.complete ? null : img.decode().catch(() => null))));
    await document.fonts?.ready;
    await frames();
    return await fn(host);
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Render a React node off-screen and freeze it into static HTML + the CSS it needs. */
export function renderFrozen(node: ReactNode, width = 860): Promise<{ html: string; css: string; height: number; width: number }> {
  return withRendered(node, width, async (host) => {
    await freeze(host);
    const css = await collectCss(host);
    const rect = host.getBoundingClientRect();
    return { html: host.innerHTML, css, height: Math.ceil(rect.height), width: Math.ceil(rect.width) };
  });
}

/** Sketches and diagrams as standalone SVG files, keyed "sketch-<blockId>.svg" / "diagram-<blockId>.svg". */
export async function renderDrawingSvgs(pages: Page[]): Promise<Map<string, string>> {
  const targets = pages.flatMap((p) => p.blocks.filter((b) => b.type === 'sketch' || b.type === 'diagram').map((b) => ({ p, b })));
  const out = new Map<string, string>();
  if (!targets.length) return out;
  const empty = new Map<ID, number>();
  return withRendered(
    <div>{targets.map(({ p, b }) => <div key={b.id} data-svgb={b.id} data-t={b.type} className="sb-block"><StaticBlock block={b} page={p} ctx={{ index: 0, equationNumbers: empty }} /></div>)}</div>,
    760,
    async (host) => {
      host.querySelectorAll<HTMLElement>('[data-svgb]').forEach((el) => {
        const svgs = [...el.querySelectorAll('svg')].filter((s) => !s.classList.contains('lucide') && !s.closest('svg:not(:scope)'));
        const best = svgs.map((s) => ({ s, a: s.getBoundingClientRect().width * s.getBoundingClientRect().height })).sort((x, y) => y.a - x.a)[0]?.s;
        if (!best) return;
        try {
          const vb = best.viewBox?.baseVal;
          const r = best.getBoundingClientRect();
          const svg = svgToString(best, { width: vb?.width || r.width, height: vb?.height || r.height, background: '#ffffff' });
          out.set(`${el.dataset.t}-${el.dataset.svgb}.svg`, svg);
        } catch (e) { console.warn('svg export failed', e); }
      });
      return out;
    }
  );
}

/** Turn live widgets into static markup in place. */
async function freeze(host: HTMLElement) {
  // Calculation working identical to the result → drop the <details>.
  host.querySelectorAll<HTMLDetailsElement>('details[data-ux-working]').forEach((d) => {
    const main = d.parentElement?.querySelector('.ux-calc-main');
    const work = d.querySelector('.ux-calc-work');
    if (main && work && (main.innerHTML === work.innerHTML || main.textContent === work.textContent)) d.remove();
  });
  // Canvases → images
  host.querySelectorAll('canvas').forEach((c) => {
    try {
      const img = document.createElement('img');
      img.src = c.toDataURL('image/png');
      img.width = c.clientWidth || c.width;
      img.height = c.clientHeight || c.height;
      img.className = c.className;
      img.style.cssText = c.style.cssText;
      c.replaceWith(img);
    } catch { /* tainted */ }
  });
  // Images (incl. SVG <image>) → data URIs
  const toData = async (u: string) => {
    if (!u || u.startsWith('data:')) return u;
    try {
      const r = await fetch(u);
      return await blobToDataUrl(await r.blob());
    } catch { return u; }
  };
  await Promise.all([...host.querySelectorAll('img')].map(async (img) => {
    const src = img.currentSrc || img.src;
    if (src) img.setAttribute('src', await toData(src));
    img.removeAttribute('srcset');
    img.removeAttribute('loading');
  }));
  await Promise.all([...host.querySelectorAll('image')].map(async (im) => {
    const h = im.getAttribute('href') ?? im.getAttribute('xlink:href');
    if (h) im.setAttribute('href', await toData(new URL(h, location.href).href));
  }));
  // Form controls → text
  host.querySelectorAll('input').forEach((i) => {
    const span = document.createElement('span');
    span.className = 'ux-input ' + i.className;
    if (i.type === 'checkbox' || i.type === 'radio') span.textContent = i.checked ? '☑' : '☐';
    else if (i.type === 'file' || i.type === 'hidden' || i.type === 'range') { i.remove(); return; }
    else span.textContent = i.value || '';
    i.replaceWith(span);
  });
  host.querySelectorAll('textarea').forEach((t) => {
    const div = document.createElement('div');
    div.className = 'ux-textarea ' + t.className;
    div.textContent = t.value;
    t.replaceWith(div);
  });
  host.querySelectorAll('select').forEach((s) => {
    const span = document.createElement('span');
    span.className = 'ux-input ' + s.className;
    span.textContent = s.selectedOptions[0]?.textContent ?? '';
    s.replaceWith(span);
  });
  host.querySelectorAll('button').forEach((b) => {
    const span = document.createElement('span');
    for (const a of Array.from(b.attributes)) if (['class', 'title', 'style', 'aria-label'].includes(a.name)) span.setAttribute(a.name, a.value);
    span.classList.add('ux-btn');
    span.append(...Array.from(b.childNodes));
    b.replaceWith(span);
  });
  // Links: between exported pages → anchors; app-only links → text.
  const titles = new Map<string, string>();
  host.querySelectorAll<HTMLElement>('[data-ux-title]').forEach((a) => titles.set((a.dataset.uxTitle ?? '').trim().toLowerCase(), a.id));
  host.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    if (/^(https?:|mailto:)/.test(href)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); return; }
    if (href.startsWith('#p-') || href.startsWith('#b-')) return;
    let target: string | undefined;
    // Prefer the page id the editor resolved (duplicate or renamed titles would otherwise link to the wrong page).
    const pid = (a as HTMLElement).dataset.page;
    const bid = (a as HTMLElement).dataset.block;
    if (pid && host.querySelector('#p-' + CSS.escape(pid))) target = bid && host.querySelector('#b-' + CSS.escape(bid)) ? 'b-' + bid : 'p-' + pid;
    else if (a.classList.contains('ilink')) target = titles.get((a.getAttribute('title') ?? '').replace(/^Open\s+/, '').trim().toLowerCase()) ?? titles.get((a.textContent ?? '').trim().toLowerCase());
    else if (a.classList.contains('bref')) target = titles.get((a.getAttribute('title') ?? '').replace(/^In\s+/, '').trim().toLowerCase());
    if (target) { a.setAttribute('href', '#' + target); a.removeAttribute('data-atom'); return; }
    const span = document.createElement('span');
    span.className = a.className + (a.classList.contains('ilink') ? ' ux-offlink' : '');
    if (a.title) span.title = a.classList.contains('ilink') ? 'Page not included in this export' : a.title;
    span.append(...Array.from(a.childNodes));
    a.replaceWith(span);
  });
  host.querySelectorAll('[contenteditable]').forEach((e) => e.removeAttribute('contenteditable'));
  host.querySelectorAll('[draggable]').forEach((e) => e.removeAttribute('draggable'));
  host.querySelectorAll('[tabindex]').forEach((e) => e.removeAttribute('tabindex'));
}

// ------------------------------------------------------------------ CSS

const KATEX_FONTS = /^KaTeX_(Main|Math|Size[1-4]|AMS)$/;

function splitSelectors(sel: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

const PSEUDO = /::?(?:hover|focus-visible|focus-within|focus|active|visited|link|before|after|placeholder|first-line|first-letter|selection|marker|backdrop|checked|disabled|enabled|empty|target|placeholder-shown|-webkit-[\w-]+|-moz-[\w-]+)(?:\([^)]*\))?/g;

function keepSelector(sel: string, root: Element): boolean {
  for (const part of splitSelectors(sel)) {
    if (part.includes('pv-')) continue; // print-preview chrome
    if (/(^|[\s>+~(,])(html|body|:root)\b|\[data-theme|\[data-field|\[data-motion/.test(part)) return true;
    const stripped = part.replace(PSEUDO, '').replace(/\s*([>+~])\s*$/, '').trim() || '*';
    try {
      if (root.matches(stripped) || root.querySelector(stripped)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

async function fontFace(rule: CSSFontFaceRule, base: string): Promise<string | null> {
  const fam = rule.style.getPropertyValue('font-family').replace(/["']/g, '').trim();
  if (!KATEX_FONTS.test(fam)) return null;
  const src = rule.style.getPropertyValue('src');
  const m = /url\(["']?([^"')]+\.woff2)["']?\)/.exec(src);
  if (!m) return null;
  try {
    const r = await fetch(new URL(m[1], base).href);
    if (!r.ok) return null;
    const data = await blobToDataUrl(new Blob([await r.arrayBuffer()], { type: 'font/woff2' }));
    return `@font-face{font-family:${fam};src:url(${data}) format("woff2");font-weight:${rule.style.getPropertyValue('font-weight') || 'normal'};font-style:${rule.style.getPropertyValue('font-style') || 'normal'};font-display:block}`;
  } catch {
    return null;
  }
}

/** The app's CSS, pruned to rules that match the rendered document, with KaTeX fonts inlined. */
export async function collectCss(root: Element): Promise<string> {
  const out: string[] = [];
  const fonts: Promise<string | null>[] = [];
  const hasMath = !!root.querySelector('.katex');
  const walk = (rules: CSSRuleList, base: string, sink: string[]) => {
    for (const r of Array.from(rules)) {
      if (r instanceof CSSStyleRule) {
        if (keepSelector(r.selectorText, root)) sink.push(r.cssText);
      } else if (r instanceof CSSMediaRule) {
        const inner: string[] = [];
        walk(r.cssRules, base, inner);
        if (inner.length) sink.push(`@media ${r.conditionText}{${inner.join('\n')}}`);
      } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
        const inner: string[] = [];
        walk(r.cssRules, base, inner);
        if (inner.length) sink.push(`@supports ${r.conditionText}{${inner.join('\n')}}`);
      } else if (r instanceof CSSFontFaceRule) {
        if (hasMath) fonts.push(fontFace(r, base));
      } else if (typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule) {
        walk(r.cssRules, base, sink);
      } else if ((r as any).constructor?.name === 'CSSPropertyRule') {
        sink.push(r.cssText);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    walk(rules, sheet.href ?? location.href, out);
  }
  const ff = (await Promise.all(fonts)).filter(Boolean) as string[];
  return [...new Set(ff)].join('\n') + '\n' + out.join('\n');
}

// ------------------------------------------------------------------ file

function template(title: string, css: string, body: string) {
  return `<!doctype html>
<html lang="en" data-theme="paper">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="UniNote">
<title>${escapeHtml(title)}</title>
<style>
${css}
</style>
</head>
<body class="ux-body">
${body}
</body>
</html>
`;
}

/** One self-contained HTML document for one or more pages. */
export async function buildOfflineHtml(pages: Page[], opts: { title?: string; notebook?: Notebook } = {}): Promise<string> {
  const revs = new Map<ID, Revision[]>();
  await Promise.all(pages.map(async (p) => revs.set(p.id, await getRevisions(p.id))));
  const title = opts.title ?? (pages.length === 1 ? pages[0].title || 'Untitled' : opts.notebook?.title ?? 'UniNote export');
  const { html, css } = await renderFrozen(<ExportDoc pages={pages} nb={opts.notebook} revs={revs} title={title} />);
  return template(title, css, html);
}

/** A single block as frozen HTML + CSS (for "Copy as rich content / image"). */
export async function renderBlockFrozen(page: Page, blockId: ID, width = 720) {
  const b = page.blocks.find((x) => x.id === blockId);
  if (!b) return null;
  const { eq, list } = numbering(page.blocks);
  return renderFrozen(
    <div className="ux-clip" data-theme="paper">
      <div className="sb-block" data-type={b.type}>
        <StaticBlock block={b} page={page} ctx={{ index: page.blocks.indexOf(b), equationNumbers: eq, listNumber: list.get(b.id) }} />
      </div>
    </div>,
    width
  );
}
