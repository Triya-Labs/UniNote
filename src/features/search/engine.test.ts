import { describe, it, expect } from 'vitest';
import { parseQuery, search } from './engine';
import { page, stateWith } from '../../../test/calc-fixture';
import { makeBlock, txt } from '../../blocks/defaults';
import type { Notebook } from '../../types';

function fixture() {
  const p1 = page('p1', 'Beam B3', [txt('Nozzle reinforcement and cavitation checks'), makeBlock('calc', { source: 'E = 200 GPa' }), makeBlock('calc', { source: 'P = 3 bar' })], { kind: 'calc', status: 'issued' });
  const p2 = page('p2', 'Lab day', [makeBlock('callout', { type: 'assumption', text: 'Ambient is 20 °C' }), makeBlock('sketch', { strokes: [], paper: 'grid', height: 100, caption: 'rig layout' })], { kind: 'experiment' });
  const s = stateWith([p1, p2]);
  return { ...s, notebooks: { nb1: { id: 'nb1', vaultId: 'vault1', title: 'Pump skid 2025', icon: '', color: '', order: 0, createdAt: 0, updatedAt: 0 } as Notebook } };
}

describe('search', () => {
  it('finds words with block context', () => {
    const r = search('cavitation', fixture());
    expect(r.hits.length).toBe(1);
    expect(r.hits[0].pageId).toBe('p1');
    expect(r.hits[0].snippet).toMatch(/cavitation/i);
  });
  it('compares quantities across units', () => {
    const st = fixture();
    expect(search('> 10 bar', st).hits.map((h) => h.detail)).toEqual([expect.stringMatching(/E = 200 GPa/)]);
    const both = search('> 2 bar', st);
    expect(both.hits.length).toBe(2);
    expect(both.hits.map((h) => h.detail).join(' ')).toMatch(/P = 3 bar/);
    expect(search('> 5 bar', st).hits.length).toBe(1);
  });
  it('parses filters: kind, status, is, has', () => {
    const st = fixture();
    const q = parseQuery('kind:calc status:issued', st);
    expect(q.kinds?.ids.has('calc')).toBe(true);
    expect(q.statuses).toEqual(['issued']);
    expect(search('kind:calc status:issued', st).pageCount).toBe(1);
    expect(search('is:assumption open', st).hits[0]?.pageId).toBe('p2');
    expect(search('has:sketch', st).hits[0]?.pageId).toBe('p2');
    expect(search('rig', st).hits[0]?.blockType).toBe('sketch'); // captions are what search finds
  });
});

describe('typed properties', () => {
  it('filters by notebook-defined property with prop:key=value', () => {
    const st = fixture();
    st.notebooks.nb1.properties = [{ key: 'equipment-no', label: 'Equipment no.', type: 'text' }];
    st.pages.p1.props = { 'equipment-no': 'P-101' };
    st.pages.p2.props = { 'equipment-no': 'HX-2' };
    expect(search('prop:equipment-no=p-101', st).pageCount).toBe(1);
    expect(search('"prop:Equipment no.=HX"', st).hits[0]?.pageId).toBe('p2'); // label with spaces: quote the whole filter
    expect(search('prop:equipment-no', st).pageCount).toBe(2);
    // plain words also find property values
    expect(search('HX-2', st).hits[0]?.pageId).toBe('p2');
  });
});
