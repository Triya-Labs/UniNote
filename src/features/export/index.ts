// Export / import entry points: page → Markdown (+assets) / offline HTML / print; notebook → Markdown folder
// or one HTML file; vault → one archive; imports of archives, Markdown, text and review files.
import JSZip from 'jszip';
import type { FileRec, ID, Page } from '../../types';
import { pageToMarkdown, blockToMarkdown } from '../../editor/markdown';
import { download, slug } from '../../util/misc';
import { setUI, toast, flush, useStore, getFile, vaultPages } from '../../store';
import { pageFileIds, attachmentPath, dateStamp } from './files';
import { pageMarkdownWithAssets } from './markdown';

export { exportVault, importArchive, importAny, importMarkdown, exportNotebook, lastBackupInfo, hasBackupPassword, setBackupPassword } from './archive';
export { exportReviewFile, importReview, pickAndImportReview } from './review';
export { BackupReminder, BackupCard, useBackupStatus } from './BackupReminder';
export { parseMarkdown } from './markdown';
export { sourcesToBibtex } from './bibtex';
export { pickFile } from './files';

export { exportPageLatex } from './latex';
export { writeXlsx, readXlsx, tableToSheet, sheetToTableData, XLSX_MIME } from './xlsx';

/** Page → Word (.docx). The docx library loads on first use. */
export async function exportPageDocx(page: Page) {
  await flush();
  const p = useStore.getState().pages[page.id] ?? page;
  toast('Preparing Word document…');
  const { buildPageDocx } = await import('./docx');
  const nb = useStore.getState().notebooks[p.notebookId];
  const blob = await buildPageDocx(p, { notebook: nb });
  download(slug(p.title) + '.docx', blob, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  toast('Exported as Word (.docx)');
}

/** Page → Markdown. With attachments or drawings: a .zip of page.md + attachments/…; otherwise a .md file. */
export async function exportPageMarkdown(page: Page) {
  await flush();
  const p = useStore.getState().pages[page.id] ?? page;
  const ids = pageFileIds(p);
  const files = (await Promise.all(ids.map((id) => getFile(id)))).filter(Boolean) as FileRec[];
  const hasDrawings = p.blocks.some((b) => b.type === 'sketch' || b.type === 'diagram');
  if (!files.length && !hasDrawings) {
    download(slug(p.title) + '.md', pageToMarkdown(p), 'text/markdown');
    return;
  }
  const svgs = hasDrawings ? await (await import('./html')).renderDrawingSvgs([p]) : new Map<string, string>();
  const zip = new JSZip();
  const map = new Map(files.map((f) => [f.id, f]));
  zip.file('page.md', pageMarkdownWithAssets(p, map, 'attachments/', svgs));
  for (const f of files) zip.file(attachmentPath(f), f.blob);
  for (const [name, svg] of svgs) zip.file('attachments/' + name, svg);
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  download(`${slug(p.title)}.zip`, blob, 'application/zip');
  const n = files.length + svgs.size;
  toast(`Exported Markdown with ${n} attachment${n === 1 ? '' : 's'}`);
}

/** Page → one offline HTML file that carries itself. */
export async function exportPageHtml(page: Page) {
  await flush();
  const p = useStore.getState().pages[page.id] ?? page;
  toast('Preparing HTML…');
  const { buildOfflineHtml } = await import('./html');
  const nb = useStore.getState().notebooks[p.notebookId];
  const html = await buildOfflineHtml([p], { notebook: nb });
  download(slug(p.title) + '.html', html, 'text/html');
  toast('Exported a single HTML file — opens in any browser, offline');
}

/** Notebook → one offline HTML file with working links between its pages. */
export async function exportNotebookHtml(notebookId: ID) {
  await flush();
  const nb = useStore.getState().notebooks[notebookId];
  if (!nb) return;
  const pages = vaultPages().filter((p) => p.notebookId === notebookId).sort((a, b) => (a.journalDate ?? '').localeCompare(b.journalDate ?? '') || a.order - b.order || a.createdAt - b.createdAt);
  toast(`Preparing ${pages.length} pages…`);
  const { buildOfflineHtml } = await import('./html');
  const html = await buildOfflineHtml(pages, { notebook: nb, title: nb.title });
  download(`${slug(nb.title)}-${dateStamp()}.html`, html, 'text/html');
  toast(`Exported “${nb.title}” as one HTML file`);
}

export function printPage(pageId: ID) {
  setUI({ printPageId: pageId });
}

// ------------------------------------------------------------------ Copy as

/** Copy a block as rich content (HTML + plain text) so it pastes sensibly into email, slides or reports. */
export async function copyBlockRich(page: Page, blockId: ID) {
  const b = page.blocks.find((x) => x.id === blockId);
  if (!b) return;
  const { renderBlockFrozen } = await import('./html');
  const r = await renderBlockFrozen(page, blockId);
  if (!r) return;
  const html = `<meta charset="utf-8"><style>${r.css}</style><div data-theme="paper">${r.html}</div>`;
  const text = blockToMarkdown(b, page);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    toast('Copied as rich content');
  } catch {
    await navigator.clipboard?.writeText(text);
    toast('Copied as text (rich copy not allowed here)', { tone: 'warn' });
  }
}

/** Render a block to a PNG image (2× for sharpness). */
export async function blockToPng(page: Page, blockId: ID, scale = 2): Promise<Blob | null> {
  const { renderBlockFrozen } = await import('./html');
  const r = await renderBlockFrozen(page, blockId);
  if (!r) return null;
  const w = r.width, h = Math.max(1, r.height);
  const xhtml = new XMLSerializer().serializeToString(new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml" data-theme="paper"><style>${r.css}</style>${r.html}</div>`, 'text/html').body.firstChild!);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  const g = c.getContext('2d')!;
  g.scale(scale, scale);
  g.drawImage(img, 0, 0);
  return new Promise((res) => c.toBlob((b) => res(b), 'image/png'));
}

/** Copy a block as an image. */
export async function copyBlockImage(page: Page, blockId: ID) {
  try {
    const png = await blockToPng(page, blockId);
    if (!png) return;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    toast('Copied as image');
  } catch (e) {
    console.warn(e);
    const png = await blockToPng(page, blockId).catch(() => null);
    if (png) { download(`${slug(page.title)}-block.png`, png, 'image/png'); toast('Image saved (clipboard images not allowed here)', { tone: 'warn' }); }
    else toast('Could not make an image of this block', { tone: 'err' });
  }
}
