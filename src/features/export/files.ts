// Small helpers shared by the exporters.
import type { Block, FileRec, ID, Page } from '../../types';

/** File ids referenced by a block's data (images, bursts, sketch backgrounds, attachments, audio). */
export function blockFileIds(b: Block): ID[] {
  const out: ID[] = [];
  const walk = (v: any, depth: number) => {
    if (depth > 5 || v == null || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    for (const [k, x] of Object.entries(v)) {
      if ((k === 'fileId' || k === 'bg' || k === 'pdfFileId') && typeof x === 'string' && x) out.push(x);
      else if (k === 'fileIds' && Array.isArray(x)) out.push(...x.filter((s) => typeof s === 'string'));
      else walk(x, depth + 1);
    }
  };
  walk(b.data, 0);
  return [...new Set(out)];
}

export function pageFileIds(page: Page): ID[] {
  return [...new Set(page.blocks.flatMap(blockFileIds))];
}

const MIME_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg',
  'application/pdf': 'pdf', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'text/plain': 'txt', 'text/csv': 'csv', 'application/json': 'json'
};

export function fileExt(f: Pick<FileRec, 'name' | 'mime'>): string {
  const m = /\.([A-Za-z0-9]{1,6})$/.exec(f.name || '');
  if (m) return m[1].toLowerCase();
  return MIME_EXT[(f.mime || '').split(';')[0]] ?? 'bin';
}

/** Path of a file inside an archive. */
export const attachmentPath = (f: Pick<FileRec, 'id' | 'name' | 'mime'>) => `attachments/${f.id}.${fileExt(f)}`;

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

export function dataUrlToBlob(u: string): Blob {
  const [head, body] = u.split(',');
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream';
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export function safeName(s: string, max = 80) {
  return (s || 'Untitled').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'Untitled';
}

/** Ask the user for a file. Resolves null on cancel. */
export function pickFile(accept: string, multiple = false): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    document.body.appendChild(input);
    let done = false;
    input.onchange = () => { done = true; resolve(input.files ? [...input.files] : null); input.remove(); };
    // 'cancel' fires in modern browsers when the picker is dismissed
    input.addEventListener('cancel', () => { if (!done) resolve(null); input.remove(); });
    input.click();
  });
}

export const dateStamp = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
