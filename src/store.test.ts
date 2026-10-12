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
