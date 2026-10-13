import { describe, it, expect } from 'vitest';
import { parseMarkdown, pageMarkdownWithAssets } from './markdown';
import { page } from '../../../test/calc-fixture';
import { makeBlock, txt, h } from '../../blocks/defaults';

describe('markdown import/export', () => {
  it('parses headings, lists, checklists, code, math and callouts into blocks', () => {
    const md = '# Title\n\nA paragraph with $x^2$.\n\n- one\n- two\n\n- [ ] do this\n\n```python\nprint(1)\n```\n\n$$\nE = mc^2\n$$\n';
    const r = parseMarkdown(md);
    expect(r.title).toBe('Title');
    const types = r.blocks.map((b) => b.type);
    expect(types).toContain('text');
    expect(types).toContain('checklist');
    expect(types).toContain('code');
    expect(types).toContain('equation');
  });
  it('round-trips a simple page', () => {
    const p = page('p1', 'Round trip', [h('Section', 2), txt('Hello **world**'), makeBlock('checklist', { items: [{ id: 'i1', text: 'tick me', done: true }] }), makeBlock('code', { language: 'js', code: 'x = 1' })]);
    const md = pageMarkdownWithAssets(p, new Map());
    const back = parseMarkdown(md);
    expect(back.title).toBe('Round trip');
    expect(back.blocks.some((b) => b.type === 'text' && /Hello \*\*world\*\*/.test(b.data.text))).toBe(true);
    expect(back.blocks.find((b) => b.type === 'checklist')?.data.items[0]).toMatchObject({ text: 'tick me', done: true });
    expect(back.blocks.find((b) => b.type === 'code')?.data.code).toBe('x = 1');
  });
});

describe('typed properties in front matter', () => {
  it('round-trips prop.<key> fields', () => {
    const p = page('p1', 'Props', [txt('x')], { props: { 'equipment-no': 'P-101', 'uninote.review': '1' } });
    const md = pageMarkdownWithAssets(p, new Map());
    expect(md).toContain('"prop.equipment-no": "P-101"');
    expect(md).not.toContain('uninote.review');
    const back = parseMarkdown(md);
    expect(back.props).toEqual({ 'equipment-no': 'P-101' });
  });
});
