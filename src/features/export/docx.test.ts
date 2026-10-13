import { describe, it, expect, beforeEach } from 'vitest';
import JSZip from 'jszip';
import { buildPageDocx, docxToMarkdown, importDocxFile } from './docx';
import { blobToArrayBuffer } from './raster';
import { page, stateWith, VAULT } from '../../../test/calc-fixture';
import { useStore } from '../../store';
import { makeBlock, txt, h } from '../../blocks/defaults';
import type { Notebook } from '../../types';

const NB: Notebook = { id: 'nb1', vaultId: VAULT.id, title: 'Tests', icon: '🧪', color: 'blue', order: 0, createdAt: 0, updatedAt: 0 };

async function documentXml(blob: Blob): Promise<string> {
  const zip = await JSZip.loadAsync(await blobToArrayBuffer(blob)); // jsdom's Blob has no arrayBuffer()
  return zip.file('word/document.xml')!.async('string');
}

/** A small Word file made with the docx library: heading, two paragraphs, a bullet list and a 2×2 table. */
async function sampleDocx(): Promise<Blob> {
  const d = await import('docx');
  const cell = (t: string) => new d.TableCell({ children: [new d.Paragraph(t)] });
  const doc = new d.Document({
    sections: [{
      children: [
        new d.Paragraph({ text: 'Pump inspection', heading: d.HeadingLevel.HEADING_1 }),
        new d.Paragraph({ children: [new d.TextRun('First paragraph with '), new d.TextRun({ text: 'bold', bold: true }), new d.TextRun(' text.')] }),
        new d.Paragraph('Second paragraph.'),
        new d.Paragraph({ text: 'alpha item', bullet: { level: 0 } }),
        new d.Paragraph({ text: 'beta item', bullet: { level: 0 } }),
        new d.Table({ rows: [new d.TableRow({ children: [cell('Tag'), cell('Value')] }), new d.TableRow({ children: [cell('P-101'), cell('12.5')] })] })
      ]
    }]
  });
  return d.Packer.toBlob(doc);
}

describe('buildPageDocx', () => {
  beforeEach(() => {
    stateWith([]);
    useStore.setState({ notebooks: { nb1: NB }, tab: 'writer' });
  });

  it('writes title, headings, calc results, tables and equation numbers into document.xml', async () => {
    const table = makeBlock('table', {
      title: 'Readings',
      columns: [{ id: 'c1', name: 'Point', type: 'text' }, { id: 'c2', name: 'Flow', type: 'number', unit: 'L/s' }],
      rows: [{ id: 'r1', cells: { c1: 'Inlet', c2: '12.5' } }, { id: 'r2', cells: { c1: 'Outlet', c2: '11.9' } }],
      totals: true
    });
    const p = page('p1', 'Beam check', [
      h('Loads', 2),
      txt('The span is **simply supported** with $w L^2 / 8$ at midspan.'),
      makeBlock('checklist', { items: [{ id: 'i1', text: 'Confirm span', done: true, owner: 'JS', due: '2026-11-01' }, { id: 'i2', text: 'Check deflection', done: false }] }),
      makeBlock('callout', { type: 'assumption', text: 'Uniform load along the whole span' }),
      makeBlock('calc', { source: 'L = 4.2 m\nw = 12 kN/m\nM = w*L^2/8' }),
      table,
      makeBlock('equation', { latex: 'M = \\frac{w L^2}{8}', numbered: true })
    ], { header: { Project: 'Skid 7', By: 'JS' }, tags: ['beam'] });
    stateWith([p]);
    useStore.setState({ notebooks: { nb1: NB }, tab: 'writer' });

    const blob = await buildPageDocx(p, { notebook: NB });
    expect(blob.size).toBeGreaterThan(1000);
    const xml = await documentXml(blob);
    expect(xml).toContain('Beam check');
    expect(xml).toContain('Loads');
    expect(xml).toContain('simply supported');
    expect(xml).toContain('Assumption');
    expect(xml).toContain('Confirm span');
    expect(xml).toMatch(/4\.2 m|kN/);
    expect(xml).toContain('26.5'); // M = 12 × 4.2² / 8 = 26.46 kN·m
    expect(xml).toContain('Flow (L/s)');
    expect(xml).toContain('(1)');
    expect(xml).toContain('<w:tbl>');
    expect(xml).toContain('Skid 7');
  });
});

describe('docxToMarkdown', () => {
  it('turns a Word file into Markdown with headings, list items and table cells', async () => {
    const { markdown, images } = await docxToMarkdown(await sampleDocx());
    expect(images).toEqual([]);
    expect(markdown).toMatch(/^# Pump inspection/m);
    expect(markdown).toContain('**bold**');
    expect(markdown).toMatch(/^- alpha item$/m);
    expect(markdown).toMatch(/^- beta item$/m);
    expect(markdown).toMatch(/^\| Tag \| Value \|$/m);
    expect(markdown).toContain('| P-101 | 12.5 |');
  });
});

describe('importDocxFile', () => {
  beforeEach(() => {
    stateWith([]);
    useStore.setState({ notebooks: { nb1: NB }, tab: 'writer' });
  });

  it('creates a page with heading, paragraph, bullet and table blocks and opens it', async () => {
    const blob = await sampleDocx();
    const file = new File([blob], 'inspection.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const id = await importDocxFile(file);
    expect(id).toBeTruthy();
    const s = useStore.getState();
    const pg = s.pages[id!];
    expect(pg.notebookId).toBe('nb1');
    expect(pg.title).toBe('Pump inspection');
    const types = pg.blocks.map((b) => `${b.type}:${b.data.variant ?? ''}`);
    expect(types).toContain('text:p');
    expect(types).toContain('text:bullet');
    expect(pg.blocks.filter((b) => b.type === 'text' && b.data.variant === 'bullet').map((b) => b.data.text)).toEqual(['alpha item', 'beta item']);
    const tbl = pg.blocks.find((b) => b.type === 'table');
    expect(tbl).toBeTruthy();
    expect(tbl!.data.columns.map((c: any) => c.name)).toEqual(['Tag', 'Value']);
    expect(Object.values(tbl!.data.rows[0].cells)).toEqual(['P-101', '12.5']);
    expect(s.ui.route).toEqual({ name: 'page', pageId: id });
  });

  it('keeps a heading below the title as a heading block', async () => {
    const d = await import('docx');
    const doc = new d.Document({ sections: [{ children: [
      new d.Paragraph({ text: 'Report', heading: d.HeadingLevel.HEADING_1 }),
      new d.Paragraph({ text: 'Findings', heading: d.HeadingLevel.HEADING_2 }),
      new d.Paragraph({ text: 'one', bullet: { level: 0 } })
    ] }] });
    const file = new File([await d.Packer.toBlob(doc)], 'report.docx');
    const id = await importDocxFile(file, 'nb1');
    const pg = useStore.getState().pages[id!];
    expect(pg.blocks.some((b) => b.type === 'text' && b.data.variant === 'h2' && b.data.text === 'Findings')).toBe(true);
    expect(pg.blocks.some((b) => b.type === 'text' && b.data.variant === 'bullet' && b.data.text === 'one')).toBe(true);
  });
});
