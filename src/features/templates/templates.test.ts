import { describe, expect, it } from 'vitest';
import { page, stateWith } from '../../../test/calc-fixture';
import { evaluatePage, type CalcLine } from '../../calc/engine';
import { makeBlock, txt } from '../../blocks/defaults';
import { buildSeed } from '../../seed';
import type { Page, UseCase } from '../../types';
import { EXAMPLES } from './gallery';
import { readTemplate, templateOf } from './share';

function lines(p: Page, all = [p]): Record<string, CalcLine> {
  const pc = evaluatePage(p, stateWith(all));
  const out: Record<string, CalcLine> = {};
  for (const b of p.blocks) for (const l of pc.blocks.get(b.id) ?? []) if (l.kind !== 'blank') out[l.name ?? l.raw.trim()] = l;
  return out;
}
const sheet = (id: string) => lines(page('p', id, EXAMPLES.find((x) => x.id === id)!.blocks()));

describe('worked examples', () => {
  it.each(EXAMPLES.map((x) => [x.id, x] as const))('%s evaluates cleanly and every check passes', (_id, x) => {
    const ls = Object.values(lines(page('p', x.title, x.blocks())));
    expect(ls.filter((l) => l.error || l.warn || l.blockedBy).map((l) => `${l.raw}: ${l.error ?? l.warn ?? l.blockedBy}`)).toEqual([]);
    expect(ls.filter((l) => l.check && !l.check.ok).map((l) => l.raw)).toEqual([]);
    expect(ls.length).toBeGreaterThan(4);
  });
  // Results worked out by hand, apart from the app.
  it.each([
    ['beam-udl', 'delta', '4.87 mm'], ['rc-beam', 'A_s', '1018 mm²'], ['footing', 'B_req', '2.07 m'], ['column', 'N_cr', '1234 kN'], ['channel', 'Q', '2.27 m³/s'],
    ['shaft', 'tau', '18.6 MPa'], ['bolt', 'T_i', '226 N·m'], ['vessel', 't_min', '6.44 mm'], ['pump', 'P_s', '6.04 kW'], ['bearing', 'L_10', '7766 hour'],
    ['voltage-drop', 'dV', '5.51 V'], ['motor-current', 'I_FL', '40.1 A'], ['rc-filter', 'f_c', '1.59 kHz'], ['pf-correction', 'Q_c', '55.3 kVA'],
    ['pipe-drop', 'dp', '35.2 kPa'], ['exchanger', 'A_o', '6.95 m²'], ['cstr', 'V_r', '16 m³'], ['dilution', 'V_1', '83.3 mL']
  ])('%s: %s = %s', (id, name, want) => {
    expect(sheet(id)[name].display).toBe(want);
  });
});

describe('sample notes', () => {
  it.each(['engineer', 'student', 'researcher', 'professional'] as UseCase[])('%s: calculations evaluate and links resolve', (use) => {
    const seed = buildSeed('vault1', use, 'journal1');
    const titles = new Set(seed.pages.map((p) => p.title));
    for (const p of seed.pages) {
      expect(Object.values(lines(p, seed.pages)).filter((l) => l.error).map((l) => `${p.title}: ${l.raw}: ${l.error}`)).toEqual([]);
      for (const m of JSON.stringify(p.blocks).matchAll(/\[\[([^\]|]+)/g)) expect(titles).toContain(m[1]);
      expect(p.sample).toBe(p.updatedAt);
    }
  });
});

describe('shared templates', () => {
  it('keep the layout and drop names, sources and attachments', () => {
    const table = makeBlock('table', { cellSources: { r: {} } });
    const blocks = [
      txt('See @[EN 1993](abc123def456) clause 3'),
      table, makeBlock('plot', { mode: 'table', tableBlockId: table.id }),
      makeBlock('checklist', { items: [{ id: 'i1', text: 'Isolate', done: true, doneBy: 'Priya', doneAt: 5, owner: 'Priya' }], signoff: { by: 'Priya', at: 5 } }),
      makeBlock('calc', { source: 'a = 1 m', lineSources: { a: [{ sourceId: 'abc123def456' }] } }),
      makeBlock('stamp', { kind: 'signature', at: 5, by: 'Priya', place: { lat: 1, lon: 2 } }),
      makeBlock('image', { fileId: 'file1', caption: 'Nameplate' }),
      { ...txt('cited'), sources: [{ sourceId: 'abc123def456' }] }
    ];
    const text = JSON.stringify(templateOf({ name: 'Inspection', header: ['Site'], blocks }));
    for (const leak of ['Priya', 'abc123def456', 'file1', '"lat"']) expect(text).not.toContain(leak);
    const back = readTemplate(JSON.parse(text));
    expect(back).toMatchObject({ name: 'Inspection', header: ['Site'] });
    expect(back.blocks.map((b) => b.type)).toEqual(blocks.map((b) => b.type));
    expect(back.blocks[0].data.text).toBe('See EN 1993 clause 3');
    expect(back.blocks[2].data.tableBlockId).toBe(back.blocks[1].id);
    expect(back.blocks[1].id).not.toBe(table.id);
  });
  it('refuses other files and repairs odd blocks', () => {
    expect(() => readTemplate({ format: 'x' })).toThrow(/not a UniNote template/);
    expect(() => readTemplate({ format: 'uninote-template', version: 2, blocks: [] })).toThrow(/newer version/);
    const k = readTemplate({ format: 'uninote-template', version: 1, name: 7, header: [1, 'A'], blocks: [null, { type: 'evil' }, { type: 'text', data: { text: { a: 1 } } }, { type: 'checklist', data: { items: 'no' } }] });
    expect(k).toMatchObject({ name: 'Template', header: ['A'] });
    expect(k.blocks.map((b) => b.data)).toMatchObject([{ text: '' }, { items: [{ done: false }] }]);
  });
});
