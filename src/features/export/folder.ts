// Automatic backup into a folder the person picked once (File System Access API: Chrome and Edge on computers). The
// folder may be one that Drive, OneDrive or Dropbox keeps in sync; UniNote itself only writes the file.
import { create } from 'zustand';
import type { ID } from '../../types';
import { useStore, toast, vault, canWrite } from '../../store';
import { db } from '../../db';
import { slug } from '../../util/misc';
import { isoDate } from '../../util/dates';
import { buildVaultArchive, markBackedUp } from './archive';

type Perm = 'granted' | 'denied' | 'prompt';
interface DirHandle {
  name: string;
  queryPermission(o: { mode: 'readwrite' }): Promise<Perm>;
  requestPermission(o: { mode: 'readwrite' }): Promise<Perm>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }> }>;
  removeEntry(name: string): Promise<void>;
  keys(): AsyncIterable<string>;
}
interface Saved { handle: DirHandle; lastAt?: number }

export type FolderState = 'off' | 'ready' | 'paused' | 'running' | 'error';
export const useFolder = create<{ state: FolderState; name: string; lastAt?: number; error?: string }>(() => ({ state: 'off', name: '' }));

export const folderSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

const DAY = 864e5;
export const KEEP = 14;
const metaKey = (vaultId: ID) => 'backupFolder:' + vaultId;
const load = async (vaultId: ID) => (await db.meta.get(metaKey(vaultId)))?.value as Saved | undefined;

/** Files this vault's automatic backup writes. Only names of exactly this form are ever deleted. */
export const autoPrefix = (name: string, vaultId: ID) => `UniNote-auto-${slug(name).slice(0, 40)}-${vaultId.slice(0, 4)}-`;

/** Older automatic backups beyond the newest `keep`. A renamed vault keeps its id part, so its files still count. */
export function outdated(names: string[], vaultId: ID, keep = KEEP): string[] {
  const re = new RegExp(`^UniNote-auto-[a-z0-9-]+-${vaultId.slice(0, 4)}-(\\d{4}-\\d{2}-\\d{2})\\.(zip|uninote)$`);
  const dated = names.map((n) => ({ n, d: re.exec(n)?.[1] })).filter((x): x is { n: string; d: string } => !!x.d);
  return dated.sort((a, b) => b.d.localeCompare(a.d)).slice(keep).map((x) => x.n);
}

/** Read the folder set for the open vault and whether the browser still allows writing to it. */
export async function refreshFolder() {
  const vaultId = useStore.getState().vaultId;
  const saved = folderSupported() ? await load(vaultId) : undefined;
  if (useStore.getState().vaultId !== vaultId) return;
  if (!saved) { useFolder.setState({ state: 'off', name: '', lastAt: undefined, error: undefined }); return; }
  const perm = await saved.handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt' as Perm);
  useFolder.setState({ state: perm === 'granted' ? 'ready' : 'paused', name: saved.handle.name, lastAt: saved.lastAt, error: undefined });
}

export async function pickFolder() {
  let handle: DirHandle;
  try {
    handle = await (window as any).showDirectoryPicker({ id: 'uninote-backup', mode: 'readwrite', startIn: 'documents' });
  } catch (e: any) {
    if (e?.name !== 'AbortError') toast('The folder could not be opened: ' + (e?.message ?? e), { tone: 'err' });
    return;
  }
  const vaultId = useStore.getState().vaultId;
  await db.meta.put({ key: metaKey(vaultId), value: { handle } satisfies Saved });
  await refreshFolder();
  if (await runFolderBackup(true)) toast(`Backed up to “${handle.name}”. A new copy is saved there every day you use UniNote.`, { tone: 'ok' });
}

/** Ask again for access after a restart (must run from a click). */
export async function resumeFolder() {
  const saved = await load(useStore.getState().vaultId);
  if (!saved) return;
  if ((await saved.handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied')) !== 'granted') { toast('The browser did not allow access to the folder', { tone: 'warn' }); return; }
  await refreshFolder();
  await runFolderBackup();
}

export async function forgetFolder() {
  await db.meta.delete(metaKey(useStore.getState().vaultId));
  await refreshFolder();
}

/** Anything written since `at`? */
function changedSince(at: number): boolean {
  const s = useStore.getState();
  const newer = (xs: { vaultId: ID; updatedAt: number }[]) => xs.some((x) => x.vaultId === s.vaultId && x.updatedAt > at);
  return newer(Object.values(s.pages)) || newer(Object.values(s.notebooks)) || newer(Object.values(s.sources)) || newer(Object.values(s.cards));
}

let running = false;

/** Write today's backup if one is due (or `force`). Returns true when a file was written. */
export async function runFolderBackup(force = false): Promise<boolean> {
  if (running || useStore.getState().tab !== 'writer' || !folderSupported()) return false;
  running = true;
  const vaultId = useStore.getState().vaultId;
  try {
    const saved = await load(vaultId);
    if (!saved) return false;
    const last = saved.lastAt ?? 0;
    if (!force && (isoDate(last) === isoDate() || !changedSince(last))) return false;
    if ((await saved.handle.queryPermission({ mode: 'readwrite' })) !== 'granted') { useFolder.setState({ state: 'paused' }); return false; }
    if (force && !canWrite()) return false;
    useFolder.setState({ state: 'running', error: undefined });
    const now = Date.now();
    const a = await buildVaultArchive({ silent: true });
    if (!a || useStore.getState().vaultId !== vaultId) { await refreshFolder(); return false; }
    const file = await saved.handle.getFileHandle(`${autoPrefix(vault().name, vaultId)}${isoDate(now)}.${a.ext}`, { create: true });
    const w = await file.createWritable();
    try { await w.write(a.blob); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; }
    await db.meta.put({ key: metaKey(vaultId), value: { handle: saved.handle, lastAt: now } satisfies Saved });
    markBackedUp(now);
    useFolder.setState({ state: 'ready', lastAt: now });
    // Tidying up may fail (a file open elsewhere); the backup itself is safe by now.
    try {
      const names: string[] = [];
      for await (const n of saved.handle.keys()) names.push(n);
      for (const n of outdated(names, vaultId)) await saved.handle.removeEntry(n);
    } catch (e) { console.warn('[UniNote] old backups not removed', e); }
    return true;
  } catch (e: any) {
    console.error('[UniNote] folder backup failed', e);
    const gone = e?.name === 'NotFoundError';
    useFolder.setState({ state: 'error', error: gone ? 'The folder is no longer there. Choose it again.' : String(e?.message ?? e) });
    if (force) toast(gone ? 'The backup folder is no longer there' : 'The backup could not be written: ' + (e?.message ?? e), { tone: 'err' });
    return false;
  } finally { running = false; }
}

/** Is the folder looking after backups, so that the reminder can stay quiet? */
export const folderCovers = (s: { state: FolderState; lastAt?: number }) => (s.state === 'ready' || s.state === 'running') && !!s.lastAt;
export const folderStale = (s: { lastAt?: number }) => !s.lastAt || Date.now() - s.lastAt > DAY;
