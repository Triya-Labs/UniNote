// HTML → Markdown, for Word imports (through mammoth) and for text pasted from other apps.

/** Line breaks inside a paragraph: a space in a Word import, a real line break when pasting. */
let br = ' ';

const mdEscapeCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

/** Elements whose text is never part of the content. */
const SKIP = /^(style|script|meta|link|title|head|template|button)$/i;
const BLOCKY = 'p,div,ul,ol,table,h1,h2,h3,h4,h5,h6,pre,blockquote,hr,section,article';

/** The TeX behind rendered maths (KaTeX, Wikipedia), which otherwise reads as every symbol twice. */
function texOf(el: Element): string | null {
  const tag = el.tagName.toLowerCase();
  if (tag !== 'math' && !(tag === 'span' && /\b(katex|mwe-math-element)\b/.test(el.className))) return null;
  const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
  return tex ? tex.replace(/\s+/g, ' ') : null;
}

/** Bold and italic given by the element's own style, as editors that style spans do (Google Docs). */
function styled(el: Element, t: string): string {
  const st = el.getAttribute('style') ?? '';
  if (!st || !t.trim()) return t;
  let x = t.trim();
  if (/font-style:\s*italic/i.test(st)) x = `*${x}*`;
  if (/font-weight:\s*(bold|[6-9]00)/i.test(st)) x = `**${x}**`;
  return (/^\s/.test(t) ? ' ' : '') + x + (/\s$/.test(t) ? ' ' : '');
}

/** Inline HTML → Markdown inline markup. */
function inlineMd(node: Node): string {
  if (node.nodeType === 3) return (node.textContent ?? '').replace(/\s+/g, ' ');
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  if (SKIP.test(el.tagName)) return '';
  const tex = texOf(el);
  if (tex) return `$${tex}$`;
  const inner = () => Array.from(el.childNodes).map(inlineMd).join('');
  switch (el.tagName.toLowerCase()) {
    case 'strong': case 'b': {
      const t = inner();
      if (/font-weight:\s*(normal|400)/i.test(el.getAttribute('style') ?? '')) return t;
      return t.trim() ? `**${t.trim()}**` + (t.endsWith(' ') ? ' ' : '') : t;
    }
    case 'em': case 'i': { const t = inner(); return t.trim() ? `*${t.trim()}*` + (t.endsWith(' ') ? ' ' : '') : t; }
    case 'code': return '`' + (el.textContent ?? '') + '`';
    case 'del': case 's': case 'strike': { const t = inner(); return t.trim() ? `~~${t.trim()}~~` : t; }
    case 'br': return br;
    case 'span': return styled(el, inner());
    case 'input': return el.getAttribute('type') === 'checkbox' ? (el.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
    case 'img': { const src = el.getAttribute('src') ?? ''; return src ? `![${el.getAttribute('alt') ?? ''}](${src})` : ''; }
    case 'a': { const href = el.getAttribute('href') ?? ''; const t = inner(); return href && !href.startsWith('#') ? `[${t || href}](${href})` : t; }
    case 'sup': return `^${inner()}`;
    case 'sub': return `_${inner()}`;
    default: return inner();
  }
}

/** A list (nested lists indent by two spaces, which the Markdown importer reads as one indent level). */
function listMd(el: Element, out: string[], depth: number) {
  const ordered = el.tagName.toLowerCase() === 'ol';
  let i = 0;
  for (const li of Array.from(el.children)) {
    // Some editors nest a list directly in its parent list rather than in an item.
    if (/^(ul|ol)$/i.test(li.tagName)) { listMd(li, out, depth + 1); continue; }
    if (li.tagName.toLowerCase() !== 'li') continue;
    const nested = Array.from(li.children).filter((c) => /^(ul|ol)$/i.test(c.tagName));
    const own = Array.from(li.childNodes).filter((c) => !nested.includes(c as Element)).map(inlineMd).join('');
    out.push(`${'  '.repeat(depth)}${ordered ? `${++i}.` : '-'} ${oneLine(own)}\n`);
    for (const sub of nested) listMd(sub, out, depth + 1);
  }
  if (!depth) out.push('\n');
}

/** Block-level HTML → Markdown. Tables become pipe tables; images stay on their own line. */
function blocksMd(parent: Node, out: string[], depth = 0) {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 3) { const t = (node.textContent ?? '').trim(); if (t) out.push(t + '\n\n'); continue; }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (SKIP.test(tag)) continue;
    const hm = /^h([1-6])$/.exec(tag);
    if (hm) { out.push('#'.repeat(Number(hm[1])) + ' ' + oneLine(inlineMd(el)) + '\n\n'); continue; }
    switch (tag) {
      case 'p': {
        const imgs = Array.from(el.querySelectorAll('img'));
        const text = inlineMd(el).trim();
        // A paragraph that is only images: one image per line so each becomes an image block.
        if (imgs.length && !text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim()) { for (const im of imgs) out.push(inlineMd(im) + '\n\n'); }
        else if (text) out.push(text + '\n\n');
        break;
      }
      case 'ul': case 'ol': listMd(el, out, depth); break;
      case 'table': {
        const rows = Array.from(el.querySelectorAll('tr')).filter((tr) => tr.closest('table') === el);
        if (!rows.length) break;
        const cells = (tr: Element) => Array.from(tr.children).filter((c) => /^(td|th)$/i.test(c.tagName)).map((c) => mdEscapeCell(Array.from(c.childNodes).map((x) => (x.nodeType === 1 && /^(p|div|h[1-6])$/i.test((x as Element).tagName) ? inlineMd(x) + ' ' : inlineMd(x))).join('')));
        const matrix = rows.map(cells);
        const width = Math.max(...matrix.map((r) => r.length));
        const pad = (r: string[]) => [...r, ...Array(width - r.length).fill('')];
        const [head, ...body] = matrix.map(pad);
        out.push(`| ${head.map((c) => c || ' ').join(' | ')} |\n| ${head.map(() => '---').join(' | ')} |\n`);
        for (const r of body) out.push(`| ${r.map((c) => c || ' ').join(' | ')} |\n`);
        out.push('\n');
        break;
      }
      case 'pre': {
        const copy = el.cloneNode(true) as Element;
        copy.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
        out.push('```\n' + (copy.textContent ?? '').replace(/\n$/, '') + '\n```\n\n');
        break;
      }
      case 'blockquote': { const inner: string[] = []; blocksMd(el, inner); out.push(inner.join('').trim().split('\n').map((l) => '> ' + l).join('\n') + '\n\n'); break; }
      case 'hr': out.push('---\n\n'); break;
      case 'img': out.push(inlineMd(el) + '\n\n'); break;
      default: {
        // A container, or a wrapper that is inline in name only (the <b> Google Docs puts around a whole copy).
        if (el.querySelector(BLOCKY)) { blocksMd(el, out, depth); break; }
        const t = inlineMd(el).trim();
        if (t) out.push(t + '\n\n');
      }
    }
  }
}

export function htmlToMarkdown(root: Node, opts: { keepBreaks?: boolean } = {}): string {
  br = opts.keepBreaks ? '\n' : ' ';
  const out: string[] = [];
  blocksMd(root, out);
  return out.join('').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
