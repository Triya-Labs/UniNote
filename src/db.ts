import Dexie, { type Table } from 'dexie';
import type {
  Vault, Notebook, Page, Source, Snapshot, Revision, FileRec, SavedView, CustomKind, StudyCard
} from './types';

/** Bump when the stored shape changes; add a `version(n).stores().upgrade()` block below and keep the old ones. */
export const SCHEMA_VERSION = 3;

class UniNoteDB extends Dexie {
  vaults!: Table<Vault, string>;
  notebooks!: Table<Notebook, string>;
  pages!: Table<Page, string>;
  sources!: Table<Source, string>;
  snapshots!: Table<Snapshot, string>;
  revisions!: Table<Revision, string>;
  files!: Table<FileRec, string>;
  views!: Table<SavedView, string>;
  kinds!: Table<CustomKind, string>;
  cards!: Table<StudyCard, string>;
  meta!: Table<{ key: string; value: any }, string>;

  constructor() {
    super('uninote');
    // v1: the prototype schema.
    this.version(1).stores({
      vaults: 'id',
      notebooks: 'id, vaultId',
      pages: 'id, vaultId, notebookId, journalDate, updatedAt',
      sources: 'id, vaultId',
      snapshots: 'id, pageId, at',
      revisions: 'id, pageId, at',
      files: 'id, vaultId',
      views: 'id, vaultId',
      kinds: 'id, vaultId',
      meta: 'key'
    });
    // v2: index pages by parent (tree queries) and record the schema version in meta.
    // Upgrades must be synchronous Dexie operations on `tx` (no awaits on non-Dexie promises).
    this.version(2).stores({
      pages: 'id, vaultId, notebookId, journalDate, updatedAt, parentId'
    }).upgrade((tx) => tx.table('meta').put({ key: 'schemaVersion', value: 2 }));
    // v3: study cards.
    this.version(3).stores({ cards: 'id, vaultId' }).upgrade((tx) => tx.table('meta').put({ key: 'schemaVersion', value: 3 }));
  }
}

export const db = new UniNoteDB();

/** Classify a failure to open the database into something the boot screen can explain. */
export function classifyDbError(e: unknown): { kind: 'version' | 'storage'; message: string } {
  const name = (e as any)?.name ?? '';
  const msg = String((e as any)?.message ?? e);
  if (name === 'VersionError' || /VersionError|version/i.test(msg) && /lower|newer|higher/i.test(msg)) {
    return { kind: 'version', message: 'The notes on this device were saved by a newer version of UniNote. Update the app to open them.' };
  }
  return { kind: 'storage', message: msg || 'The browser would not open local storage.' };
}
