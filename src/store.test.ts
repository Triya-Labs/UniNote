import { describe, it, expect } from 'vitest';
import { nextRev } from './store';

describe('revision letters', () => {
  it('counts A…Z then AA, AB … like spreadsheet columns', () => {
    expect(nextRev('A')).toBe('B');
    expect(nextRev('Y')).toBe('Z');
    expect(nextRev('Z')).toBe('AA');
    expect(nextRev('AZ')).toBe('BA');
    expect(nextRev('ZZ')).toBe('AAA');
    expect(nextRev('')).toBe('B');
  });
});

describe('sealed pages', () => {
  it('prefixes a block added after the seal with a dated addendum stamp', async () => {
    const { useStore, createPage, sealPage, insertBlock } = await import('./store');
    const { VAULT } = await import('../test/calc-fixture');
    useStore.setState({ vaults: [VAULT], vaultId: VAULT.id, pages: {}, notebooks: { nb1: { id: 'nb1', vaultId: VAULT.id, title: 'N', icon: '', color: '', order: 0, createdAt: 0, updatedAt: 0 } }, sources: {}, customKinds: [], ready: true, tab: 'writer' });
    const id = createPage({ notebookId: 'nb1', title: 'Lab day', kind: 'experiment' });
    sealPage(id);
    const before = useStore.getState().pages[id].blocks.length;
    insertBlock(id, null, 'text', { text: 'later note' }, { focus: false });
    const blocks = useStore.getState().pages[id].blocks;
    expect(blocks.length).toBe(before + 2);
    expect(blocks[blocks.length - 2].type).toBe('stamp');
    expect(blocks[blocks.length - 2].data.kind).toBe('addendum');
    insertBlock(id, null, 'text', { text: 'same addendum' }, { focus: false });
    expect(useStore.getState().pages[id].blocks.length).toBe(before + 3); // no second stamp within the same half hour
  });
});

describe('undo / redo of block operations', () => {
  it('steps back and forward over insert, move, turn-into and delete', async () => {
    const st = await import('./store');
    const { VAULT } = await import('../test/calc-fixture');
    st.useStore.setState({ vaults: [VAULT], vaultId: VAULT.id, pages: {}, notebooks: { nb1: { id: 'nb1', vaultId: VAULT.id, title: 'N', icon: '', color: '', order: 0, createdAt: 0, updatedAt: 0 } }, sources: {}, customKinds: [], ready: true, tab: 'writer' });
    st.clearHistoryStacks();
    const id = st.createPage({ notebookId: 'nb1', title: 'U', kind: 'free' });
    const blocks = () => st.useStore.getState().pages[id].blocks;
    const first = blocks()[0].id;
    const b2 = st.insertBlock(id, first, 'callout', { type: 'note', text: 'hi' }, { focus: false });
    expect(blocks().map((b) => b.type)).toEqual(['text', 'callout']);
    st.moveBlock(id, b2, 0);
    expect(blocks()[0].id).toBe(b2);
    st.replaceBlock(id, b2, 'quote', { text: 'hi' });
    expect(blocks()[0].type).toBe('quote');
    st.removeBlock(id, b2, { silent: true });
    expect(blocks().map((b) => b.type)).toEqual(['text']);
    expect(st.undo()).toBe('Delete quote');
    expect(blocks()[0].type).toBe('quote');
    expect(st.undo()).toBe('Turn into quote');
    expect(blocks()[0].type).toBe('callout');
    expect(st.undo()).toBe('Move block');
    expect(blocks()[1].id).toBe(b2);
    expect(st.undo()).toBe('Add block');
    expect(blocks().length).toBe(1);
    expect(st.redo()).toBe('Add block');
    expect(st.redo()).toBe('Move block');
    expect(blocks()[0].id).toBe(b2);
  });

  it('coalesces rapid data edits to one block into a single entry', async () => {
    const st = await import('./store');
    const { VAULT } = await import('../test/calc-fixture');
    st.useStore.setState({ vaults: [VAULT], vaultId: VAULT.id, pages: {}, notebooks: { nb1: { id: 'nb1', vaultId: VAULT.id, title: 'N', icon: '', color: '', order: 0, createdAt: 0, updatedAt: 0 } }, sources: {}, customKinds: [], ready: true, tab: 'writer' });
    st.clearHistoryStacks();
    const id = st.createPage({ notebookId: 'nb1', title: 'U2', kind: 'free' });
    const tid = st.insertBlock(id, null, 'table', { columns: [{ id: 'c', name: 'x', type: 'number' }], rows: [] }, { focus: false });
    st.clearHistoryStacks();
    for (let i = 1; i <= 5; i++) st.updateBlock(id, tid, { rows: [{ id: 'r', cells: { c: String(i) } }] });
    expect(st.useStore.getState().pages[id].blocks[1].data.rows[0].cells.c).toBe('5');
    expect(st.undo()).toBe('Edit table');
    expect(st.useStore.getState().pages[id].blocks[1].data.rows.length).toBe(0);
    expect(st.canUndo()).toBe(false);
  });
});
