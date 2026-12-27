import { beforeEach, describe, expect, it } from 'vitest';
import { page, stateWith } from '../../../test/calc-fixture';
import { makeBlock, txt, cloneBlocks } from '../../blocks/defaults';
import { useStore, undo } from '../../store';
import type { StudyCard } from '../../types';
import { dueCards, newSchedule, schedule } from './srs';
import { draftFrom } from './cards';
import { collect, notebookEquations, sheetState } from './formulas';

describe('review schedule', () => {
  it('spaces out right answers and starts over after a miss', () => {
    let c = newSchedule('2026-01-01');
    c = schedule(c, 'good', '2026-01-01');
    expect(c.due).toBe('2026-01-02');
    c = schedule(c, 'good', '2026-01-02');
    expect(c.due).toBe('2026-01-05');
    c = schedule(c, 'good', '2026-01-05');
    expect(c.interval).toBe(8); // 3 × 2.5
    const missed = schedule(c, 'again', '2026-01-13');
    expect(missed).toMatchObject({ due: '2026-01-13', reps: 0, lapses: 1, interval: 0 });
    expect(missed.ease).toBeCloseTo(2.3);
  });
  it('orders hard < good < easy and always moves forward', () => {
    const c = { due: '', interval: 1, ease: 1.3, reps: 5, lapses: 0 };
    const [h, g, e] = (['hard', 'good', 'easy'] as const).map((x) => schedule(c, x, '2026-01-01').interval);
    expect(h).toBeGreaterThan(1);
    expect(g).toBeGreaterThanOrEqual(h);
    expect(e).toBeGreaterThanOrEqual(g);
  });
  it('lists only cards that are due, longest overdue first', () => {
    const card = (id: string, due: string) => ({ id, due, createdAt: 0 }) as StudyCard;
    expect(dueCards([card('a', '2026-01-03'), card('b', '2026-01-01'), card('c', '2026-01-02')], '2026-01-02').map((c) => c.id)).toEqual(['b', 'c']);
  });
});

describe('card drafts', () => {
  it('asks for a labelled formula and splits "term: meaning"', () => {
    const eq = makeBlock('equation', { latex: 'F = ma', label: 'newton-2', numbered: true });
    const def = txt('Yield strength: stress at 0.2 % offset');
    const p = page('p', 'Mechanics', [eq, def]);
    expect(draftFrom(p, eq)).toMatchObject({ front: 'Formula: newton 2', back: '$$F = ma$$', pageId: 'p', blockId: eq.id });
    expect(draftFrom(p, def)).toMatchObject({ front: 'Yield strength', back: 'stress at 0.2 % offset' });
  });
});

describe('formula sheet', () => {
  beforeEach(() => useStore.setState({ tab: 'writer' }));
  it('collects, notices changes, updates, and undoes in one step', () => {
    const e1 = makeBlock('equation', { latex: 'a', numbered: true }), e2 = makeBlock('equation', { latex: 'b', numbered: true });
    const lone = makeBlock('equation', { latex: 'x', numbered: false });
    const hint = txt('');
    const st = stateWith([page('p1', 'Lecture 1', [e1, lone, e2]), page('s', 'Sheet', [hint], { kind: 'formula' }), page('s2', 'Other sheet', [makeBlock('equation', { latex: 'z', numbered: true })], { kind: 'formula' })]);
    const sheet = () => useStore.getState().pages.s;
    const found = () => notebookEquations(sheet(), Object.values(useStore.getState().pages));
    expect(found()).toHaveLength(2);
    expect(collect(st.pages.s, found())).toBe(true);
    expect(sheet().blocks.map((b) => b.data.latex ?? b.data.text)).toEqual(['[[Lecture 1]]', 'a', 'b']);
    const p1 = useStore.getState().pages.p1;
    useStore.setState({ pages: { ...useStore.getState().pages, p1: { ...p1, blocks: p1.blocks.map((b) => (b.id === e1.id ? { ...b, data: { ...b.data, latex: 'a2' } } : b)) } } });
    expect(sheetState(sheet(), found())).toMatchObject({ missing: [], changed: [{ eq: { id: e1.id } }] });
    collect(sheet(), found());
    expect(sheet().blocks[1].data.latex).toBe('a2');
    expect(collect(sheet(), found())).toBe(false);
    undo({ pageId: 's', quiet: true });
    expect(sheet().blocks[1].data.latex).toBe('a');
  });
});

describe('copied blocks', () => {
  it('keep pointing at each other, and at originals outside the copy', () => {
    const t = makeBlock('table', { name: 'x' });
    const plot = makeBlock('plot', { mode: 'table', tableBlockId: t.id });
    const ref = txt(`see ((${t.id})) and ((zzzzzzzzzzzz))`);
    const [t2, plot2, ref2] = cloneBlocks([t, plot, ref]);
    expect(t2.id).not.toBe(t.id);
    expect(plot2.data.tableBlockId).toBe(t2.id);
    expect(ref2.data.text).toBe(`see ((${t2.id})) and ((zzzzzzzzzzzz))`);
    expect(cloneBlocks([plot])[0].data.tableBlockId).toBe(t.id);
  });
});
