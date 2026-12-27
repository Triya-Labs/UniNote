// Clipboard text → blocks: Markdown, formatted text from other apps, spreadsheet cells and code.
import type { Block, TableData } from '../types';
import { makeBlock } from '../blocks/defaults';
import { importGrid } from '../blocks/data/TableBlock';
import { parseDelimited, type Decimal } from '../blocks/data/csv';
import { parseMarkdown } from '../features/export/markdown';
import { htmlToMarkdown } from '../features/export/htmlmd';

export interface PastedText {
  text: string;
  html?: string;
  /** VS Code's own clipboard type, which names the language. */
  vscode?: string;
  /** The caret is in an empty paragraph, so a single line may become a heading or list item too. */
  emptyLine?: boolean;
  decimal?: Decimal;
}

const STRUCTURE = 'h1,h2,h3,h4,h5,h6,ul,ol,table,pre,blockquote,hr,p + p,div + div,p + div,div + p';
const MD_LINE = /^\s*(#{1,6}\s+\S|[-*+]\s+\S|\d{1,3}[.)]\s+\S|>\s|(```|~~~)|\$\$|\|.*\|\s*$|(-{3,}|\*{3,}|_{3,})\s*$|!?\[[^\]]*\]\([^)]+\)\s*$)/;
/** Lines that only make sense as source code. */
const CODE_LINE = /([;{]|^\s*\}[;,)]*)\s*$|^\s*(#include\b|import\s+[\w{*]|from\s+[\w.]+\s+import\b|def\s+\w+\(|class\s+\w+.*[:{]|(public|private|protected|static)\s+\w|(const|let|var)\s+\w+\s*=|function\b.*\(|(if|for|while|elif|else|try|except|with)\b.*:\s*$|return\b)/;

const lines = (t: string) => t.split('\n').filter((l) => l.trim());

function looksLikeCode(text: string): boolean {
  if (/^\s*(```|~~~)/m.test(text)) return false; // fenced already: the Markdown reader handles it
  const ls = lines(text);
  return ls.length > 1 && ls.filter((l) => CODE_LINE.test(l)).length / ls.length >= 0.4;
}

/** Rows and columns copied from a spreadsheet: every row has the same number of tab-separated cells. */
function gridOf(text: string, tableOnly: boolean): string[][] | null {
  if (!tableOnly && !text.includes('\t')) return null;
  const grid = parseDelimited(text, '\t');
  const width = grid[0]?.length ?? 0;
  if (grid.length * width < 2 || grid.some((r) => r.length !== width)) return null;
  if (!tableOnly && (grid.length < 2 || width < 2 || grid.every((r) => !r[0].trim()))) return null; // indented text
  return grid;
}

/** ChatGPT and LaTeX delimiters, and the bullets PDFs and Word leave in plain text. */
const normalise = (text: string) => text
  .replace(/^([ \t]*)[•◦▪●‣·][ \t]+/gm, '$1- ')
  .replace(/^[ \t]*\\\[([\s\S]*?)\\\][ \t]*$/gm, (_m, x: string) => `$$${x.trim()}$$`)
  .replace(/\\\(([^\n]*?)\\\)/g, (_m, x: string) => `$${x.trim()}$`);

/**
 * Blocks for pasted text, or null when it is a single plain paragraph that belongs at the caret as it is.
 * `skippedImages` counts pictures inside the text: the clipboard only carries links to them.
 */
export function textToBlocks(p: PastedText): { blocks: Block[]; skippedImages: number } | null {
  const text = p.text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  const multi = lines(text).length > 1;

  const one = (b: Block) => ({ blocks: [b], skippedImages: 0 });
  let mode: string | undefined;
  if (p.vscode) { try { mode = JSON.parse(p.vscode).mode; } catch { /* not ours to validate */ } }
  const prose = !mode || mode === 'markdown' || mode === 'plaintext';
  if (multi && !prose) return one(makeBlock('code', { code: text.replace(/\n+$/, ''), language: mode }));

  const doc = p.html && !p.vscode ? new DOMParser().parseFromString(p.html, 'text/html') : null;
  const table = doc?.querySelector('table');
  const tableOnly = !!table && doc!.querySelectorAll('table').length === 1 && !!doc!.body.textContent?.trim()
    && doc!.body.textContent.replace(/\s/g, '') === table.textContent?.replace(/\s/g, '');
  const grid = gridOf(text, tableOnly);
  if (grid) {
    const t = importGrid(grid, { columns: [], rows: [] } as unknown as TableData, p.decimal ?? '.');
    if (t?.rows?.length) return one(makeBlock('table', t));
  }

  let md: string | null = null;
  if (doc?.body.querySelector(STRUCTURE)) md = htmlToMarkdown(doc.body, { keepBreaks: true });
  else if (multi && looksLikeCode(text)) return one(makeBlock('code', { code: text.replace(/^\n+|\s+$/g, '') }));
  else if (multi || p.emptyLine) {
    const t = normalise(text);
    if (multi || MD_LINE.test(t)) md = t;
  }
  if (!md?.trim()) return null;

  const parsed = parseMarkdown(md, { paste: true });
  const b = parsed.blocks;
  if (!b.length) return null;
  if (b.length === 1 && b[0].type === 'text' && b[0].data.variant === 'p') {
    // One paragraph: only worth replacing the browser's paste when formatting would be lost with it.
    if (!parsed.skippedImages && (!doc || !/\*\*|\$/.test(b[0].data.text))) return null;
  }
  return { blocks: b, skippedImages: parsed.skippedImages ?? 0 };
}
