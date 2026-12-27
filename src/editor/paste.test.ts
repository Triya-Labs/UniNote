import { describe, expect, it } from 'vitest';
import { textToBlocks } from './paste';
import { changeEnd } from './undo';

const kinds = (r: ReturnType<typeof textToBlocks>) => r?.blocks.map((b) => (b.type === 'text' ? b.data.variant : b.type));

describe('pasted text', () => {
  it('leaves a single plain paragraph to the browser', () => {
    expect(textToBlocks({ text: 'just words' })).toBeNull();
    expect(textToBlocks({ text: 'just words', html: '<meta charset="utf-8"><span>just words</span>' })).toBeNull();
    expect(textToBlocks({ text: '-5 mm', emptyLine: true })).toBeNull();
    expect(textToBlocks({ text: 'two\nlines' })).toBeNull();
  });

  it('reads Markdown, keeping the first heading and line breaks', () => {
    const r = textToBlocks({ text: '# Title\n\nline one\nline two\n\n- a\n  - b\n1. c\n\n- [x] done\n\n> quoted\n\n```py\nx = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |' });
    expect(kinds(r)).toEqual(['h1', 'p', 'bullet', 'bullet', 'numbered', 'checklist', 'quote', 'code', 'table']);
    expect(r!.blocks[1].data.text).toBe('line one\nline two');
    expect(r!.blocks[3].data.indent).toBe(1);
  });

  it('understands ChatGPT maths and bullet characters', () => {
    const r = textToBlocks({ text: 'With \\(a^2\\):\n\n\\[\nE = mc^2\n\\]\n\n• first\n• second' });
    expect(kinds(r)).toEqual(['p', 'equation', 'bullet', 'bullet']);
    expect(r!.blocks[0].data.text).toBe('With $a^2$:');
    expect(r!.blocks[1].data.latex).toBe('E = mc^2');
  });

  it('makes a table from spreadsheet cells', () => {
    const r = textToBlocks({ text: 'Load\tDeflection\r\n10\t1.2\r\n20\t2.4\r\n', html: '<table><tr><td>Load</td><td>Deflection</td></tr><tr><td>10</td><td>1.2</td></tr><tr><td>20</td><td>2.4</td></tr></table>' });
    expect(kinds(r)).toEqual(['table']);
    expect(r!.blocks[0].data.columns.map((c: any) => [c.name, c.type])).toEqual([['Load', 'number'], ['Deflection', 'number']]);
    expect(r!.blocks[0].data.rows.length).toBe(2);
  });

  it('does not take tab-indented text for a table', () => {
    expect(kinds(textToBlocks({ text: '\tone\n\ttwo' }))).not.toEqual(['table']);
  });

  it('keeps structure from a web page or Google Docs', () => {
    const r = textToBlocks({
      text: 'Head\nplain bold\none\ntwo',
      html: '<b style="font-weight:normal"><h2>Head</h2><p><span>plain </span><span style="font-weight:700">bold</span></p><ul><li><p>one</p></li><ul><li>two</li></ul></ul><p><img src="https://x/y.png"></p></b>'
    });
    expect(kinds(r)).toEqual(['h2', 'p', 'bullet', 'bullet']);
    expect(r!.blocks[1].data.text).toBe('plain **bold**');
    expect(r!.blocks[3].data.indent).toBe(1);
    expect(r!.skippedImages).toBe(1);
  });

  it('keeps code as code', () => {
    const py = '# load the data\nimport numpy as np\ndef f(x):\n    return x ** 2';
    expect(kinds(textToBlocks({ text: py }))).toEqual(['code']);
    expect(textToBlocks({ text: py, html: '<div><div>x</div><div>y</div></div>', vscode: '{"mode":"python"}' })!.blocks[0].data).toMatchObject({ code: py, language: 'python' });
    expect(kinds(textToBlocks({ text: 'L = 4.2 m\nw = 12 kN/m\n\nM = w*L^2/8' }))).not.toContain('code');
  });
});

describe('caret after undo', () => {
  it('lands at the end of what changed', () => {
    expect(changeEnd('hello wor', 'hello ')).toBe(6);
    expect(changeEnd('a**b**c', 'abc')).toBe(2);
    expect(changeEnd('ab', 'abXYc')).toBe(5);
  });
});
