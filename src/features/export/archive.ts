// Whole-vault archive (backup / leaving) and notebook folders of Markdown.
import JSZip from 'jszip';
import { db } from '../../db';
import type { Block, CustomKind, FileRec, ID, Notebook, Page, Revision, SavedView, Snapshot, Source, StudyCard, Vault } from '../../types';
import {
  useStore, flush, vault, updateSettings, toast, vaultNotebooks, vaultPages, createNotebook, createPage, putPage, putFile,
  currentPageId, navigate, type NewPageOpts
} from '../../store';
import { ask, confirmDialog } from '../../ui/Dialogs';
import { download, slug, fmtBytes } from '../../util/misc';

/** Above this many bytes of attachments the in-memory zip path gets a warning first. */
const BIG_ARCHIVE = 400 * 1024 * 1024;
import { uid } from '../../util/id';
import { attachmentPath, safeName, dateStamp, fileExt } from './files';
import { pageMarkdownWithAssets, parseMarkdown, type ParsedMd } from './markdown';
import { sourcesToBibtex } from './bibtex';
import { decryptBackup, encryptBackup, isEncryptedBackup, makeBackupKey, WrongPassword, type BackupKey } from './crypt';
import { KINDS } from '../../kinds';
import { makeBlock } from '../../blocks/defaults';

export const VAULT_FORMAT = 'uninote-vault';

export interface VaultArchive {
  format: typeof VAULT_FORMAT;
  version: 1;
  app: 'UniNote';
  exportedAt: number;
  vault: Vault;
  notebooks: Notebook[];
  pages: Page[];
  sources: Source[];
  snapshots: Snapshot[];
  revisions: Revision[];
  views: SavedView[];
  kinds: CustomKind[];
  cards?: StudyCard[]; // since schema 3
  files: (Omit<FileRec, 'blob'> & { path: string })[];
  meta: { recents?: ID[]; lastPage?: ID };
}

const README = (v: Vault, at: number) => `UniNote vault archive
=====================

Vault:     ${v.name}
Exported:  ${new Date(at).toString()}

This archive is a complete, readable copy of the vault. You do not need UniNote to read it.

  vault.json        Everything, as JSON: vaults, notebooks, pages (with every block), sources,
                    history snapshots, issued revisions, saved views, custom page kinds and study cards.
                    UniNote restores from this file (Settings → Backup → Restore from archive).
  notebooks/        One folder per notebook, one Markdown file per page (YAML front matter
                    holds kind, status, revision and header fields). Links to attachments are relative.
  attachments/      Original files (photos, PDFs, audio …) named <file id>.<ext>.
                    vault.json → files[] maps each id to its original name and type.
  library.bib       The Library (sources) as BibTeX.

Restoring: open UniNote → Settings → Backup → "Restore from archive", choose this .zip, then
"Add as a new vault" or "Replace the current vault". Revisions, history and sources come back too.
`;

// ------------------------------------------------------------------ backup password

const keyName = (vaultId: ID) => 'backupKey:' + vaultId;
const backupKey = async (vaultId: ID) => (await db.meta.get(keyName(vaultId)))?.value as BackupKey | undefined;

export const hasBackupPassword = async () => !!(await backupKey(vault().id));

/** From now on backups of this vault are encrypted with this password (null: no longer). The password is not stored. */
export async function setBackupPassword(password: string | null) {
  const id = vault().id;
  if (password === null) await db.meta.delete(keyName(id));
  else await db.meta.put({ key: keyName(id), value: await makeBackupKey(password) });
}

/** Note that a backup was made, which quietens the reminder. */
export const markBackedUp = (at: number) => updateSettings({ lastBackupAt: at });

export interface BuiltArchive { blob: Blob; ext: 'zip' | 'uninote'; at: number; pages: number; revisions: number; files: number }

/** Back the current vault up as one downloaded file. */
export async function exportVault(opts: { silent?: boolean } = {}): Promise<Blob | null> {
  const a = await buildVaultArchive(opts);
  if (!a) return null;
  download(`UniNote-${slug(vault().name)}-${dateStamp(a.at)}.${a.ext}`, a.blob);
  markBackedUp(a.at);
  if (!opts.silent) toast(`Vault backed up${a.ext === 'uninote' ? ' with your password' : ''}: ${a.pages} pages, ${a.revisions} revisions, ${a.files} files`, { tone: 'ok' });
  return a.blob;
}

/** The current vault as one .zip, encrypted when a backup password is set. */
export async function buildVaultArchive(opts: { silent?: boolean } = {}): Promise<BuiltArchive | null> {
  await flush();
  const v = vault();
  const vaultId = v.id;
  const [notebooks, pages, sources, files, views, kinds, cards, recents, lastPage] = await Promise.all([
    db.notebooks.where('vaultId').equals(vaultId).toArray(),
    db.pages.where('vaultId').equals(vaultId).toArray(),
    db.sources.where('vaultId').equals(vaultId).toArray(),
    db.files.where('vaultId').equals(vaultId).toArray(),
    db.views.where('vaultId').equals(vaultId).toArray(),
    db.kinds.where('vaultId').equals(vaultId).toArray(),
    db.cards.where('vaultId').equals(vaultId).toArray(),
    db.meta.get('recents:' + vaultId),
    db.meta.get('lastPage:' + vaultId)
  ]);
  const pageIds = pages.map((p) => p.id);
  const [snapshots, revisions] = await Promise.all([
    pageIds.length ? db.snapshots.where('pageId').anyOf(pageIds).toArray() : Promise.resolve([] as Snapshot[]),
    pageIds.length ? db.revisions.where('pageId').anyOf(pageIds).toArray() : Promise.resolve([] as Revision[])
  ]);
  const now = Date.now();
  // The archive is built in memory (JSZip). Warn before a size that phones and tabs routinely cannot hold.
  const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0);
  if (totalBytes > BIG_ARCHIVE && !opts.silent) {
    const ok = await confirmDialog({
      title: 'Large backup',
      message: `Attachments add up to ${fmtBytes(totalBytes)}. The archive is assembled in memory, which can fail on phones or low-memory devices. Continue? (Tip: export notebooks separately, or remove unused attachments in Settings → Storage.)`,
      confirm: 'Export anyway'
    });
    if (!ok) return null;
  }
  const zip = new JSZip();
  const data: VaultArchive = {
    format: VAULT_FORMAT, version: 1, app: 'UniNote', exportedAt: now,
    // The app-lock PIN never leaves the device (it is a per-device convenience, and a hash is still a secret).
    vault: { ...v, settings: { ...v.settings, lastBackupAt: now, lockPin: undefined } },
    notebooks, pages, sources, snapshots, revisions, views, kinds, cards,
    files: files.map(({ blob: _b, ...rest }) => ({ ...rest, path: attachmentPath(rest) })),
    meta: { recents: recents?.value, lastPage: lastPage?.value }
  };
  zip.file('vault.json', JSON.stringify(data, null, 1));
  for (const f of files) zip.file(attachmentPath(f), f.blob);
  const fileMap = new Map(files.map((f) => [f.id, f]));
  const live = pages.filter((p) => !p.trashed);
  const svgs = live.some((p) => p.blocks.some((b) => b.type === 'sketch' || b.type === 'diagram'))
    ? await (await import('./html')).renderDrawingSvgs(live).catch(() => new Map<string, string>())
    : new Map<string, string>();
  for (const [name, svg] of svgs) zip.file('attachments/' + name, svg);
  const usedNb = new Set<string>();
  for (const nb of [...notebooks].sort((a, b) => a.order - b.order)) {
    let dir = safeName(nb.title, 60);
    while (usedNb.has(dir.toLowerCase())) dir += '_';
    usedNb.add(dir.toLowerCase());
    const used = new Set<string>();
    for (const p of pages.filter((x) => x.notebookId === nb.id && !x.trashed).sort((a, b) => (a.journalDate ?? '').localeCompare(b.journalDate ?? '') || a.order - b.order)) {
      let name = safeName(p.journalDate ? `${p.journalDate} ${p.title}` : p.title || 'Untitled', 90);
      while (used.has(name.toLowerCase())) name += '_';
      used.add(name.toLowerCase());
      zip.file(`notebooks/${dir}/${name}.md`, pageMarkdownWithAssets(p, fileMap, '../../attachments/', svgs));
    }
  }
  zip.file('library.bib', sourcesToBibtex(sources));
  zip.file('README.txt', README(v, now));
  let blob: Blob;
  const key = await backupKey(vaultId);
  try {
    const how = { compression: 'DEFLATE', compressionOptions: { level: 6 } } as const;
    blob = key ? await encryptBackup(await zip.generateAsync({ type: 'arraybuffer', ...how }), key) : await zip.generateAsync({ type: 'blob', mimeType: 'application/zip', ...how });
  } catch (e) {
    console.error('[UniNote] backup failed', e);
    toast('The backup could not be assembled (out of memory?). Try exporting notebooks one at a time.', { tone: 'err', sticky: true, action: { label: 'OK', run: () => {} } });
    return null;
  }
  return { blob, ext: key ? 'uninote' : 'zip', at: now, pages: pages.length, revisions: revisions.length, files: files.length };
}

// ------------------------------------------------------------------ import dispatch

/** Import any supported file: vault archive (.zip / vault.json), Markdown folder (.zip), .md / .txt page, review file. */
export async function importAny(file: File, notebookId?: ID) {
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.zip') || name.endsWith('.uninote')) return await importArchive(file);
    if (/\.(enex|mht|mhtml)$/.test(name)) return await (await import('../import')).importForeign(file);
    if (name.endsWith('.json')) {
      const data = JSON.parse(await file.text());
      if (data?.format === VAULT_FORMAT) return await restoreVault(data, null);
      if (data?.format === 'uninote-review') {
        const m = await import('./review');
        return await m.importReviewData(data);
      }
      if (data?.format === 'uninote-template') return (await import('../templates/share')).importTemplate(data);
      throw new Error('Not a UniNote file');
    }
    if (/\.(md|markdown|txt|text)$/.test(name)) return await importMarkdown(file, notebookId);
    if (name.endsWith('.docx')) { const m = await import('./docx'); return await m.importDocxFile(file, notebookId); }
    if (name.endsWith('.xlsx')) return await importWorkbook(file, notebookId);
    toast('Unsupported file. Use a UniNote archive (.zip or .uninote), Notion (.zip), Evernote (.enex), OneNote (.mht), Markdown, plain text, Word (.docx), Excel (.xlsx) or a review file.', { tone: 'warn' });
  } catch (e: any) {
    console.error(e);
    toast('Import failed: ' + (e?.message ?? e), { tone: 'err' });
  }
}

/** Restore a vault archive, or import a zip of Markdown files as notebooks. */
export async function importArchive(file: File) {
  if (file.size > BIG_ARCHIVE) {
    const ok = await confirmDialog({
      title: 'Large archive',
      message: `“${file.name}” is ${fmtBytes(file.size)}. Restoring reads every attachment into memory first, which can fail on phones or low-memory devices. Continue?`,
      confirm: 'Restore anyway'
    });
    if (!ok) return;
  }
  let zip: JSZip;
  const bytes = isEncryptedBackup(new Uint8Array(await file.slice(0, 8).arrayBuffer())) ? await unlock(file) : file;
  if (!bytes) return;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (e) {
    console.error('[UniNote] archive open failed', e);
    toast(/memory|allocation|array buffer/i.test(String((e as any)?.message ?? e)) ? 'The archive is too large to open in this browser.' : 'That file is not a readable .zip archive.', { tone: 'err' });
    return;
  }
  const vj = zip.file('vault.json') ?? zip.file(/(^|\/)vault\.json$/)[0];
  if (vj) {
    let data: VaultArchive;
    try { data = JSON.parse(await vj.async('string')); } catch { toast('vault.json is damaged.', { tone: 'err' }); return; }
    if (data.format !== VAULT_FORMAT) { toast('vault.json is not a UniNote vault.', { tone: 'err' }); return; }
    const base = vj.name.slice(0, vj.name.length - 'vault.json'.length);
    return restoreVault(data, zip, base);
  }
  const { looksLikeNotion, importNotion } = await import('../import/notion');
  if (looksLikeNotion(Object.keys(zip.files))) return importNotion(file, zip);
  const mds = zip.file(/\.(md|markdown|txt)$/i).filter((f) => !/(^|\/)(readme|license)\.(md|txt)$/i.test(f.name) && !f.name.startsWith('__MACOSX'));
  if (mds.length) return importMarkdownZip(zip, mds, file.name.replace(/\.zip$/i, ''));
  toast('This archive has no vault.json and no Markdown files.', { tone: 'warn' });
}

/** Ask for the password of a protected backup until it opens or the person gives up. */
async function unlock(file: File): Promise<ArrayBuffer | null> {
  const data = await file.arrayBuffer();
  let message = `“${file.name}” is protected with a password.`;
  for (;;) {
    const password = await ask({ title: 'Backup password', message, label: 'Password', password: true, confirm: 'Open' });
    if (password == null) return null;
    try { return await decryptBackup(data, password); } catch (e) {
      if (!(e instanceof WrongPassword)) { toast(e instanceof Error ? e.message : String(e), { tone: 'err' }); return null; }
      message = 'That password does not open this backup. Check capital letters and try again.';
    }
  }
}

/** Excel workbook → one page with a table block per non-empty sheet (per-table import lives in the table's own tools). */
async function importWorkbook(file: File, notebookId?: ID): Promise<ID | null> {
  const { readXlsx, sheetToTableData } = await import('./xlsx');
  const sheets = (await readXlsx(file)).filter((s) => s.rows.some((r) => r.some((c) => c != null && c !== '')));
  if (!sheets.length) { toast('That workbook has no data', { tone: 'warn' }); return null; }
  const decimal = useStore.getState().vaults.find((v) => v.id === useStore.getState().vaultId)?.settings.decimal ?? '.';
  const blocks: Block[] = [];
  for (const sh of sheets) {
    const td = sheetToTableData(sh, decimal);
    const b = makeBlock('table', { title: sh.name, columns: td.columns ?? [], rows: td.rows ?? [] });
    blocks.push(b);
  }
  const cur = currentPageId();
  const nbId = notebookId ?? (cur ? useStore.getState().pages[cur]?.notebookId : undefined) ?? vaultNotebooks().find((n) => !n.system)?.id;
  if (!nbId) return null;
  const id = createPage({ notebookId: nbId, title: file.name.replace(/\.xlsx$/i, ''), blocks, open: true });
  toast(`Imported ${sheets.length} sheet${sheets.length === 1 ? '' : 's'} from ${file.name}`);
  return id;
}

// ------------------------------------------------------------------ restore

async function restoreVault(data: VaultArchive, zip: JSZip | null, base = '') {
  const cur = vault();
  data.cards ??= []; // archives from before study cards
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const counts = [n(data.notebooks.length, 'notebook'), n(data.pages.length, 'page'), n(data.sources.length, 'source'), n(data.revisions.length, 'revision'), n(data.snapshots.length, 'history snapshot'), n(data.files.length, 'file')].join(', ');
  const mode = await ask({
    title: 'Restore archive',
    message: `“${data.vault.name}”, exported ${new Date(data.exportedAt).toLocaleString()} — ${counts}.`,
    label: 'Restore as',
    options: [
      { value: 'new', label: `A new vault “${data.vault.name}” (keeps “${cur.name}”)` },
      { value: 'replace', label: `Replace the current vault “${cur.name}”` }
    ],
    confirm: 'Restore'
  });
  if (!mode) return;
  if (mode === 'replace') {
    const ok = await confirmDialog({
      title: `Replace “${cur.name}”?`,
      message: 'Everything in the current vault is replaced by the archive. A backup of the current vault is downloaded first, so nothing is lost.',
      confirm: 'Back up and replace',
      danger: true
    });
    if (!ok) return;
    await exportVault({ silent: true });
  }
  await flush();

  // Attachments first (async zip reads cannot run inside a database transaction).
  const blobs = new Map<ID, Blob>();
  let missing = 0;
  for (const f of data.files ?? []) {
    const entry = zip?.file(base + f.path) ?? zip?.file(base + `attachments/${f.id}.${fileExt(f)}`);
    if (entry) blobs.set(f.id, new Blob([await entry.async('arraybuffer')], { type: f.mime }));
    else missing++;
  }

  const targetVaultId = mode === 'replace' ? cur.id : data.vault.id;
  // Ids that would collide with records outside the vault being replaced get fresh ids.
  const replacing = mode === 'replace' ? await vaultRecordIds(cur.id) : new Set<ID>();
  const map = new Map<ID, ID>();
  if (data.vault.id !== targetVaultId) map.set(data.vault.id, targetVaultId);
  const check = async (table: any, ids: ID[]) => {
    const hits = await table.bulkGet(ids);
    hits.forEach((h: any, i: number) => { if (h && !replacing.has(ids[i])) map.set(ids[i], uid()); });
  };
  if (mode === 'new' && (await db.vaults.get(data.vault.id))) map.set(data.vault.id, uid());
  await check(db.notebooks, data.notebooks.map((x) => x.id));
  await check(db.pages, data.pages.map((x) => x.id));
  await check(db.sources, data.sources.map((x) => x.id));
  await check(db.snapshots, data.snapshots.map((x) => x.id));
  await check(db.revisions, data.revisions.map((x) => x.id));
  await check(db.files, data.files.map((x) => x.id));
  await check(db.views, data.views.map((x) => x.id));
  await check(db.kinds, data.kinds.map((x) => x.id));
  await check(db.cards, data.cards.map((x) => x.id));
  const { files: fileMetas, ...rest } = data;
  const remapped: Omit<VaultArchive, 'files'> = map.size ? remapIds(rest, map) : rest;
  const fileIdMap = (id: ID) => map.get(id) ?? id;
  const vaultId = map.get(data.vault.id) ?? data.vault.id;
  const names = (await db.vaults.toArray()).filter((x) => x.id !== cur.id || mode === 'new').map((x) => x.name);
  const v: Vault = {
    ...remapped.vault, id: mode === 'replace' ? cur.id : vaultId,
    name: mode === 'new' && names.includes(data.vault.name) ? `${data.vault.name} (restored ${dateStamp()})` : remapped.vault.name,
    // Keep this device's lock (or none): a PIN in an old archive would lock the user out with a value they may not know.
    settings: { ...remapped.vault.settings, lockPin: mode === 'replace' ? cur.settings.lockPin : undefined }
  };
  const fileRecs: FileRec[] = fileMetas.filter((f) => blobs.has(f.id)).map(({ path: _p, ...f }) => ({ ...f, id: fileIdMap(f.id), vaultId: v.id, blob: blobs.get(f.id)! }));
  const withVault = <T extends { vaultId: ID }>(xs: T[]) => xs.map((x) => ({ ...x, vaultId: v.id }));

  await db.transaction('rw', [db.vaults, db.notebooks, db.pages, db.sources, db.snapshots, db.revisions, db.files, db.views, db.kinds, db.cards, db.meta], async () => {
    if (mode === 'replace') await deleteVaultRecords(cur.id, false);
    await db.vaults.put(v);
    await db.notebooks.bulkPut(withVault(remapped.notebooks));
    await db.pages.bulkPut(withVault(remapped.pages));
    await db.sources.bulkPut(withVault(remapped.sources));
    await db.snapshots.bulkPut(remapped.snapshots);
    await db.revisions.bulkPut(remapped.revisions);
    await db.views.bulkPut(withVault(remapped.views));
    await db.kinds.bulkPut(withVault(remapped.kinds));
    await db.cards.bulkPut(withVault(remapped.cards ?? []));
    await db.files.bulkPut(fileRecs);
    if (remapped.meta?.recents) await db.meta.put({ key: 'recents:' + v.id, value: remapped.meta.recents });
    if (remapped.meta?.lastPage) await db.meta.put({ key: 'lastPage:' + v.id, value: remapped.meta.lastPage });
    await db.meta.put({ key: 'vaultId', value: v.id });
  });
  toast(`Restored “${v.name}”: ${data.pages.length} pages, ${data.revisions.length} revisions${missing ? `, ${missing} attachment(s) missing from the archive` : ''}. Reloading…`, { tone: missing ? 'warn' : 'ok' });
  setTimeout(() => location.reload(), 900);
}

async function vaultRecordIds(vaultId: ID): Promise<Set<ID>> {
  const ids = new Set<ID>([vaultId]);
  const pages = await db.pages.where('vaultId').equals(vaultId).primaryKeys();
  pages.forEach((x) => ids.add(x));
  for (const t of [db.notebooks, db.sources, db.files, db.views, db.kinds, db.cards] as any[]) (await t.where('vaultId').equals(vaultId).primaryKeys()).forEach((x: ID) => ids.add(x));
  if (pages.length) {
    (await db.snapshots.where('pageId').anyOf(pages).primaryKeys()).forEach((x) => ids.add(x));
    (await db.revisions.where('pageId').anyOf(pages).primaryKeys()).forEach((x) => ids.add(x));
  }
  return ids;
}

async function deleteVaultRecords(vaultId: ID, includeVault: boolean) {
  const pages = await db.pages.where('vaultId').equals(vaultId).primaryKeys();
  if (pages.length) {
    await db.snapshots.where('pageId').anyOf(pages).delete();
    await db.revisions.where('pageId').anyOf(pages).delete();
  }
  for (const t of [db.notebooks, db.pages, db.sources, db.files, db.views, db.kinds, db.cards] as any[]) await t.where('vaultId').equals(vaultId).delete();
  await db.meta.bulkDelete(['recents:' + vaultId, 'lastPage:' + vaultId]);
  if (includeVault) await db.vaults.delete(vaultId);
}

/** Replace every id token in a JSON-able value using `map` (block ids are untouched unless mapped). */
export function remapIds<T>(value: T, map: Map<ID, ID>): T {
  const json = JSON.stringify(value).replace(/\b[0-9a-z]{6,24}\b/g, (m) => map.get(m) ?? m);
  return JSON.parse(json);
}

// ------------------------------------------------------------------ notebooks

/** A notebook as a folder of Markdown files plus original attachments, zipped. */
export async function exportNotebook(notebookId: ID) {
  await flush();
  const nb = useStore.getState().notebooks[notebookId];
  if (!nb) return;
  const pages = vaultPages().filter((p) => p.notebookId === notebookId).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const ids = [...new Set(pages.flatMap((p) => p.blocks.flatMap((b) => (JSON.stringify(b.data).match(/\b[0-9a-z]{12}\b/g) ?? []))))];
  const files = (await db.files.bulkGet(ids)).filter(Boolean) as FileRec[];
  const fileMap = new Map(files.map((f) => [f.id, f]));
  const zip = new JSZip();
  const root = safeName(nb.title, 60);
  const svgs = pages.some((p) => p.blocks.some((b) => b.type === 'sketch' || b.type === 'diagram'))
    ? await (await import('./html')).renderDrawingSvgs(pages).catch(() => new Map<string, string>())
    : new Map<string, string>();
  for (const [name, svg] of svgs) zip.file(`${root}/attachments/${name}`, svg);
  const used = new Set<string>();
  const index: string[] = [`# ${nb.title}`, '', `Exported from UniNote on ${dateStamp()}.`, ''];
  for (const p of pages) {
    let name = safeName(p.journalDate ? `${p.journalDate} ${p.title}` : p.title || 'Untitled', 90);
    while (used.has(name.toLowerCase())) name += '_';
    used.add(name.toLowerCase());
    zip.file(`${root}/${name}.md`, pageMarkdownWithAssets(p, fileMap, 'attachments/', svgs));
    index.push(`- [${p.title || 'Untitled'}](${encodeURI(name)}.md)`);
  }
  for (const f of files) zip.file(`${root}/${attachmentPath(f)}`, f.blob);
  zip.file(`${root}/index.md`, index.join('\n') + '\n');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  download(`${slug(nb.title)}-${dateStamp()}.zip`, blob, 'application/zip');
  toast(`Exported “${nb.title}”: ${pages.length} pages, ${files.length + svgs.size} attachments`);
}

// ------------------------------------------------------------------ Markdown in

export async function chooseNotebook(title: string, suggestNew?: string, confirm = 'Import'): Promise<ID | null> {
  const nbs = vaultNotebooks().filter((n) => n.system !== 'journal');
  const cur = currentPageId();
  const curNb = cur ? useStore.getState().pages[cur]?.notebookId : undefined;
  const opts = [
    ...(suggestNew && !nbs.some((n) => n.title === suggestNew) ? [{ value: '__new__', label: `New notebook “${suggestNew}”` }] : []),
    ...nbs.sort((a, b) => (a.id === curNb ? -1 : b.id === curNb ? 1 : a.order - b.order)).map((n) => ({ value: n.id, label: `${n.icon} ${n.title}` }))
  ];
  const id = await ask({ title, label: 'Into notebook', options: opts, confirm });
  if (!id) return null;
  return id === '__new__' ? createNotebook(suggestNew!, '📥', 'teal') : id;
}

export async function pageFromParsed(parsed: ParsedMd, notebookId: ID, fallbackTitle: string, resolve?: (path: string) => Promise<Blob | null>, extra: Partial<NewPageOpts> = {}): Promise<ID> {
  const blocks: Block[] = [];
  for (const b of parsed.blocks) {
    const asset = parsed.assets.find((a) => a.blockId === b.id);
    if (!asset) { blocks.push(b); continue; }
    const blob = resolve ? await resolve(asset.path) : null;
    if (blob) {
      const name = asset.path.split('/').pop() || 'file';
      const fileId = await putFile(blob, name);
      if (b.type === 'image') blocks.push({ ...b, data: { ...b.data, fileId } });
      else blocks.push({ ...b, data: { ...b.data, fileId, size: blob.size, mime: blob.type } });
    } else {
      blocks.push({ ...b, type: 'text', data: { text: `${b.type === 'image' ? 'Image' : 'File'}: ${b.data.caption || b.data.name || ''} (${asset.path})`.trim(), variant: 'p' } });
    }
  }
  const kind = KINDS.find((k) => k.name === parsed.kind || k.id === parsed.kind)?.id;
  const id = createPage({ notebookId, title: parsed.title ?? fallbackTitle, blocks, header: parsed.header, props: parsed.props, ...(kind ? { kind } : {}), ...extra });
  if (parsed.tags.length) putPage(id, { tags: parsed.tags.map((t) => t.toLowerCase()) }, { touch: false });
  return id;
}

/** Import a Markdown or plain-text file as a page in a notebook (asks which when not given). */
export async function importMarkdown(file: File, notebookId?: ID): Promise<ID | null> {
  const text = await file.text();
  const plain = /\.(txt|text)$/i.test(file.name);
  const parsed = parseMarkdown(text, { plain });
  const nb = notebookId ?? (await chooseNotebook(`Import “${file.name}”`));
  if (!nb) return null;
  const id = await pageFromParsed(parsed, nb, file.name.replace(/\.(md|markdown|txt|text)$/i, ''));
  navigate({ name: 'page', pageId: id });
  toast(`Imported “${parsed.title ?? file.name}” — ${parsed.blocks.length} blocks`);
  return id;
}

async function importMarkdownZip(zip: JSZip, mds: JSZip.JSZipObject[], zipName: string) {
  const dirs = new Map<string, JSZip.JSZipObject[]>();
  for (const f of mds) {
    const dir = f.name.includes('/') ? f.name.slice(0, f.name.lastIndexOf('/')) : '';
    dirs.set(dir, [...(dirs.get(dir) ?? []), f]);
  }
  let target: ID | null = null;
  if (dirs.size === 1) {
    const [dir] = [...dirs.keys()];
    target = await chooseNotebook(`Import ${mds.length} page${mds.length > 1 ? 's' : ''}`, dir.split('/').pop() || zipName);
    if (!target) return;
  } else {
    const ok = await confirmDialog({ title: `Import ${mds.length} pages?`, message: `Each of the ${dirs.size} folders becomes a notebook.`, confirm: 'Import' });
    if (!ok) return;
  }
  let n = 0;
  for (const [dir, files] of dirs) {
    const nbId = target ?? createNotebook(dir.split('/').pop() || zipName, '📥', 'teal');
    for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
      if (/(^|\/)index\.md$/i.test(f.name) && files.length > 1) continue;
      const parsed = parseMarkdown(await f.async('string'), { plain: /\.txt$/i.test(f.name) });
      const resolve = async (p: string) => {
        if (/^(https?:|data:)/.test(p)) return null;
        const parts = (dir ? dir + '/' + p : p).split('/');
        const norm: string[] = [];
        for (const s of parts) { if (s === '..') norm.pop(); else if (s && s !== '.') norm.push(s); }
        const e = zip.file(norm.join('/'));
        if (!e) return null;
        const buf = await e.async('arraybuffer');
        return new Blob([buf], { type: mimeFor(p) });
      };
      await pageFromParsed(parsed, nbId, f.name.split('/').pop()!.replace(/\.(md|markdown|txt)$/i, ''), resolve);
      n++;
    }
  }
  toast(`Imported ${n} page${n === 1 ? '' : 's'}`);
}

export function mimeFor(p: string): string {
  const ext = p.split('.').pop()?.toLowerCase() ?? '';
  return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', mp3: 'audio/mpeg', webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav', csv: 'text/csv', txt: 'text/plain' } as Record<string, string>)[ext] ?? 'application/octet-stream';
}

// ------------------------------------------------------------------ backup status

export function lastBackupInfo(): { at?: number; days: number; due: boolean; label: string; interval: number } {
  const v = vault();
  const st = v?.settings;
  const at = st?.lastBackupAt;
  const interval = st?.backupIntervalDays ?? 7;
  const since = Date.now() - (at ?? v?.createdAt ?? Date.now());
  const days = Math.floor(since / 864e5);
  const due = interval > 0 && since > interval * 864e5;
  const label = !at ? 'Never backed up' : days === 0 ? 'Backed up today' : days === 1 ? 'Backed up yesterday' : `Last backup ${days} days ago`;
  return { at, days, due, label, interval };
}
