import { useCallback, useMemo, useRef, useState } from 'react';
import { downscaleImage } from '../../util/image';
import { Undo2, Redo2, MoreHorizontal, ImagePlus, ImageOff, Download, Trash2, Grid3x3, ChevronDown } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { InkStroke, SketchData } from '../../types';
import { useStore, putFile, toast } from '../../store';
import { Menu, type MenuEntry } from '../../ui/Popover';
import { confirmDialog } from '../../ui/Dialogs';
import { InkSurface, type InkSurfaceHandle } from '../../features/ink/InkSurface';
import { ToolButtons } from '../../features/ink/tools';
import { StrokesLayer, defaultLabels, svgToString, svgStringToPng } from '../../features/ink/render';
import { Paper, PAPERS, PaperSwatch } from './paper';
import { Caption, useFileUrl, fileDataUrl, saveAs, fileSlug } from './shared';
import './ink.css';

export const SKETCH_W = 720;

export function SketchBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<SketchData>) {
  const d = block.data;
  const W = d.width ?? SKETCH_W;
  const [liveH, setLiveH] = useState<number | null>(null);
  const H = liveH ?? d.height ?? 320;
  const penActive = useStore((s) => s.ui.penActive);
  const surf = useRef<InkSurfaceHandle>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [, setTick] = useState(0);
  const [menu, setMenu] = useState<{ el: HTMLElement; kind: 'paper' | 'more' } | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const bgUrl = useFileUrl(d.bg);
  const label = useMemo(() => defaultLabels(page), [page]);
  const strokes = d.strokes ?? [];
  const onChange = useCallback((s: InkStroke[]) => update({ strokes: s }), [update]);
  const onHistory = useCallback(() => setTick((n) => n + 1), []);

  const bg = (
    <>
      <rect className="ink-bg" width={W} height={H} fill="var(--paper)" />
      {bgUrl && <image className="ink-bg" href={bgUrl} x={0} y={0} width={W} height={H} preserveAspectRatio="xMidYMid slice" opacity={d.bgOpacity ?? 0.85} />}
      <Paper kind={d.paper} w={W} h={H} uid={block.id} />
    </>
  );

  // ---------------------------------------------------------------- static (print / embedded)
  if (ctx.print || ctx.embedded) {
    return (
      <figure className="sketch static">
        <div className="sketch-frame">
          <svg className="ink-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={d.caption || 'Sketch'}>
            {bg}
            <StrokesLayer strokes={strokes} label={label} />
          </svg>
        </div>
        <Caption value={d.caption} onChange={() => {}} editable={false} pageId={page.id} print />
      </figure>
    );
  }

  const exportFile = async (kind: 'svg' | 'png') => {
    const svg = surf.current?.svg();
    if (!svg) return;
    let doc = svgToString(svg, { width: W, height: H });
    if (d.bg && bgUrl) {
      const data = await fileDataUrl(d.bg);
      if (data) doc = doc.split(bgUrl).join(data);
    }
    const name = fileSlug(d.caption, 'sketch');
    if (kind === 'svg') saveAs(name + '.svg', doc);
    else {
      try { saveAs(name + '.png', await svgStringToPng(doc, W, H, 2)); }
      catch { toast('Could not render the PNG', { tone: 'err' }); }
    }
  };

  const setBg = async (f: File | undefined) => {
    if (!f) return;
    const small = await downscaleImage(f);
    const id = await putFile(small, (small as File).name || f.name || 'sketch-background');
    update({ bg: id });
    toast('Photo set as the sketch background');
  };

  const moreItems: MenuEntry[] = [
    { heading: 'Sketch' },
    ...(editable ? [
      { label: d.bg ? 'Replace background photo…' : 'Sketch over a photo…', icon: ImagePlus, sub: 'Sets a photo under the drawing', onSelect: () => fileIn.current?.click() },
      ...(d.bg ? [{ label: 'Remove background photo', icon: ImageOff, onSelect: () => update({ bg: undefined }) }] : [])
    ] : []),
    { label: 'Export SVG', icon: Download, onSelect: () => exportFile('svg') },
    { label: 'Export PNG', icon: Download, onSelect: () => exportFile('png') },
    ...(editable ? ['-' as const, {
      label: 'Clear drawing', icon: Trash2, danger: true, disabled: !strokes.length, onSelect: async () => {
        if (await confirmDialog({ title: 'Clear this sketch?', message: 'All ink in this sketch is removed. You can undo with Ctrl+Z.', confirm: 'Clear', danger: true })) surf.current?.clear();
      }
    }] : [])
  ];
  const paperItems: MenuEntry[] = [
    { heading: 'Paper' },
    ...PAPERS.map((p) => ({ label: p.label, icon: () => <PaperSwatch kind={p.id} />, sub: p.id === d.paper ? 'Current' : undefined, onSelect: () => update({ paper: p.id }) }))
  ];

  // ---------------------------------------------------------------- resize
  const onResizeDown = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY, h0 = H;
    const k = W / (frame.current?.getBoundingClientRect().width || W);
    let h = h0;
    const move = (ev: PointerEvent) => {
      h = Math.round(Math.max(100, Math.min(2000, h0 + (ev.clientY - y0) * k)) / 5) * 5;
      setLiveH(h);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setLiveH(null);
      if (h !== h0) update({ height: h });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const empty = strokes.length === 0;
  const canUndo = surf.current?.canUndo() ?? strokes.length > 0;
  const canRedo = surf.current?.canRedo() ?? false;

  return (
    <figure className={'sketch' + (editable ? ' editable' : '') + (liveH != null ? ' resizing' : '')}>
      <div ref={frame} className="sketch-frame">
        <InkSurface
          ref={surf}
          strokes={strokes}
          onChange={onChange}
          width={W}
          height={H}
          editable={editable}
          active={editable}
          page={page}
          label={label}
          historyKey={'sketch:' + block.id}
          background={bg}
          onHistory={onHistory}
          ariaLabel={d.caption ? `Sketch: ${d.caption}` : 'Sketch'}
        >
          {empty && editable && <div className="sketch-hint">Draw with a pen or mouse · hold still to straighten</div>}
        </InkSurface>
        <div className="sketch-bar" onPointerDown={(e) => e.stopPropagation()}>
          {editable && !penActive && (
            <div className="sketch-pill tools" role="toolbar" aria-label="Sketch tools">
              <ToolButtons compact />
            </div>
          )}
          <span className="spacer" />
          <div className="sketch-pill" role="toolbar" aria-label="Sketch actions">
            {editable && (
              <button className="btn sm sketch-paper" title="Paper" aria-label="Paper style" onClick={(e) => setMenu({ el: e.currentTarget, kind: 'paper' })}>
                <Grid3x3 size={14} /> <span className="hide-narrow">{PAPERS.find((p) => p.id === d.paper)?.label ?? 'Paper'}</span> <ChevronDown size={11} />
              </button>
            )}
            {editable && (
              <>
                <button className="btn icon sm" title="Undo (Ctrl+Z · double-tap with a finger)" aria-label="Undo" disabled={!canUndo} onClick={() => surf.current?.undo()}><Undo2 size={15} /></button>
                <button className="btn icon sm" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!canRedo} onClick={() => surf.current?.redo()}><Redo2 size={15} /></button>
              </>
            )}
            <button className="btn icon sm" title="More" aria-label="More sketch actions" onClick={(e) => setMenu({ el: e.currentTarget, kind: 'more' })}><MoreHorizontal size={15} /></button>
          </div>
        </div>
        {editable && (
          <div className="sketch-resize" onPointerDown={onResizeDown} title="Drag to resize" aria-label="Resize sketch" role="separator" aria-orientation="horizontal">
            <span />
          </div>
        )}
      </div>
      <Caption value={d.caption} onChange={(caption) => update({ caption })} editable={editable} pageId={page.id} focus={focus} onFocused={clearFocus} />
      <input ref={fileIn} type="file" accept="image/*" hidden onChange={(e) => { setBg(e.target.files?.[0]); e.target.value = ''; }} />
      {menu && <Menu anchor={menu.el} items={menu.kind === 'paper' ? paperItems : moreItems} onClose={() => setMenu(null)} width={menu.kind === 'paper' ? 200 : 250} placement="bottom-end" />}
    </figure>
  );
}
