import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { md5 } from '../../util/md5';
import { parseEnex } from './evernote';
import { looksLikeNotion, notionNotes, unpack } from './notion';
import { parseMht, splitPages, oneNoteNotes } from './onenote';
import type { Note } from './notes';

const ID = (c: string) => c.repeat(32);
const outline = (ns: Note[]): any[] => ns.map((n) => (n.children.length ? [n.title, outline(n.children)] : n.title));
const text = (n: Note) => n.parsed.blocks.map((b) => b.data.text ?? b.data.code ?? b.data.latex ?? b.type);

describe('Notion import', () => {
  async function sample() {
    const z = new JSZip();
    const r = `Private & Shared/Project ${ID('a')}`;
    z.file(`${r}.md`, `# Project\n\nIntro with [Design notes](Project%20${ID('a')}/Design%20notes%20${ID('b')}.md) and [site](https://example.com).\n\n<aside>\n💡 Mind the gap\n</aside>\n\n![Pump](Project%20${ID('a')}/pump%20(1).png)\n\n[Tasks](Project%20${ID('a')}/Tasks%20${ID('c')}.csv)\n`);
    z.file(`${r}/Design notes ${ID('b')}.md`, '# Design notes\n\nStatus: this is prose, not a property\n');
    z.file(`${r}/pump (1).png`, new Uint8Array([1, 2, 3]));
    z.file(`${r}/Tasks ${ID('c')}.csv`, '\ufeffName,Status\nOrder valve,Open\n');
    z.file(`${r}/Tasks ${ID('c')}_all.csv`, '\ufeffName,Status,Tags\nOrder valve,Open,"site work, urgent"\nOld task,Done,\n');
    z.file(`${r}/Tasks/Order valve ${ID('d')}.md`, '# Order valve\n\nStatus: Open\nTags: site work, urgent\n\nCall the supplier.\n');
    const outer = new JSZip();
    outer.file('ExportBlock-1234-Part-1.zip', await z.generateAsync({ type: 'uint8array' }));
    return outer;
  }
  it('keeps nesting, links, images, properties and databases from a zip in a zip', async () => {
    const outer = await sample();
    expect(looksLikeNotion(Object.keys(outer.files))).toBe(true);
    const notes = await notionNotes(await unpack(outer));
    expect(outline(notes)).toEqual([['Project', ['Design notes', ['Tasks', ['Order valve']]]]]);
    const [project] = notes;
    const all = text(project).join('\n');
    expect(all).toContain('Intro with [[Design notes]] and site (https://example.com)');
    expect(all).toContain('[[Tasks]]');
    expect(project.parsed.blocks.some((b) => b.type === 'callout' && b.data.text.includes('Mind the gap'))).toBe(true);
    expect(project.parsed.assets).toHaveLength(1);
    expect((await project.resolve!(project.parsed.assets[0].path))?.size).toBe(3);
    const [design, tasks] = project.children;
    expect(text(design).join()).toContain('Status: this is prose');
    const t = tasks.extra![0].data;
    expect(t.columns.map((c: any) => c.name)).toEqual(['Name', 'Status', 'Tags']);
    expect(t.rows.map((r: any) => r.cells[t.columns[0].id])).toEqual(['[[Order valve]]', 'Old task']);
    const [row] = tasks.children;
    expect(row.parsed).toMatchObject({ header: { Status: 'Open' }, tags: ['site-work', 'urgent'] });
    expect(text(row).join()).toBe('Call the supplier.');
  });
  it('does not claim other archives', () => {
    expect(looksLikeNotion(['vault.json', 'pages/Beam.md', 'attachments/abc.png'])).toBe(false);
  });
});

describe('Evernote import', () => {
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const enex = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd"><en-export>
<note><title>Site visit</title><created>20260131T094500Z</created><updated>20260201T100000Z</updated><tag>pump room</tag>
<content><![CDATA[<?xml version="1.0"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd"><en-note><div>Checked the <b>seal</b></div><div><en-todo checked="true"/>Tag out</div><div><en-todo/>Call vendor</div><div><en-media type="image/png" hash="${md5(png)}"/></div><div>See <a href="evernote:///view/1/2/3/">Pump log</a></div><div style="box-sizing: border-box; -en-codeblock:true;"><div>a = 1</div><div>b = 2</div></div></en-note>]]></content>
<resource><data encoding="base64">${btoa(String.fromCharCode(...png))}</data><mime>image/png</mime><resource-attributes><file-name>seal.png</file-name></resource-attributes></resource></note>
<note><title>Second</title><content><![CDATA[<en-note><ul style="--en-todo:true;"><li style="--en-checked:true;"><div>One</div></li><li style="--en-checked:false;"><div>Two</div></li></ul></en-note>]]></content></note></en-export>`;
  it('keeps dates, tags, to-dos, pictures, links and code', async () => {
    const [a, b] = parseEnex(enex);
    expect(a).toMatchObject({ title: 'Site visit', createdAt: Date.UTC(2026, 0, 31, 9, 45), updatedAt: Date.UTC(2026, 1, 1, 10), parsed: { tags: ['pump-room'] } });
    const lists = (n: Note) => n.parsed.blocks.filter((x) => x.type === 'checklist').flatMap((x) => x.data.items.map((i: any) => [i.text, i.done]));
    expect(lists(a)).toEqual([['Tag out', true], ['Call vendor', false]]);
    expect(lists(b)).toEqual([['One', true], ['Two', false]]);
    expect(a.parsed.assets).toHaveLength(1);
    expect((await a.resolve!(a.parsed.assets[0].path))?.size).toBe(png.length);
    expect(text(a).join('\n')).toContain('Checked the **seal**');
    expect(text(a).join('\n')).toContain('See [[Pump log]]');
    expect(a.parsed.blocks.find((x) => x.type === 'code')?.data.code).toBe('a = 1\nb = 2');
  });
  it('refuses other XML', () => { expect(() => parseEnex('<a/>')).toThrow(/Evernote/); });
});

describe('OneNote import', () => {
  const html = `<html><body><div><div><p>Pump tests</p><p>Sunday, December 27, 2026</p><p>12:56 PM</p></div><div><p>Flow was 3 =E2=80=93 4 L/s</p><p><img src=3D"file:///C:/x_files/image001.png" alt=3D"Machine generated text"></p></div><div><p>Valve list</p><p>28 December 2026</p><p>09:10</p></div><div><p>V-101 at 10:30</p></div></div></body></html>`;
  const mht = ['MIME-Version: 1.0', 'Content-Type: multipart/related; boundary="----=_X"', '', '------=_X', 'Content-Location: file:///C:/x.htm', 'Content-Transfer-Encoding: quoted-printable', 'Content-Type: text/html; charset="utf-8"', '', html.replace('Flow was', 'Flow =\r\nwas'), '------=_X', 'Content-Location: file:///C:/x_files/image001.png', 'Content-Transfer-Encoding: base64', 'Content-Type: image/png', '', 'iVBO', 'Rw==', '------=_X--'].join('\r\n');
  it('reads the parts and splits a section into its pages', async () => {
    expect(parseMht(new TextEncoder().encode(mht)).map((p) => [p.type, p.bytes.length])).toEqual([['text/html', expect.any(Number)], ['image/png', 4]]);
    const file = Object.assign(new File([mht], 'Section 1.mht'), { arrayBuffer: async () => new TextEncoder().encode(mht).buffer }); // jsdom has no File.arrayBuffer
    const notes = await oneNoteNotes(file);
    expect(notes.map((n) => n.title)).toEqual(['Pump tests', 'Valve list']);
    expect(new Date(notes[0].createdAt!).getFullYear()).toBe(2026);
    expect(text(notes[0]).join('\n')).toContain('Flow was 3 – 4 L/s');
    expect(notes[0].parsed.assets).toHaveLength(1);
    expect((await notes[0].resolve!(notes[0].parsed.assets[0].path))?.size).toBe(4);
    expect(text(notes[1]).join('\n')).toContain('V-101 at 10:30');
  });
  it('keeps everything as one page when no page titles are found', () => {
    const d = document.createElement('div');
    d.innerHTML = '<p>Alpha</p><p>In 2025 we built 3 of them.</p><p>Beta</p>';
    const pages = splitPages(d, 'Notes');
    expect(pages).toHaveLength(1);
    expect(pages[0].nodes).toHaveLength(3);
  });
});
