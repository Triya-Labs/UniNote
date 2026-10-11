import { useEffect, useRef, useState } from 'react';
import {
  Paperclip, Upload, Download, BookOpenText, ExternalLink, FileText, FileImage, FileSpreadsheet, FileArchive, FileAudio, FileVideo,
  FileCode, File as FileIcon, Library, RefreshCw, Quote
} from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { FileData } from '../../types';
import { useStore, putFile, getFile, fileUrl, toast, addSource } from '../../store';
import { download, fmtBytes } from '../../util/misc';
import { SourceChip } from '../../features/sources/SourceChip';
import { openPdf } from '../../features/sources/actions';
import { sourceForFile } from '../../features/sources/citations';
import { guessPdfMeta, pdfThumb } from '../../features/pdf/pdfjs';
import './media.css';

export const isPdf = (mime?: string, name?: string) => mime === 'application/pdf' || /\.pdf$/i.test(name ?? '');
const isImage = (mime?: string) => !!mime?.startsWith('image/');

export function fileIcon(mime?: string, name = '') {
  if (isPdf(mime, name)) return FileText;
  if (isImage(mime)) return FileImage;
  if (mime?.startsWith('audio/')) return FileAudio;
  if (mime?.startsWith('video/')) return FileVideo;
  if (/sheet|excel|csv/.test(mime ?? '') || /\.(xlsx?|csv|ods)$/i.test(name)) return FileSpreadsheet;
  if (/zip|tar|gzip|7z|rar/.test(mime ?? '') || /\.(zip|7z|tar|gz|rar)$/i.test(name)) return FileArchive;
  if (/json|xml|javascript|python|x-sh/.test(mime ?? '') || /\.(py|m|js|ts|json|xml|c|cpp|h|ipynb|sh)$/i.test(name)) return FileCode;
  return FileIcon;
}

function typeLabel(mime?: string, name = '') {
  if (isPdf(mime, name)) return 'PDF';
  const ext = name.match(/\.([a-z0-9]{1,6})$/i)?.[1];
  if (ext) return ext.toUpperCase();
  return mime?.split('/')[1]?.toUpperCase() ?? 'File';
}

/** Attach a file to this block (stores it on the device). */
async function attach(f: File, update: (p: Partial<FileData>) => void) {
  const fileId = await putFile(f, f.name);
  update({ fileId, name: f.name, size: f.size, mime: f.type || (isPdf(undefined, f.name) ? 'application/pdf' : 'application/octet-stream'), addedAt: Date.now(), sourceId: undefined });
}

export function FileBlock({ block, editable, update, focus, clearFocus, ctx }: BlockProps<FileData>) {
  const d = block.data;
  const input = useRef<HTMLInputElement>(null);
  const zone = useRef<HTMLButtonElement>(null);
  const [over, setOver] = useState(false);
  const [thumb, setThumb] = useState<string | null>(null);
  const linked = useStore((s) => (d.sourceId && s.sources[d.sourceId]) || (d.fileId ? sourceForFile(d.fileId, s) : undefined));
  const pdf = isPdf(d.mime, d.name);
  const excerpts = linked?.highlights?.length ?? 0;

  useEffect(() => {
    if (focus == null) return;
    zone.current?.focus();
    clearFocus();
  }, [focus]);

  useEffect(() => {
    let dead = false;
    setThumb(null);
    if (!d.fileId || ctx.print) return;
    if (pdf) pdfThumb(d.fileId, 72).then((u) => !dead && setThumb(u));
    else if (isImage(d.mime)) fileUrl(d.fileId).then((u) => !dead && setThumb(u));
    return () => { dead = true; };
  }, [d.fileId, pdf, d.mime]);

  const onDrop = (e: React.DragEvent) => {
    const f = e.dataTransfer.files?.[0];
    setOver(false);
    if (!f || !editable) return;
    e.preventDefault();
    e.stopPropagation();
    attach(f, update);
  };
  const dragProps = editable ? {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop
  } : {};

  const picker = (
    <input ref={input} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) attach(f, update); e.target.value = ''; }} />
  );

  if (!d.fileId) {
    if (!editable || ctx.embedded || ctx.print) return <div className="fb-empty-static muted small"><Paperclip size={15} /> No file attached</div>;
    return (
      <div className={'fb-drop' + (over ? ' is-over' : '')} {...dragProps}>
        {picker}
        <button ref={zone} className="fb-drop-btn" onClick={() => input.current?.click()}>
          <span className="fb-drop-ic"><Upload size={18} /></span>
          <span className="fb-drop-text">
            <b>Drop a file here</b> or choose one
            <span className="xs muted">PDFs open in the built-in reader; highlights become excerpts. Stored on this device.</span>
          </span>
        </button>
      </div>
    );
  }

  const Icon = fileIcon(d.mime, d.name);
  const open = async () => {
    if (!d.fileId) return;
    if (pdf) { openPdf(d.fileId, linked?.lastPage, linked?.id); return; }
    const u = await fileUrl(d.fileId);
    if (!u) { toast('This file is not on this device.', { tone: 'warn' }); return; }
    if (isImage(d.mime) || d.mime?.startsWith('text/') || d.mime?.startsWith('audio/') || d.mime?.startsWith('video/')) window.open(u, '_blank', 'noopener');
    else save();
  };
  const save = async () => {
    const f = d.fileId && (await getFile(d.fileId));
    if (f) download(d.name || f.name, f.blob);
    else toast('This file is not on this device.', { tone: 'warn' });
  };
  const addToLibrary = async () => {
    if (!d.fileId) return;
    const existing = sourceForFile(d.fileId);
    if (existing) { update({ sourceId: existing.id }); return; }
    const rec = await getFile(d.fileId);
    const g = rec && pdf ? await guessPdfMeta(rec.blob, d.name) : { title: d.name.replace(/\.[a-z0-9]+$/i, '') } as any;
    const id = addSource({ kind: 'document', docType: pdf ? 'paper' : 'other', title: g.title || d.name, authors: g.authors, year: g.year, doi: g.doi, fileId: d.fileId });
    update({ sourceId: id });
    toast(`Added “${g.title || d.name}” to the Library`);
  };

  return (
    <div className={'fb-card' + (over ? ' is-over' : '')} {...dragProps}>
      {picker}
      <button className={'fb-thumb' + (thumb ? ' has-img' : '')} onClick={open} aria-label={pdf ? 'Open in reader' : 'Open'} title={pdf ? 'Open in the reader' : 'Open'}>
        {thumb ? <img src={thumb} alt="" /> : <Icon size={26} strokeWidth={1.5} />}
        <span className="fb-type">{typeLabel(d.mime, d.name)}</span>
      </button>
      <div className="fb-main">
        <button className="fb-name" onClick={open} title={d.name}>{d.name || 'Untitled file'}</button>
        <div className="fb-meta xs muted tnum">
          {d.size != null && <span>{fmtBytes(d.size)}</span>}
          {d.addedAt && <span>Added {new Date(d.addedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>}
          {excerpts > 0 && <span><Quote size={10} /> {excerpts} excerpt{excerpts === 1 ? '' : 's'}</span>}
        </div>
        {!ctx.print && <div className="fb-actions">
          {pdf
            ? <button className="btn sm primary" onClick={open}><BookOpenText size={14} /> Read</button>
            : <button className="btn sm outline" onClick={open}><ExternalLink size={14} /> Open</button>}
          <button className="btn sm fb-ghost" onClick={save}><Download size={14} /> Download</button>
          {linked
            ? <SourceChip sourceId={linked.id} />
            : !ctx.print && editable && <button className="btn sm fb-ghost" onClick={addToLibrary}><Library size={14} /> Add to Library</button>}
          {editable && !ctx.print && <button className="btn icon sm fb-ghost" onClick={() => input.current?.click()} title="Replace file" aria-label="Replace file"><RefreshCw size={14} /></button>}
        </div>}
        {ctx.print && linked && <div className="xs muted">{linked.identifier || linked.title}</div>}
      </div>
    </div>
  );
}

export function fileToText(d: FileData): string {
  const s = d.sourceId ? useStore.getState().sources[d.sourceId] : undefined;
  return ['File', d.name, s?.title, s?.identifier].filter(Boolean).join(' · ');
}
