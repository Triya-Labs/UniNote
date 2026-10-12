import Dexie, { type Table } from 'dexie';
import type {
  Vault, Notebook, Page, Source, Snapshot, Revision, FileRec, SavedView, CustomKind
} from './types';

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
  meta!: Table<{ key: string; value: any }, string>;

  constructor() {
    super('uninote');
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
  }
}

export const db = new UniNoteDB();
