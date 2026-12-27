// Markdown out (with attachments) and Markdown / plain text in.
import type { Block, CalloutType, FileRec, ID, Page, TextVariant } from '../../types';
import { pageToMarkdown, blockToMarkdown } from '../../editor/markdown';
import { makeBlock } from '../../blocks/defaults';
import { uid } from '../../util/id';
import { blockFileIds, fileExt } from './files';

/**
 * Page as Markdown; attachment links point at `<prefix><fileId>.<ext>` (original files) or `<prefix><kind>-<blockId>.svg`
 * (drawings, when `svgs` holds them). Links that block exporters wrote as "attachments/…" are rewritten to match.
 */
export function pageMarkdownWithAssets(page: Page, files: Map<ID, FileRec>, prefix = 'attachments/', svgs?: Map<string, string>): string {
  const head = pageToMarkdown({ ...page, blocks: [] }).replace(/\n+$/, '\n\n');
  const parts = page.blocks.map((b) => {
    let md = blockToMarkdown(b, page);
    const ids = blockFileIds(b).filter((id) => files.has(id));
    const used = new Set<ID>();
    md = md.replace(/\]\((attachments\/[^)\s]*)\)/g, (m, target: string) => {
      const name = target.slice('attachments/'.length);
      const drawing = /^(sketch|diagram)-/.test(name);
      if (drawing) return svgs?.has(name) ? `](${prefix}${name})` : m;
      const id = ids.find((x) => target.includes(x)) ?? (ids.length === 1 ? ids[0] : undefined);
      if (!id) return m;
      used.add(id);
      return `](${prefix}${id}.${fileExt(files.get(id)!)})`;
    });
    for (const id of ids) {
      if (used.has(id)) continue;
      const f = files.get(id)!;
      const path = `${prefix}${id}.${fileExt(f)}`;
      if (md.includes(id)) md = md.replace(new RegExp(`\\]\\(([^)\\s]*?)${id}[^)\\s]*\\)`, 'g'), `](${path})`);
      if (!md.includes(path)) {
        const label = (b.data?.caption || f.name || 'attachment').replace(/[[\]]/g, '');
        const link = `${f.mime.startsWith('image/') ? '!' : ''}[${label}](${path})`;
        md = md.startsWith('<!--') || !md.trim() ? link : `${md}\n\n${link}`;
      }
    }
    return md;
  });
  return head + parts.filter((x) => x.trim()).join('\n\n') + '\n';
}

// ------------------------------------------------------------------ import

export interface ParsedMd {
  title?: string;
  tags: string[];
  header: Record<string, string>;
  /** Notebook-defined typed properties ("prop.<key>" in front matter). */
  props?: Record<string, string>;
  kind?: string;
  blocks: Block[];
  /** Relative paths of images/files referenced (for zip imports). */
  assets: { blockId: ID; path: string }[];
  /** Pictures left out of a paste (the clipboard only links to them). */
  skippedImages?: number;
}

const CALLOUT_LABELS: Record<string, CalloutType> = {
  note: 'note', assumption: 'assumption', 'open question': 'question', question: 'question', decision: 'decision',
  warning: 'warning', caution: 'warning', 'to verify': 'verify', verify: 'verify', tip: 'note', important: 'warning'
};

function unquote(v: string) {
  const t = v.trim();
  if (/^".*"$/.test(t)) { try { return JSON.parse(t); } catch { return t.slice(1, -1); } }
  if (/^'.*'$/.test(t)) return t.slice(1, -1);
  return t;
}

/** Convert common Markdown inline syntax into UniNote's inline markup. */
function inlineFromMd(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, t, u) => (t === u ? u : `${t} (${u})`))
    .replace(/\[([^\]]+)\]\(([^)]+\.md)\)/gi, (_m, t) => `[[${t}]]`)
    .replace(/__([^_\n]+)__/g, '**$1**')
    .replace(/<br\s*\/?>/gi, ' ');
}

/** `plain`: paragraphs only. `paste`: a fragment going into an existing page — no front matter or page title is taken out,
 *  line breaks inside paragraphs stay, and pictures and local files (which cannot be reached) are left out. */
export function parseMarkdown(src: string, opts: { plain?: boolean; paste?: boolean } = {}): ParsedMd {
  const out: ParsedMd = { tags: [], header: {}, blocks: [], assets: [] };
  let text = src.replace(/\r\n?/g, '\n').replace(/^﻿/, '');

  if (opts.plain) {
    for (const para of text.split(/\n{2,}/)) {
      const t = para.trim();
      if (t) out.blocks.push(makeBlock('text', { text: t.replace(/\n/g, ' '), variant: 'p' }));
    }
    return out;
  }

  // YAML front matter (simple key: value lines)
  const fm = opts.paste ? null : /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    text = text.slice(fm[0].length);
    for (const line of fm[1].split('\n')) {
      const m = /^\s*("?[^":]+"?)\s*:\s*(.*)$/.exec(line);
      if (!m) continue;
      const key = unquote(m[1]);
      const val = m[2].trim();
      if (key === 'title') out.title = unquote(val);
      else if (key === 'tags') out.tags = val.replace(/^\[|\]$/g, '').split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean);
      else if (key === 'kind') out.kind = unquote(val);
      else if (['status', 'rev', 'created', 'updated'].includes(key)) continue;
      else if (key.startsWith('prop.')) { if (val) (out.props ??= {})[key.slice(5)] = unquote(val); }
      else if (val) out.header[key] = unquote(val);
    }
  }

  const lines = text.split('\n');
  const B = out.blocks;
  let i = 0;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) B.push(makeBlock('text', { text: inlineFromMd(para.join(opts.paste ? '\n' : ' ').trim()), variant: 'p' }));
    para = [];
  };
  const pushText = (t: string, variant: TextVariant, indent = 0) => B.push(makeBlock('text', { text: inlineFromMd(t), variant, ...(indent ? { indent } : {}) }));

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) { flushPara(); i++; continue; }

    // fenced code
    const fence = /^(```+|~~~+)\s*([\w+-]*)/.exec(trimmed);
    if (fence) {
      flushPara();
      const marker = fence[1];
      const lang = fence[2].toLowerCase();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) body.push(lines[i++]);
      i++;
      const code = body.join('\n');
      if (lang === 'calc' || lang === 'uninote-calc') B.push(makeBlock('calc', { source: code }));
      else if (lang === 'math' || lang === 'latex' || lang === 'tex') B.push(makeBlock('equation', { latex: code.trim(), numbered: true }));
      else if (lang === 'chem' || lang === 'chemistry') B.push(makeBlock('chemistry', { text: code.trim() }));
      else B.push(makeBlock('code', { code, language: lang || 'text' }));
      continue;
    }

    // display math $$ … $$
    if (trimmed.startsWith('$$')) {
      flushPara();
      let body = trimmed.slice(2);
      if (body.endsWith('$$') && body.length >= 2) body = body.slice(0, -2);
      else {
        i++;
        const acc: string[] = [body];
        while (i < lines.length && !lines[i].includes('$$')) acc.push(lines[i++]);
        if (i < lines.length) acc.push(lines[i].slice(0, lines[i].indexOf('$$')));
        body = acc.join('\n');
      }
      const label = /\\tag\{([^}]*)\}/.exec(body)?.[1];
      B.push(makeBlock('equation', { latex: body.replace(/\\tag\{[^}]*\}/, '').trim(), numbered: true, ...(label ? { label } : {}) }));
      i++;
      continue;
    }

    // horizontal rule followed by a heading → section
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara();
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const h = /^#{1,3}\s+(.*)$/.exec(lines[j]?.trim() ?? '');
      if (h) { B.push(makeBlock('section', { title: inlineFromMd(h[1]).trim() })); i = j + 1; }
      else { B.push(makeBlock('section', { title: '' })); i++; }
      continue;
    }

    // headings
    const hm = /^(#{1,6})\s+(.*?)\s*#*$/.exec(trimmed);
    if (hm) {
      flushPara();
      const level = hm[1].length;
      if (opts.paste) pushText(hm[2], ('h' + level) as TextVariant);
      else if (level === 1 && !out.title && !B.length) out.title = hm[2];
      else if (level === 1 && out.title && hm[2].trim() === out.title.trim() && !B.length) { /* duplicate title */ }
      else pushText(hm[2], ('h' + Math.min(6, level)) as TextVariant);
      i++;
      continue;
    }

    // checklist group
    if (/^\s*[-*+]\s+\[[ xX]\]\s/.test(line)) {
      flushPara();
      const items: any[] = [];
      while (i < lines.length && /^\s*[-*+]\s+\[[ xX]\]\s/.test(lines[i])) {
        const m = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(lines[i])!;
        let t = m[2];
        const owner = /\s@([\w.-]+)\s*$/.exec(t)?.[1];
        const due = /\b(?:due|📅)\s*(\d{4}-\d{2}-\d{2})/.exec(t)?.[1];
        t = t.replace(/\s+@[\w.-]+\s*$/, '').replace(/\s*(?:due|📅)\s*\d{4}-\d{2}-\d{2}/, '').replace(/\s*\((?:owner|due)[^)]*\)\s*$/i, '');
        items.push({ id: uid(), text: inlineFromMd(t), done: m[1].toLowerCase() === 'x', ...(owner ? { owner } : {}), ...(due ? { due } : {}) });
        i++;
      }
      B.push(makeBlock('checklist', { items }));
      continue;
    }

    // lists
    const lm = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (lm) {
      flushPara();
      const indent = Math.min(4, Math.floor(lm[1].replace(/\t/g, '    ').length / 2));
      pushText(lm[3], /\d/.test(lm[2]) ? 'numbered' : 'bullet', indent);
      i++;
      continue;
    }

    // block quote / callout
    if (trimmed.startsWith('>')) {
      flushPara();
      const acc: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) acc.push(lines[i++].trim().replace(/^>\s?/, ''));
      let body = acc.join('\n').trim();
      // GitHub-style admonition: > [!NOTE]
      const adm = /^\[!(\w+)\]\s*\n?/.exec(body);
      const lab = /^\*\*([^*:]+?)(?:\s*\(closed\))?:\*\*\s*/.exec(body);
      const type = adm ? CALLOUT_LABELS[adm[1].toLowerCase()] : lab ? CALLOUT_LABELS[lab[1].toLowerCase()] : undefined;
      if (type) {
        body = body.slice((adm ?? lab)![0].length);
        B.push(makeBlock('callout', { type, text: inlineFromMd(body.replace(/\n/g, ' ')), ...(lab && /\(closed\)/.test(lab[0]) ? { resolved: true } : {}) }));
      } else {
        const loc = /\n—\s*(.+)$/.exec(body);
        if (loc) body = body.slice(0, loc.index);
        B.push(makeBlock('quote', { text: inlineFromMd(body.replace(/\n/g, ' ')), locator: loc?.[1] ?? '' }));
      }
      continue;
    }

    // tables
    if (trimmed.startsWith('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      flushPara();
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]));
      const cols = head.map((h) => {
        const um = /^(.*?)\s*\[([^\]]+)\]$/.exec(h) ?? /^(.*?)\s*\(([^)]+)\)$/.exec(h);
        const numeric = rows.length > 0 && rows.every((r) => !r[head.indexOf(h)] || /^[-+]?\d[\d.,eE+-]*$/.test(r[head.indexOf(h)]));
        return { id: uid(), name: um ? um[1] : h, type: numeric ? 'number' : 'text', ...(um && numeric ? { unit: um[2] } : {}) };
      });
      B.push(makeBlock('table', {
        columns: cols,
        rows: rows.map((r) => ({ id: uid(), cells: Object.fromEntries(cols.map((c, k) => [c.id, r[k] ?? ''])) }))
      }));
      continue;
    }

    // standalone image
    const img = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(trimmed);
    if (img && opts.paste) { flushPara(); out.skippedImages = (out.skippedImages ?? 0) + 1; i++; continue; }
    if (img) {
      flushPara();
      const b = makeBlock('image', { caption: img[1] });
      B.push(b);
      out.assets.push({ blockId: b.id, path: decodeURI(img[2]) });
      i++;
      continue;
    }
    // standalone link to a local file
    const lnk = /^\[([^\]]+)\]\(((?!https?:)[^)\s]+\.(?!md\b)\w{1,5})\)$/i.exec(trimmed);
    if (lnk && !opts.paste) {
      flushPara();
      const b = makeBlock('file', { name: lnk[1] });
      B.push(b);
      out.assets.push({ blockId: b.id, path: decodeURI(lnk[2]) });
      i++;
      continue;
    }

    // HTML comments (e.g. "<!-- sketch block -->") are skipped
    if (/^<!--.*-->$/.test(trimmed)) { flushPara(); i++; continue; }

    para.push(trimmed);
    i++;
  }
  flushPara();
  if (!out.blocks.length && !opts.paste) out.blocks.push(makeBlock('text'));
  return out;
}
