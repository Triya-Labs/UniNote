// Evernote's .enex export: XML with one <note> per note, its text as ENML (a kind of XHTML), and attachments in base64
// that the text refers to by their MD5.
import { md5 } from '../../util/md5';
import { linkTitle } from '../../util/titles';
import { fileExt } from '../export/files';
import { htmlToMarkdown } from '../export/htmlmd';
import { parseMarkdown } from '../export/markdown';
import { toast } from '../../store';
import { addNotes, type Note } from './notes';

const child = (el: Element, tag: string) => Array.from(el.children).find((c) => c.tagName === tag);
const textOf = (el: Element, tag: string) => child(el, tag)?.textContent?.trim() ?? '';

/** 20260131T094500Z */
function when(s: string): number | undefined {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z?$/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : undefined;
}

function bytesOf(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

interface Res { blob: Blob; name: string }

/** ENML → plain HTML that the HTML importer understands. */
export function enmlToDom(enml: string, res: Map<string, Res>): HTMLElement {
  const html = enml.replace(/<\?xml[^>]*\?>/g, '').replace(/<!DOCTYPE[^>]*>/g, '')
    // HTML does not know these as empty elements: written "<en-todo/>text" they would swallow the text.
    .replace(/<(en-todo|en-media)\b([^>]*?)\s*\/>/g, '<$1$2></$1>');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const body = doc.body;
  const box = (done: boolean) => { const i = doc.createElement('input'); i.type = 'checkbox'; if (done) i.setAttribute('checked', ''); return i; };

  for (const el of Array.from(body.querySelectorAll('en-media'))) {
    const hash = (el.getAttribute('hash') ?? '').toLowerCase();
    const r = res.get(hash);
    const path = `enex/${hash}/${encodeURIComponent(r?.name ?? 'file').replace(/\(/g, '%28').replace(/\)/g, '%29')}`;
    const p = doc.createElement('p');
    if ((el.getAttribute('type') ?? r?.blob.type ?? '').startsWith('image/')) {
      const img = doc.createElement('img');
      img.setAttribute('src', path);
      img.setAttribute('alt', el.getAttribute('alt') ?? '');
      p.append(img);
    } else {
      const a = doc.createElement('a');
      a.setAttribute('href', path);
      a.textContent = r?.name ?? 'file';
      p.append(a);
    }
    // On its own line, or it would stay inside a sentence as a link: after the outermost block that holds it.
    let at: Element = el;
    while (at.parentElement && !/^(EN-NOTE|BODY|LI|TD|TH)$/.test(at.parentElement.tagName) && at.parentElement !== body) at = at.parentElement;
    if (at === el) el.replaceWith(p); else { at.after(p); el.remove(); }
  }
  // Newer notes: a list marked as to-dos. Older ones: a box in front of a line.
  for (const li of Array.from(body.querySelectorAll('ul[style*="--en-todo:true"] > li, ul[style*="--en-todo: true"] > li'))) {
    li.prepend(box(/--en-checked:\s*true/.test(li.getAttribute('style') ?? '')));
  }
  let list: HTMLElement | null = null;
  for (const t of Array.from(body.querySelectorAll('en-todo'))) {
    const done = t.getAttribute('checked') === 'true';
    const line = t.closest('li') ? null : t.closest('div,p');
    if (!line || line.querySelectorAll('en-todo').length > 1 || line.querySelector('div,ul,table')) { t.replaceWith(box(done)); continue; }
    const li = doc.createElement('li');
    t.remove();
    li.append(box(done), ...Array.from(line.childNodes));
    if (!list || line.previousElementSibling !== list) { list = doc.createElement('ul'); line.before(list); }
    list.append(li);
    line.remove();
  }
  for (const c of Array.from(body.querySelectorAll('div[style*="en-codeblock"]'))) {
    const pre = doc.createElement('pre');
    pre.textContent = Array.from(c.children).length ? Array.from(c.children).map((l) => l.textContent ?? '').join('\n') : c.textContent;
    c.replaceWith(pre);
  }
  for (const c of Array.from(body.querySelectorAll('en-crypt'))) c.replaceWith('[encrypted text, readable only in Evernote]');
  // Links between notes only work inside Evernote; their text is normally the other note's title.
  for (const a of Array.from(body.querySelectorAll('a[href^="evernote:"]'))) a.replaceWith(`[[${linkTitle(a.textContent ?? '')}]]`);
  return body;
}

export function parseEnex(xml: string): Note[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (!doc.querySelector('en-export')) throw new Error('That is not an Evernote export (.enex)');
  return Array.from(doc.querySelectorAll('en-export > note')).map((n): Note => {
    const res = new Map<string, Res>();
    const inText = textOf(n, 'content');
    let k = 0;
    for (const r of Array.from(n.children).filter((c) => c.tagName === 'resource')) {
      try {
        const bytes = bytesOf(textOf(r, 'data'));
        const mime = textOf(r, 'mime') || 'application/octet-stream';
        const attrs = child(r, 'resource-attributes');
        const given = attrs ? textOf(attrs, 'file-name') : '';
        const name = /\.\w{1,5}$/.test(given) ? given : `${given || `attachment-${++k}`}.${fileExt({ name: given, mime })}`;
        res.set(md5(bytes), { blob: new Blob([bytes], { type: mime }), name });
      } catch (e) { console.warn('[UniNote] Evernote attachment not read', e); }
    }
    const dom = enmlToDom(inText, res);
    const attrs = child(n, 'note-attributes');
    const parsed = parseMarkdown(htmlToMarkdown(dom), {});
    // A heading at the top is content here; the title comes with the note.
    if (parsed.title) parsed.blocks = parseMarkdown('\n' + htmlToMarkdown(dom), { paste: false }).blocks;
    parsed.tags = Array.from(n.children).filter((c) => c.tagName === 'tag').map((t) => (t.textContent ?? '').trim().replace(/\s+/g, '-')).filter(Boolean);
    const url = attrs ? textOf(attrs, 'source-url') : '';
    if (url) parsed.header.Source = url;
    const createdAt = when(textOf(n, 'created'));
    return {
      title: textOf(n, 'title') || 'Untitled', parsed, children: [], createdAt, updatedAt: when(textOf(n, 'updated')) ?? createdAt,
      resolve: async (path) => res.get(path.split('/')[1])?.blob ?? null
    };
  });
}

export async function importEvernote(files: File[]) {
  for (const f of files) {
    const notes = parseEnex(await f.text());
    if (!notes.length) { toast(`“${f.name}” has no notes in it`, { tone: 'warn' }); continue; }
    await addNotes(f.name.replace(/\.enex$/i, ''), notes); // Evernote exports one notebook per file
  }
}
