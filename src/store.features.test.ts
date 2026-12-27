// Selected blocks, find and replace, tags, sample notes, recordings and calendar files, against the store.
import { beforeEach, describe, expect, it } from 'vitest';
import { page, stateWith, VAULT } from '../test/calc-fixture';
import { makeBlock, txt } from './blocks/defaults';
import { useStore, moveBlocks, removeBlocks, transferBlocks, undo, updateBlock, createPage, updatePage, trashedPages, vaultPages, clearHistoryStacks } from './store';
import { findIn, findHits, replaceAll } from './features/find/replace';
import { allTags, renameTag } from './features/tags/tags';
import { trackEdits, audioLinks } from './blocks/media/session';
import { actionItems } from './features/registers/ActionsView';
import { actionsToIcs, dueNow } from './features/registers/ics';
import { outdated, autoPrefix } from './features/export/folder';
import { pageWords } from './util/words';
import { chooseUseCase, removeSample, sampleContent, hasSample } from './sample';
import { buildSeed } from './seed';
import { db } from './db';
import type { Notebook, Page } from './types';

const st = () => useStore.getState();
const texts = (id: string) => st().pages[id].blocks.map((b) => b.data.text);
const nb = (id: string, extra: Partial<Notebook> = {}): Notebook => ({ id, vaultId: VAULT.id, title: id, icon: '', color: '', order: 0, createdAt: 0, updatedAt: 0, ...extra });

function open(pages: Page[]) {
  clearHistoryStacks();
  stateWith(pages);
  useStore.setState({ tab: 'writer', views: [], cards: {}, recents: [], notebooks: { nb1: nb('nb1'), j: nb('j', { system: 'journal' }), s: nb('s', { system: 'scratch' }) } });
}

describe('several blocks at once', () => {
  const abcde = () => ['a', 'b', 'c', 'd', 'e'].map((t) => ({ ...txt(t), id: 'blk' + t }));
  beforeEach(() => open([page('p1', 'One', abcde()), page('p2', 'Two', [txt('z')])]));
  it('move together and keep their order', () => {
    moveBlocks('p1', ['blkd', 'blkb'], 0);
    expect(texts('p1')).toEqual(['b', 'd', 'a', 'c', 'e']);
    undo({ pageId: 'p1', quiet: true });
    moveBlocks('p1', ['blka', 'blkb'], 4);
    expect(texts('p1')).toEqual(['c', 'd', 'a', 'b', 'e']);
  });
  it('delete in one undo step, leaving a line to write on', () => {
    expect(removeBlocks('p1', ['blka', 'blkc'])).toBe(2);
    expect(texts('p1')).toEqual(['b', 'd', 'e']);
    undo({ pageId: 'p1', quiet: true });
    expect(texts('p1')).toEqual(['a', 'b', 'c', 'd', 'e']);
    removeBlocks('p1', ['blka', 'blkb', 'blkc', 'blkd', 'blke']);
    expect(st().pages.p1.blocks.length).toBeGreaterThan(0);
  });
  it('go to another page, or are copied there', () => {
    expect(transferBlocks('p1', ['blkb', 'blkc'], 'p2')).toBe(2);
    expect(texts('p1')).toEqual(['a', 'd', 'e']);
    expect(texts('p2')).toEqual(['z', 'b', 'c']);
    transferBlocks('p1', ['blka'], 'p2', true);
    expect(texts('p1')).toEqual(['a', 'd', 'e']);
    expect(texts('p2')).toEqual(['z', 'b', 'c', 'a']);
  });
});

describe('find and replace', () => {
  it('leaves link targets, references and citation ids alone', () => {
    const t = 'pump [[Pump room|pump]] @[pump](pumpid123456) ((pumpblock123))';
    expect(findIn(t, { query: 'pump' }).map(([a]) => a)).toEqual([0, 17, 26]);
    expect(findIn('pumps pump', { query: 'pump', wholeWord: true })).toEqual([[6, 10]]);
    expect(findIn('Pump pump', { query: 'Pump', matchCase: true })).toHaveLength(1);
  });
  it('replaces across pages, skips issued pages and undoes everything', () => {
    open([page('p1', 'A', [txt('old old'), makeBlock('checklist', { items: [{ id: 'i', text: 'old', done: false }] })]), page('p2', 'B', [txt('old')]), page('p3', 'C', [txt('old')], { locked: true, status: 'issued' })]);
    const hits = findHits(vaultPages(), { query: 'old' });
    expect(hits.reduce((n, h) => n + h.count, 0)).toBe(4);
    expect(hits.reduce((n, h) => n + h.locked, 0)).toBe(1);
    const r = replaceAll(['p1', 'p2', 'p3'], { query: 'old' }, '$1 new');
    expect(r.pages).toEqual(['p1', 'p2']);
    expect(texts('p1')[0]).toBe('$1 new $1 new');
    expect(texts('p3')).toEqual(['old']);
    r.undoAll();
    expect(texts('p1')[0]).toBe('old old');
    expect(texts('p2')).toEqual(['old']);
  });
});

describe('tags', () => {
  it('rename and merge in page tags, text and saved searches, with undo', () => {
    open([page('p1', 'A', [txt('see #steel and #steelwork')], { tags: ['steel', 'metal'] }), page('p2', 'B', [txt('#metal')])]);
    useStore.setState({ views: [{ id: 'v', vaultId: VAULT.id, name: 'S', query: 'tag:steel is:open' }] });
    const r = renameTag('steel', 'metal');
    expect(r).toMatchObject({ changed: 1, kept: 0 });
    expect(st().pages.p1.tags).toEqual(['metal']);
    expect(texts('p1')).toEqual(['see #metal and #steelwork']);
    expect(st().views[0].query).toBe('tag:metal is:open');
    expect(allTags()).toEqual([{ tag: 'metal', pages: 2 }, { tag: 'steelwork', pages: 1 }]);
    r.undo();
    expect(st().pages.p1.tags).toEqual(['steel', 'metal']);
    expect(texts('p1')).toEqual(['see #steel and #steelwork']);
  });
});

describe('recording', () => {
  it('stamps each block when it is first written, and forgets deleted ones', () => {
    open([page('p1', 'Lecture', [{ ...makeBlock('audio'), id: 'aud' }, { ...txt(''), id: 'one' }, { ...txt(''), id: 'two' }, { ...txt('before'), id: 'old' }].map((b) => ({ ...b, updatedAt: 1 })))]);
    let t = 4;
    const tr = trackEdits('p1', 'aud', () => t);
    updateBlock('p1', 'one', { text: 'x' });
    t = 9;
    updateBlock('p1', 'one', { text: 'xy' });
    updateBlock('p1', 'two', { text: 'z' });
    updateBlock('p1', 'aud', { caption: 'c' });
    expect(tr.links()).toEqual([{ blockId: 'one', t: 4 }, { blockId: 'two', t: 9 }]);
    removeBlocks('p1', ['one']);
    expect(tr.links()).toEqual([{ blockId: 'two', t: 9 }]);
    tr.stop();
    expect(audioLinks([{ ...makeBlock('audio', { fileId: 'f', links: [{ blockId: 'two', t: 9 }] }), id: 'aud' }]).get('two')).toEqual({ audioId: 'aud', t: 9 });
  });
});

describe('due actions', () => {
  it('become calendar entries with escaped, folded lines', () => {
    const p = page('p1', 'Review, part 1', [makeBlock('checklist', { items: [
      { id: 'a', text: 'Send **calc**; ask for a check, then file it with the rest of the drawings and tell the site', done: false, due: '2026-12-31', owner: 'Me' },
      { id: 'b', text: 'Done one', done: true, due: '2026-12-01' }, { id: 'c', text: 'No date', done: false, owner: 'Me' }
    ] })]);
    open([p]);
    const items = actionItems(st().pages, VAULT.id);
    const ics = actionsToIcs(items, new Date(Date.UTC(2026, 0, 1)));
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.replace(/\r\n /g, '')).toContain('SUMMARY:Send calc\\; ask for a check\\, then file it');
    expect(dueNow(items, '2026-12-31')).toBe(1);
    expect(dueNow(items, '2026-12-30')).toBe(0);
  });
});

describe('small things', () => {
  it('counts words in prose only', () => {
    expect(pageWords([txt('Two **words** $x + y$'), makeBlock('calc', { source: 'a = 1' }), makeBlock('callout', { type: 'note', text: "don't count 3.5 twice" })])).toBe(6);
  });
  it('keeps the newest automatic backups and touches no other file', () => {
    const id = 'abcd1234';
    const pre = autoPrefix('My Vault', id);
    const names = [1, 2, 3, 4].map((d) => `${pre}2026-01-0${d}.zip`);
    expect(outdated([...names, 'thesis.docx', 'UniNote-auto-my-vault-zzzz-2020-01-01.zip', 'UniNote-2020-01-01.zip'], id, 2)).toEqual([names[1], names[0]]);
  });
});

describe('sample notes', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    open([]);
    const seed = buildSeed(VAULT.id, 'engineer', 'j');
    const by = <T extends { id: string }>(xs: T[]) => Object.fromEntries(xs.map((x) => [x.id, x]));
    useStore.setState({ pages: by(seed.pages), notebooks: { ...st().notebooks, ...by(seed.notebooks) }, sources: by(seed.sources), views: seed.views, vaults: [{ ...VAULT, name: 'Work' }] });
  });
  it('leave in one step, stay out of the person’s own notes, and come back with Undo', async () => {
    const proj = sampleContent().notebooks[1];
    const mine = createPage({ notebookId: proj.id, title: 'Mine' });
    const before = vaultPages().length;
    await removeSample();
    expect(vaultPages().map((p) => p.id)).toEqual([mine]);
    expect(st().notebooks[proj.id].trashed).toBeFalsy();
    expect(st().views).toHaveLength(0);
    expect(hasSample()).toBe(true); // the notebook that holds the person's page is still there
    st().toasts.at(-1)!.action!.run();
    await new Promise((r) => setTimeout(r, 20));
    expect(vaultPages()).toHaveLength(before);
    expect(trashedPages()).toHaveLength(0);
  });
  it('are swapped for another use, keeping pages someone edited', async () => {
    const edited = vaultPages().find((p) => p.kind === 'meeting')!;
    await new Promise((r) => setTimeout(r, 2));
    updatePage(edited.id, { title: 'My review' });
    await chooseUseCase('student');
    const titles = vaultPages().map((p) => p.title);
    expect(titles).toContain('My review');
    expect(titles).toContain('Statics formula sheet');
    expect(titles.some((t) => t.startsWith('Beam B3'))).toBe(false);
    expect(st().vaults[0]).toMatchObject({ name: 'Studies', settings: { useCase: 'student' } });
  });
});
