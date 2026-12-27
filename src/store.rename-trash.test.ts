import { beforeEach, describe, expect, it } from 'vitest';
import * as st from './store';
import { db } from './db';
import { evaluatePage } from './calc/engine';
import { VAULT } from '../test/calc-fixture';
import type { Notebook } from './types';

const nb = (id: string, extra: Partial<Notebook> = {}): Notebook => ({ id, vaultId: VAULT.id, title: id, icon: '', color: '', order: 0, createdAt: 0, updatedAt: 0, ...extra });
const page = (id: string) => st.useStore.getState().pages[id];
const make = (title: string, text = '', opts: Partial<st.NewPageOpts> = {}) =>
  st.createPage({ notebookId: 'nb1', title, blocks: [{ id: 'b-' + title, type: 'text', data: { text, variant: 'p' }, createdAt: 1, updatedAt: 1 } as any], ...opts });
/** As the title field does it: one write per keystroke, then blur. */
const rename = (id: string, to: string) => {
  st.updatePage(id, { title: '' });
  for (let i = 1; i <= to.length; i++) st.updatePage(id, { title: to.slice(0, i) });
  st.commitRenames();
};

beforeEach(async () => {
  await Promise.all([db.pages.clear(), db.notebooks.clear(), db.files.clear(), db.snapshots.clear(), db.revisions.clear()]);
  st.clearHistoryStacks();
  st.useStore.setState({
    vaults: [VAULT], vaultId: VAULT.id, pages: {}, sources: {}, customKinds: [], recents: [], ready: true, tab: 'writer',
    notebooks: { nb1: nb('nb1'), nb2: nb('nb2'), sc: nb('sc', { system: 'scratch' }), jr: nb('jr', { system: 'journal' }) }
  });
});

describe('renaming a page', () => {
  it('rewrites links in other pages, keeping their labels', () => {
    const a = make('Pump');
    const b = make('Notes', 'see [[pump]] and [[Pump|the pump]], not [[Pump 2]]');
    rename(a, 'Compressor');
    expect(page(b).blocks[0].data.text).toBe('see [[Compressor]] and [[Compressor|the pump]], not [[Pump 2]]');
    expect(st.findPageByTitle('Pump')?.id).toBe(a);
    expect(page(a).renamedFrom).toBeUndefined();
  });

  it('keeps links working while the new title is still being typed', () => {
    const a = make('Pump');
    st.updatePage(a, { title: 'Pum' });
    expect(st.findPageByTitle('Pump')?.id).toBe(a);
    st.updatePage(a, { title: '' });
    st.commitRenames();
    expect(st.findPageByTitle('Pump')?.id).toBe(a);
  });

  it('does not treat the first title of an untitled page as a rename', () => {
    const a = make('');
    rename(a, 'Beam');
    expect(page(a).aliases).toBeUndefined();
  });

  it('updates calculations that borrow a value', () => {
    const a = make('Beam B3', '', { blocks: [{ id: 'c1', type: 'calc', data: { source: 'L = 4 m' }, createdAt: 1, updatedAt: 1 } as any] });
    const b = make('Check', '', { blocks: [{ id: 'c2', type: 'calc', data: { source: 'x = 2\ny = @Beam B3.L * 2' }, createdAt: 1, updatedAt: 1 } as any] });
    rename(a, 'Beam C (rev 2)');
    expect(page(b).blocks[0].data.source).toBe('x = 2\ny = @Beam C (rev 2).L * 2');
    expect(evaluatePage(page(b)).blocks.get('c2')!.every((l) => !l.error)).toBe(true);
  });

  it('leaves issued pages untouched; their links resolve through the old title', () => {
    const a = make('Pump');
    const b = make('Issued', '[[Pump]]');
    st.putPage(b, { locked: true });
    rename(a, 'Compressor');
    expect(page(b).blocks[0].data.text).toBe('[[Pump]]');
    expect(st.findPageByTitle('Pump')?.id).toBe(a);
    const c = make('Pump');
    expect(st.findPageByTitle('Pump')?.id).toBe(c); // a page that really has the title wins
  });

  it('does not steal links when another page has the same title', () => {
    const a = make('Pump');
    make('Pump');
    const b = make('Notes', '[[Pump]]');
    rename(a, 'Compressor');
    expect(page(b).blocks[0].data.text).toBe('[[Pump]]');
  });
});

describe('trash', () => {
  it('restores a page under its parent with its sub-pages', () => {
    const top = make('Top');
    const mid = make('Mid', '', { parentId: top });
    const leaf = make('Leaf', '', { parentId: mid });
    st.trashPage(mid);
    expect(page(leaf).parentId).toBe(top);
    st.restorePage(mid);
    expect(page(mid).trashed).toBe(false);
    expect(page(mid).parentId).toBe(top);
    expect(page(leaf).parentId).toBe(mid);
  });

  it('moves a notebook to the trash with its pages and back, leaving earlier trash alone', () => {
    const a = make('A'), old = make('Old');
    st.trashPage(old);
    st.deleteNotebook('nb1');
    expect(st.vaultNotebooks().some((n) => n.id === 'nb1')).toBe(false);
    expect(st.vaultPages().some((p) => p.notebookId === 'nb1')).toBe(false);
    st.restoreNotebook('nb1');
    expect(st.vaultNotebooks().some((n) => n.id === 'nb1')).toBe(true);
    expect(page(a).trashed).toBe(false);
    expect(page(old).trashed).toBe(true);
  });

  it('brings the notebook back when one of its pages is restored', () => {
    const a = make('A'), b = make('B');
    st.deleteNotebook('nb1');
    st.restorePage(a);
    expect(st.vaultNotebooks().some((n) => n.id === 'nb1')).toBe(true);
    expect(page(b).trashed).toBe(true);
  });

  it('keeps attachments of trashed pages until they are deleted for good', async () => {
    const f = await st.putFile(new Blob(['x']), 'x.txt');
    const a = make('A', '', { blocks: [{ id: 'f1', type: 'file', data: { fileId: f }, createdAt: 1, updatedAt: 1 } as any] });
    st.trashPage(a);
    await st.purgeOrphanFiles();
    expect(await db.files.get(f)).toBeTruthy();
    expect((await st.deletePageForever(a)).pages).toBe(1);
    expect(await db.files.get(f)).toBeUndefined();
    expect(page(a)).toBeUndefined();
    expect(await db.pages.get(a)).toBeUndefined();
  });

  it('never deletes a live page for good', async () => {
    const a = make('A');
    await st.deletePageForever(a);
    expect(page(a)).toBeTruthy();
  });
});

describe('undo while writing', () => {
  const text = (id: string) => page(id).blocks.map((b) => b.data.text);
  it('groups a split into one step and steps through one page only', () => {
    const a = make('A', 'hello world'), b = make('B', 'x');
    st.groupUndo('New line', () => {
      st.updateBlock(a, 'b-A', { text: 'hello' });
      st.insertBlock(a, 'b-A', 'text', { text: ' world', variant: 'p' }, { focus: false });
    });
    st.updateBlock(b, 'b-B', { text: 'xy' });
    expect(text(a)).toEqual(['hello', ' world']);
    expect(st.undo({ pageId: a, quiet: true })).toBe('New line');
    expect(text(a)).toEqual(['hello world']);
    expect(text(b)).toEqual(['xy']);
    expect(st.undo({ pageId: a, quiet: true })).toBeNull();
    st.redo({ pageId: a, quiet: true });
    expect(text(a)).toEqual(['hello', ' world']);
  });

  it('separates formatting from the typing before it', () => {
    const a = make('A', '');
    st.updateBlock(a, 'b-A', { text: 'hi' });
    st.breakUndo();
    st.updateBlock(a, 'b-A', { text: '**hi**' });
    st.undo();
    expect(text(a)).toEqual(['hi']);
    st.undo();
    expect(text(a)).toEqual(['']);
  });

  it('will not undo past a seal', () => {
    const a = make('A', 'one');
    st.updateBlock(a, 'b-A', { text: 'two' });
    st.putPage(a, { sealed: { at: Date.now() + 1, by: 'Me' } });
    expect(st.undo()).toBeNull();
    expect(text(a)).toEqual(['two']);
  });
});
