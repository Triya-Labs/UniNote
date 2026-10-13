import { describe, it, expect } from 'vitest';
import { pageToLatex, texEscape } from './latex';
import { page, stateWith } from '../../../test/calc-fixture';
import { makeBlock, txt, h } from '../../blocks/defaults';

describe('LaTeX export', () => {
  it('renders a page with heading, text, equation, calc, table and checklist', async () => {
    const eq = makeBlock('equation', { latex: 'M = \\frac{w L^2}{8}', numbered: true });
    const p = page('p1', 'Beam check', [
      h('Loads', 2),
      txt(`Hello **bold** and *italic* text, 100% sure & see ((${eq.id})) or $x^2$ with {{M}}.`),
      eq,
      makeBlock('calc', { source: '# inputs\nL = 4.2 m\nw = 12 kN/m\n# result\nM = w*L^2/8' }),
      makeBlock('table', {
        title: 'Spans', columns: [{ id: 'a', name: 'Span', type: 'number', unit: 'm' }, { id: 'b', name: 'Load', type: 'number', unit: 'kN/m' }, { id: 'c', name: 'Moment', type: 'formula', formula: 'Load*Span^2/8', unit: 'kN m' }],
        rows: [{ id: 'r1', cells: { a: '4', b: '10' } }, { id: 'r2', cells: { a: '6', b: '8' } }], totals: true
      }),
      makeBlock('checklist', { items: [{ id: 'i1', text: 'Check deflection', done: false }, { id: 'i2', text: 'Check shear', done: true }] }),
      txt('first', 'bullet'),
      txt('second', 'bullet'),
      makeBlock('callout', { type: 'assumption', text: 'Simply supported' })
    ], { header: { Project: 'P-100', Subject: 'Beam' }, tags: ['steel'] });
    stateWith([p]);
    const { tex, assets } = await pageToLatex(p);
    expect(assets.size).toBe(0);
    expect(tex).toContain('\\documentclass[11pt,a4paper]{article}');
    expect(tex).toContain('\\title{Beam check}');
    expect(tex).toContain('\\subsection*{Loads}');
    expect(tex).toContain('\\textbf{bold}');
    expect(tex).toContain('\\emph{italic}');
    expect(tex).toContain(`\\begin{equation}\\label{eq:${eq.id}}`);
    expect(tex).toContain(`Eq.~\\ref{eq:${eq.id}}`);
    expect(tex).toContain('$x^2$');
    expect(tex).toContain('\\begin{align*}');
    expect(tex).toContain('4.2');
    expect(tex).toMatch(/\\mathrm\{m\}/);
    expect(tex).not.toMatch(/\\begin\{align\*\}\s*\\intertext/);
    expect(tex).toContain('\\noindent\\emph{inputs}');
    expect(tex).toContain('\\intertext{result}');
    expect(tex).toContain('\\begin{tabular}');
    expect(tex).toContain('\\toprule');
    expect(tex).toContain('\\textbf{sum 56}');
    expect(tex).toContain('$\\square$');
    expect(tex).toContain('$\\boxtimes$');
    expect(tex).toContain('\\begin{itemize}\n  \\item first\n  \\item second\n\\end{itemize}');
    expect(tex).toContain('\\begin{quote}\\textbf{Assumption:} Simply supported\\end{quote}');
    expect(tex).toContain('\\textbf{Project} & P-100');
    expect(tex).toContain('\\#steel');
    // Prose is escaped: no bare % or & outside math / comments.
    const prose = tex.split('\n').find((l) => l.includes('Hello'))!;
    expect(prose).toContain('100\\% sure \\& see');
    expect(prose).not.toMatch(/[^\\]%/);
    // {{M}} shows the computed moment.
    expect(prose).toMatch(/26\.5/);
    expect(tex.trim().endsWith('\\end{document}')).toBe(true);
  });

  it('escapes LaTeX specials', () => {
    expect(texEscape('a_b & 5% #1 {x} ~ ^ \\')).toBe('a\\_b \\& 5\\% \\#1 \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}');
  });

  it('can emit just the body', async () => {
    const p = page('p2', 'Body', [txt('plain')]);
    stateWith([p]);
    const { tex } = await pageToLatex(p, { standalone: false });
    expect(tex).not.toContain('\\documentclass');
    expect(tex).toContain('plain');
  });
});
