import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { downscaleImage } from '../../util/image';
import { createPortal } from 'react-dom';
import {
  Upload, Camera, ClipboardPaste, PenLine, Ruler, RulerDimensionLine, Check, MoreHorizontal, ImagePlus, Replace,
  Download, Trash2, X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Undo2, ImageIcon
} from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { ID, ImageData, InkStroke } from '../../types';
import { useStore, setUI, putFile, toast, getFile } from '../../store';
import { Menu, type MenuEntry } from '../../ui/Popover';
import { ask } from '../../ui/Dialogs';
import { fmtNum, parseQuantity, prettyUnit } from '../../calc/api';
import { uid } from '../../util/id';
import { InkSurface, type InkSurfaceHandle, type SpecialMode } from '../../features/ink/InkSurface';
import { ToolButtons } from '../../features/ink/tools';
import { StrokesLayer, defaultLabels, type LabelFn } from '../../features/ink/render';
import { usePen, setTool, penWake } from '../../features/ink/penStore';
import { dist } from '../../features/ink/geom';
import { Caption, useFileUrl, saveAs } from './shared';
import './ink.css';

/** Annotation coordinates: the photo is IMG_W units wide. */
export const IMG_W = 1000;
const SIZES = [{ w: 35, label: 'S' }, { w: 55, label: 'M' }, { w: 75, label: 'L' }, { w: 100, label: 'Full' }];

type Scale = NonNullable<ImageData['scale']>;

export function imageFiles(d: ImageData): ID[] {
  const out: ID[] = [];
  if (d.fileId) out.push(d.fileId);
  for (const f of d.fileIds ?? []) if (!out.includes(f)) out.push(f);
  return out;
}

export function ImageBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<ImageData>) {
  const d = block.data;
  const files = imageFiles(d);
  const [idx, setIdx] = useState(0);
  const cur = files[Math.min(idx, files.length - 1)];
  const isMain = cur === files[0];
  const url = useFileUrl(cur);
  const [natural, setNatural] = useState<Record<string, number>>({});
  const aspect = d.aspects?.[cur] ?? natural[cur] ?? 0.66;
  const Hd = Math.round(IMG_W * aspect * 100) / 100;
  const penActive = useStore((s) => s.ui.penActive);
  const [annotating, setAnnotating] = useState(false);
  const [mode, setMode] = useState<'scale' | 'measure' | null>(null);
  const [light, setLight] = useState<number | null>(null);
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [, setTick] = useState(0);
  const surf = useRef<InkSurfaceHandle>(null);
  const upIn = useRef<HTMLInputElement>(null);
  const camIn = useRef<HTMLInputElement>(null);
  const addIn = useRef<HTMLInputElement>(null);
  const repIn = useRef<HTMLInputElement>(null);

  useEffect(() => { if (idx >= files.length && files.length) setIdx(files.length - 1); }, [files.length, idx]);
  useEffect(() => { if (!editable) { setAnnotating(false); setMode(null); } }, [editable]);
  const fig = useRef<HTMLElement>(null);
  useEffect(() => { if (focus != null) { fig.current?.focus({ preventScroll: true }); clearFocus(); } }, [focus]); // eslint-disable-line

  const ann = (id: ID): InkStroke[] => (id === files[0] ? d.annotations ?? [] : d.marks?.[id] ?? []);
  const scaleOf = (id: ID): Scale | undefined => (id === files[0] ? d.scale : d.scales?.[id]);
  const scale = cur ? scaleOf(cur) : undefined;

  const setAnn = useCallback((s: InkStroke[]) => {
    if (!cur) return;
    if (cur === files[0]) update({ annotations: s });
    else update((dd: ImageData) => ({ marks: { ...(dd.marks ?? {}), [cur]: s } }));
  }, [cur, files[0], update]); // eslint-disable-line
  const setScale = (s: Scale | undefined) => {
    if (!cur) return;
    if (isMain) update({ scale: s });
    else update((dd: ImageData) => ({ scales: { ...(dd.scales ?? {}), [cur]: s as Scale } }));
  };

  const measureText = (len: number, sc?: Scale) => (sc ? `${fmtNum(len / sc.pxPerUnit, 3)} ${prettyUnit(sc.unit)}` : '');

  const label: LabelFn = useMemo(() => {
    const base = defaultLabels(page);
    return (s) => {
      if (s.shape === 'dimension' && s.measured && scale && s.points[1]) return { text: measureText(dist(s.points[0], s.points[1]), scale), live: true, title: 'Measured with the photo scale' };
      return base(s);
    };
  }, [page, scale]); // eslint-disable-line

  // ---------------------------------------------------------------- files in
  const addFiles = async (list: FileList | File[] | null | undefined, replace = false) => {
    const arr = Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));
    if (!arr.length) { if (list && Array.from(list).length) toast('That is not an image', { tone: 'warn' }); return; }
    const ids: ID[] = [];
    for (const f of arr) { const small = await downscaleImage(f); ids.push(await putFile(small, (small as File).name || f.name || 'photo.jpg')); }
    const asp: Record<string, number> = {};
    await Promise.all(arr.map((f, i) => measureAspect(f).then((a) => { if (a) asp[ids[i]] = a; })));
    if (replace && cur) {
      if (isMain) update((dd: ImageData) => ({ fileId: ids[0], fileIds: dd.fileIds?.length ? [ids[0], ...dd.fileIds.filter((x) => x !== cur)] : undefined, annotations: [], scale: undefined, aspects: { ...(dd.aspects ?? {}), ...asp } }));
      else update((dd: ImageData) => ({ fileIds: (dd.fileIds ?? []).map((x) => (x === cur ? ids[0] : x)), aspects: { ...(dd.aspects ?? {}), ...asp } }));
      return;
    }
    if (!files.length) update(ids.length === 1 ? { fileId: ids[0], aspects: asp } : { fileIds: ids, aspects: asp });
    else update((dd: ImageData) => ({ fileIds: [...imageFiles(dd), ...ids], aspects: { ...(dd.aspects ?? {}), ...asp } }));
    if (files.length) setIdx(files.length);
  };

  const pasteFromClipboard = async () => {
    try {
      const items = await (navigator.clipboard as any).read();
      for (const it of items) {
        const type = it.types.find((t: string) => t.startsWith('image/'));
        if (type) { const blob = await it.getType(type); await addFiles([new File([blob], 'pasted.png', { type })]); return; }
      }
      toast('No image on the clipboard', { tone: 'warn' });
    } catch {
      toast('Press Ctrl+V to paste an image here', { tone: 'warn' });
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (!editable) return;
    const fs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
    if (fs.length) { e.preventDefault(); e.stopPropagation(); addFiles(fs); }
  };

  const dropProps = editable ? {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setDragOver(true); } },
    onDragLeave: () => setDragOver(false),
    onDrop: (e: React.DragEvent) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); setDragOver(false); addFiles(e.dataTransfer.files); }
  } : {};

  const inputs = (
    <>
      <input ref={upIn} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={camIn} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={addIn} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={repIn} type="file" accept="image/*" hidden onChange={(e) => { addFiles(e.target.files, true); e.target.value = ''; }} />
    </>
  );

  // ---------------------------------------------------------------- empty
  if (!files.length) {
    if (ctx.print || ctx.embedded || !editable) {
      return <div className="img-empty static"><ImageIcon size={18} /> <span>No photo</span>{d.caption && <span className="muted"> — {d.caption}</span>}</div>;
    }
    return (
      <figure ref={fig} className="imgb" tabIndex={0} onPaste={onPaste} {...dropProps}>
        <div className={'img-empty' + (dragOver ? ' over' : '')}>
          <ImageIcon size={26} strokeWidth={1.5} className="img-empty-ico" />
          <div className="img-empty-title">Drop a photo or screenshot here</div>
          <div className="img-empty-btns">
            <button className="btn outline sm" onClick={() => upIn.current?.click()}><Upload size={14} /> Upload</button>
            <button className="btn outline sm" onClick={() => camIn.current?.click()}><Camera size={14} /> Camera</button>
            <button className="btn outline sm" onClick={pasteFromClipboard}><ClipboardPaste size={14} /> Paste</button>
          </div>
          <div className="xs muted">Annotate with arrows and callouts, set a known length once, then measure anything in it.</div>
        </div>
        <Caption value={d.caption} onChange={(caption) => update({ caption })} editable={editable} pageId={page.id} />
        {inputs}
      </figure>
    );
  }

  const widthPct = d.width ?? 100;
  const annotationsActive = editable && (annotating || penActive || !!mode);
  const strokes = cur ? ann(cur) : [];

  const special: SpecialMode | null = mode === 'scale' ? {
    mode: 'scale',
    liveLabel: (a, b) => (scale ? measureText(dist(a, b), scale) + ' · new reference' : 'Reference line'),
    onLine: async (a, b) => {
      const v = await ask({ title: 'Set the scale', label: 'Real length of the line you drew', placeholder: 'e.g. 24 mm (a bolt diameter)', confirm: 'Set scale', initial: scale ? `${scale.refLength ?? ''} ${scale.unit}`.trim() : '' });
      if (!v) return null;
      const q = parseQuantity(v);
      if (!q || !q.unit || !(q.value > 0)) { toast('Type a length with its unit, e.g. 24 mm', { tone: 'warn' }); return null; }
      const len = dist(a, b);
      setScale({ pxPerUnit: len / q.value, unit: q.unit, refLength: q.value });
      setMode('measure');
      toast(`Scale set — ${fmtNum(q.value, 4)} ${prettyUnit(q.unit)} reference. Now draw lines to measure.`);
      return { id: uid(), tool: 'pen', color: 'blue', width: 3.6, shape: 'dimension', points: [a, b], text: `${fmtNum(q.value, 4)} ${prettyUnit(q.unit)} (ref)` };
    }
  } : mode === 'measure' && scale ? {
    mode: 'measure',
    liveLabel: (a, b) => measureText(dist(a, b), scale),
    onLine: (a, b) => ({ id: uid(), tool: 'pen', color: 'red', width: 3.6, shape: 'dimension', points: [a, b], measured: true, text: measureText(dist(a, b), scale) })
  } : null;

  const toggleAnnotate = () => {
    const next = !annotating;
    setAnnotating(next);
    setMode(null);
    if (next) {
      const s = usePen.getState();
      if (s.tool === 'pen' && s.pen === 0) setTool('pen', 2); // photos are marked up in red by default
    }
  };

  const moreItems: MenuEntry[] = [
    { heading: 'Photo' },
    ...(editable ? [
      { label: 'Add photos…', icon: ImagePlus, sub: 'Keeps them in order as a strip', onSelect: () => addIn.current?.click() },
      { label: 'Replace this photo…', icon: Replace, onSelect: () => repIn.current?.click() },
      ...(scale ? [{ label: 'Remove scale', icon: Ruler, onSelect: () => setScale(undefined) }] : [])
    ] : []),
    { label: 'Download original', icon: Download, onSelect: async () => { const f = cur && (await getFile(cur)); if (f) saveAs(f.name || 'photo', f.blob); } },
    ...(editable ? ['-' as const, {
      label: files.length > 1 ? 'Remove this photo' : 'Remove photo', icon: Trash2, danger: true, onSelect: () => {
        if (files.length <= 1) update({ fileId: undefined, fileIds: undefined, annotations: [], scale: undefined });
        else update((dd: ImageData) => {
          const rest = imageFiles(dd).filter((x) => x !== cur);
          const wasMain = cur === imageFiles(dd)[0];
          return wasMain
            ? { fileId: undefined, fileIds: rest, annotations: dd.marks?.[rest[0]] ?? [], scale: dd.scales?.[rest[0]] }
            : { fileIds: rest, fileId: dd.fileId };
        });
      }
    }] : [])
  ];

  const statik = ctx.print || ctx.embedded;

  return (
    <figure ref={fig} className={'imgb' + (annotationsActive ? ' annotating' : '') + (statik ? ' static' : '')} tabIndex={statik ? undefined : 0} onPaste={onPaste} {...dropProps} style={{ ['--imgw' as any]: widthPct + '%' }}>
      <div className={'img-frame' + (dragOver ? ' over' : '')}>
        <div
          className="img-stage"
          style={{ aspectRatio: `${IMG_W} / ${Hd}` }}
          onClick={() => { if (!annotationsActive && !statik) setLight(idx); }}
          // A pen touching the photo annotates it, with no mode to enter first: open the palette and keep the stroke.
          onPointerDownCapture={(e) => {
            if (statik || !editable || annotationsActive || e.pointerType !== 'pen') return;
            penWake(e.nativeEvent, e.currentTarget, () => setUI({ penActive: true }));
          }}
        >
          {url && <img src={url} alt={d.captions?.[cur] || d.caption || 'Photo'} draggable={false} onLoad={(e) => {
            const im = e.currentTarget;
            if (!im.naturalWidth) return;
            const a = Math.round((im.naturalHeight / im.naturalWidth) * 10000) / 10000;
            if (Math.abs(a - (d.aspects?.[cur] ?? 0)) > 0.001) {
              setNatural((n) => ({ ...n, [cur]: a }));
              if (editable && !statik) update((dd: ImageData) => ({ aspects: { ...(dd.aspects ?? {}), [cur]: a } }));
            }
          }} />}
          {statik || !editable ? (
            <svg className="ink-svg img-ann" viewBox={`0 0 ${IMG_W} ${Hd}`} aria-hidden><StrokesLayer strokes={strokes} label={label} /></svg>
          ) : (
            <InkSurface
              ref={surf}
              className={'img-ann' + (annotationsActive ? '' : ' passive')}
              strokes={strokes}
              onChange={setAnn}
              width={IMG_W}
              height={Hd}
              editable={editable}
              active={annotationsActive}
              page={page}
              label={label}
              historyKey={'image:' + block.id + ':' + cur}
              special={special}
              unit={1.7}
              onHistory={() => setTick((t) => t + 1)}
              ariaLabel="Photo annotations"
            />
          )}
        </div>

        {!statik && (
          <div className="img-bar" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            {editable && (annotating || mode) && (
              <div className="sketch-pill tools" role="toolbar" aria-label="Annotation tools">
                {!mode && <ToolButtons compact extra={['arrow', 'callout']} />}
                <span className="ink-sep" />
                <button className={'ink-tool compact'} aria-pressed={mode === 'scale'} title="Set scale: draw over a known length (e.g. a bolt diameter)" aria-label="Set scale" onClick={() => setMode(mode === 'scale' ? null : 'scale')}>
                  <Ruler size={15} strokeWidth={1.9} />
                </button>
                <button className={'ink-tool compact'} aria-pressed={mode === 'measure'} disabled={!scale} title={scale ? 'Measure: draw a line to read its real length' : 'Set a scale first'} aria-label="Measure" onClick={() => setMode(mode === 'measure' ? null : 'measure')}>
                  <RulerDimensionLine size={15} strokeWidth={1.9} />
                </button>
                <button className="ink-tool compact" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={() => surf.current?.undo()}><Undo2 size={15} strokeWidth={1.9} /></button>
                <button className="btn sm primary img-done" onClick={() => { setAnnotating(false); setMode(null); }}><Check size={13} /> Done</button>
              </div>
            )}
            <span className="spacer" />
            {!(annotating || mode) && <div className="sketch-pill">
              {editable && (
                <button className="btn sm" title="Annotate: arrows, callouts, freehand, measuring" onClick={toggleAnnotate}><PenLine size={14} /> <span className="hide-narrow">Annotate</span></button>
              )}
              {editable && (
                <div className="seg img-sizes" role="radiogroup" aria-label="Width">
                  {SIZES.map((s) => <button key={s.w} aria-pressed={widthPct === s.w} onClick={() => update({ width: s.w })} title={`Width: ${s.label}`}>{s.label}</button>)}
                </div>
              )}
              <button className="btn icon sm" title="View full screen" aria-label="View full screen" onClick={() => setLight(idx)}><ZoomIn size={15} /></button>
              <button className="btn icon sm" title="More" aria-label="More photo actions" onClick={(e) => setMenuAt(e.currentTarget)}><MoreHorizontal size={15} /></button>
            </div>}
          </div>
        )}
        {mode && (
          <div className="img-mode-hint">
            {mode === 'scale' ? <><Ruler size={13} /> Draw a line over a feature of known length</> : <><RulerDimensionLine size={13} /> Draw a line to measure · scale {fmtNum(scale!.refLength ?? 0, 4)} {prettyUnit(scale!.unit)} ref</>}
          </div>
        )}
        {scale && !mode && <div className="img-scale-chip chip"><Ruler size={11} /> Scale set</div>}
      </div>

      {files.length > 1 && (
        <div className="img-strip" role="listbox" aria-label="Photos">
          {files.map((f, i) => <Thumb key={f} id={f} n={i + 1} active={i === idx} onClick={() => setIdx(i)} marked={(i === 0 ? d.annotations ?? [] : d.marks?.[f] ?? []).length > 0} />)}
          {editable && !statik && <button className="img-thumb add" title="Add photos" aria-label="Add photos" onClick={() => addIn.current?.click()}><ImagePlus size={16} /></button>}
        </div>
      )}
      {files.length > 1 && (editable || d.captions?.[cur]) && !statik && (
        <input
          className="input bare img-subcap"
          value={d.captions?.[cur] ?? ''}
          readOnly={!editable}
          placeholder={`Caption for photo ${idx + 1} of ${files.length}`}
          onChange={(e) => update((dd: ImageData) => ({ captions: { ...(dd.captions ?? {}), [cur]: e.target.value } }))}
        />
      )}
      {statik && files.length > 1 && d.captions?.[cur] && <div className="xs muted">{d.captions[cur]}</div>}
      <Caption value={d.caption} onChange={(caption) => update({ caption })} editable={editable} pageId={page.id} print={statik} />
      {inputs}
      {menuAt && <Menu anchor={menuAt} items={moreItems} onClose={() => setMenuAt(null)} width={240} placement="bottom-end" />}
      {light != null && <Lightbox d={d} files={files} start={light} label={label} onClose={() => setLight(null)} />}
    </figure>
  );
}

function measureAspect(f: Blob): Promise<number | null> {
  return new Promise((res) => {
    const u = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => { res(im.naturalWidth ? Math.round((im.naturalHeight / im.naturalWidth) * 10000) / 10000 : null); URL.revokeObjectURL(u); };
    im.onerror = () => { res(null); URL.revokeObjectURL(u); };
    im.src = u;
  });
}

function Thumb({ id, n, active, onClick, marked }: { id: ID; n: number; active: boolean; onClick: () => void; marked: boolean }) {
  const url = useFileUrl(id);
  return (
    <button className={'img-thumb' + (active ? ' active' : '')} role="option" aria-selected={active} onClick={onClick} title={`Photo ${n}`}>
      {url && <img src={url} alt="" draggable={false} />}
      <span className="img-thumb-n tnum">{n}</span>
      {marked && <span className="img-thumb-mark" title="Annotated"><PenLine size={9} /></span>}
    </button>
  );
}

// ------------------------------------------------------------------ lightbox with pinch zoom

function Lightbox({ d, files, start, label, onClose }: { d: ImageData; files: ID[]; start: number; label: LabelFn; onClose: () => void }) {
  const [i, setI] = useState(start);
  const id = files[i];
  const url = useFileUrl(id);
  const [z, setZ] = useState({ k: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; k: number; cx: number; cy: number; x: number; y: number } | null>(null);
  const aspect = d.aspects?.[id] ?? 0.66;
  const strokes = i === 0 ? d.annotations ?? [] : d.marks?.[id] ?? [];

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'ArrowRight') setI((n) => Math.min(files.length - 1, n + 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1));
      if (e.key === '+' || e.key === '=') setZ((s) => ({ ...s, k: Math.min(8, s.k * 1.25) }));
      if (e.key === '-') setZ((s) => ({ ...s, k: Math.max(1, s.k / 1.25) }));
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [files.length, onClose]);
  useEffect(() => setZ({ k: 1, x: 0, y: 0 }), [i]);

  const onWheel = (e: React.WheelEvent) => {
    const f = Math.exp(-e.deltaY * 0.0015);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2;
    setZ((s) => {
      const k = Math.min(8, Math.max(1, s.k * f));
      const x = cx - ((cx - s.x) * k) / s.k, y = cy - ((cy - s.y) * k) / s.k;
      return k === 1 ? { k: 1, x: 0, y: 0 } : { k, x, y };
    });
  };
  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), k: z.k, cx: (a.x + b.x) / 2 - r.left - r.width / 2, cy: (a.y + b.y) / 2 - r.top - r.height / 2, x: z.x, y: z.y };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pts.current.get(e.pointerId);
    if (!prev) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && pinch.current) {
      const [a, b] = [...pts.current.values()];
      const p = pinch.current;
      const k = Math.min(8, Math.max(1, (p.k * Math.hypot(a.x - b.x, a.y - b.y)) / (p.d || 1)));
      setZ({ k, x: p.cx - ((p.cx - p.x) * k) / p.k, y: p.cy - ((p.cy - p.y) * k) / p.k });
    } else if (pts.current.size === 1 && z.k > 1) {
      setZ((s) => ({ ...s, x: s.x + e.clientX - prev.x, y: s.y + e.clientY - prev.y }));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = null;
  };

  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Photo">
      <div className="lb-top">
        <span className="lb-cap">{d.captions?.[id] || d.caption || 'Photo'}{files.length > 1 && <span className="tnum muted"> · {i + 1} / {files.length}</span>}</span>
        <span className="spacer" />
        <button className="btn icon" onClick={() => setZ((s) => ({ ...s, k: Math.max(1, s.k / 1.4), ...(s.k / 1.4 <= 1 ? { x: 0, y: 0 } : {}) }))} aria-label="Zoom out"><ZoomOut size={18} /></button>
        <span className="lb-zoom tnum">{Math.round(z.k * 100)}%</span>
        <button className="btn icon" onClick={() => setZ((s) => ({ ...s, k: Math.min(8, s.k * 1.4) }))} aria-label="Zoom in"><ZoomIn size={18} /></button>
        <button className="btn icon" onClick={onClose} aria-label="Close"><X size={20} /></button>
      </div>
      <div
        className="lb-stage"
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2;
          setZ((s) => (s.k > 1 ? { k: 1, x: 0, y: 0 } : { k: 2.5, x: -cx * 1.5, y: -cy * 1.5 }));
        }}
        onClick={(e) => { if (e.target === e.currentTarget && z.k === 1) onClose(); }}
      >
        <div className="lb-img" style={{ aspectRatio: `${1 / aspect}`, ['--lb-a' as any]: aspect, transform: `translate(${z.x}px, ${z.y}px) scale(${z.k})` }}>
          {url && <img src={url} alt={d.caption || 'Photo'} draggable={false} />}
          <svg className="ink-svg" viewBox={`0 0 ${IMG_W} ${IMG_W * aspect}`} aria-hidden><StrokesLayer strokes={strokes} label={label} /></svg>
        </div>
        {files.length > 1 && i > 0 && <button className="lb-nav prev" onClick={() => setI(i - 1)} aria-label="Previous photo"><ChevronLeft size={26} /></button>}
        {files.length > 1 && i < files.length - 1 && <button className="lb-nav next" onClick={() => setI(i + 1)} aria-label="Next photo"><ChevronRight size={26} /></button>}
      </div>
    </div>,
    document.body
  );
}
