import type { Block, Page } from '../types';
import { BLOCKS } from './registry';
import { kindName } from '../kinds';

/** Markdown for one block, via its definition. */
export function blockToMarkdown(b: Block, page: Page): string {
  const def = BLOCKS[b.type];
  try {
    if (def?.toMarkdown) return def.toMarkdown(b.data, b, page);
    if (def?.toText) return def.toText(b.data, b);
  } catch (e) {
    console.warn('markdown export failed for', b.type, e);
  }
  return `<!-- ${b.type} block -->`;
}

/** Whole page as Markdown with YAML front matter. */
export function pageToMarkdown(page: Page): string {
  const fm: string[] = ['---', `title: ${JSON.stringify(page.title || 'Untitled')}`, `kind: ${kindName(page.kind)}`, `status: ${page.status}`, `rev: ${page.rev}`,
    `created: ${new Date(page.createdAt).toISOString()}`, `updated: ${new Date(page.updatedAt).toISOString()}`];
  if (page.tags.length) fm.push(`tags: [${page.tags.join(', ')}]`);
  for (const [k, v] of Object.entries(page.header)) if (v) fm.push(`${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  // Notebook-defined typed properties travel as "prop.<key>" so they round-trip through Markdown.
  for (const [k, v] of Object.entries(page.props ?? {})) if (v && !k.startsWith('uninote.')) fm.push(`${JSON.stringify('prop.' + k)}: ${JSON.stringify(v)}`);
  fm.push('---', '', `# ${page.title || 'Untitled'}`, '');
  return fm.join('\n') + page.blocks.map((b) => blockToMarkdown(b, page)).join('\n\n') + '\n';
}

/** Plain text of a block for search. */
export function blockToText(b: Block): string {
  const def = BLOCKS[b.type];
  try {
    if (def?.toText) return def.toText(b.data, b);
  } catch { /* ignore */ }
  const d = b.data ?? {};
  return [d.text, d.caption, d.title, d.source, d.code, d.latex].filter(Boolean).join(' ');
}
