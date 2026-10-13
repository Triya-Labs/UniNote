import { create } from 'zustand';
import { flushSync } from 'react-dom';

/** Every ink tool. Pens 0..2 share the 'pen' tool id with a pen index. */
export type ShapeTool = 'line' | 'rect' | 'ellipse' | 'arrow' | 'dimension' | 'text';
export type InkTool = 'pen' | 'highlighter' | 'eraser' | 'lasso' | ShapeTool | 'callout';

export const SHAPE_TOOLS: ShapeTool[] = ['line', 'arrow', 'rect', 'ellipse', 'dimension', 'text'];

/** Theme-aware pen colour names (rendered via --pen-<name> CSS variables). */
export const INK_COLORS = ['ink', 'blue', 'red', 'green', 'amber', 'violet', 'teal'] as const;
export type InkColor = (typeof INK_COLORS)[number] | string;

export const COLOR_LABEL: Record<string, string> = {
  ink: 'Black', blue: 'Blue', red: 'Red', green: 'Green', amber: 'Amber', violet: 'Violet', teal: 'Teal'
};

export interface PenSlot {
  color: InkColor;
  width: number;
}

export interface PenState {
  tool: InkTool;
  pen: number; // active pen slot 0..2
  pens: PenSlot[];
  highlighter: PenSlot;
  shapeWidth: number;
  textSize: number;
  /** Finger (touch) draws instead of scrolling. */
  fingerDraws: boolean;
  /** A real pen has been used on this device: surfaces switch to touch-action none and scroll by finger manually. */
  penSeen: boolean;
  /** Last shape tool picked (for the palette's shapes button). */
  lastShape: ShapeTool;
}

const KEY = 'uninote.pen.v1';

const defaults = (): PenState => ({
  tool: 'pen',
  pen: 0,
  pens: [
    { color: 'ink', width: 2 },
    { color: 'blue', width: 2 },
    { color: 'red', width: 2 }
  ],
  highlighter: { color: 'amber', width: 14 },
  shapeWidth: 1.6,
  textSize: 15,
  fingerDraws: false,
  penSeen: false,
  lastShape: 'line'
});

function load(): PenState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults(), ...JSON.parse(raw) };
  } catch { /* storage unavailable */ }
  return defaults();
}

export const usePen = create<PenState>(() => load());

usePen.subscribe((s) => {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
});

export const pen = () => usePen.getState();

export function setTool(tool: InkTool, penIndex?: number) {
  const patch: Partial<PenState> = { tool };
  if (penIndex != null) patch.pen = penIndex;
  if ((SHAPE_TOOLS as string[]).includes(tool)) patch.lastShape = tool as ShapeTool;
  usePen.setState(patch);
}

export function setPenState(patch: Partial<PenState>) {
  usePen.setState(patch);
}

/** Colour of the current tool. */
export function activeColor(s: PenState = pen()): string {
  if (s.tool === 'highlighter') return s.highlighter.color;
  return s.pens[s.pen]?.color ?? 'ink';
}

/** Width of the current tool. */
export function activeWidth(s: PenState = pen()): number {
  if (s.tool === 'highlighter') return s.highlighter.width;
  if (s.tool === 'pen') return s.pens[s.pen]?.width ?? 2;
  if (s.tool === 'text' || s.tool === 'callout') return s.textSize;
  return s.shapeWidth;
}

/** Change the colour of the current tool (pen slot or highlighter). */
export function setActiveColor(color: string) {
  const s = pen();
  if (s.tool === 'highlighter') usePen.setState({ highlighter: { ...s.highlighter, color } });
  else {
    const pens = s.pens.slice();
    pens[s.pen] = { ...pens[s.pen], color };
    usePen.setState({ pens, tool: s.tool === 'eraser' || s.tool === 'lasso' ? 'pen' : s.tool });
  }
}

/** Change the width of the current tool. */
export function setActiveWidth(width: number) {
  const s = pen();
  if (s.tool === 'highlighter') usePen.setState({ highlighter: { ...s.highlighter, width } });
  else if (s.tool === 'pen') {
    const pens = s.pens.slice();
    pens[s.pen] = { ...pens[s.pen], width };
    usePen.setState({ pens });
  } else if (s.tool === 'text' || s.tool === 'callout') usePen.setState({ textSize: width });
  else usePen.setState({ shapeWidth: width });
}

// ------------------------------------------------------------------ global pen contact (palm rejection)

let penDown = 0;
let lastPenUp = 0;

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') {
      penDown++;
      if (!pen().penSeen) usePen.setState({ penSeen: true });
    }
  }, true);
  const up = (e: PointerEvent) => {
    if (e.pointerType === 'pen') { penDown = Math.max(0, penDown - 1); lastPenUp = Date.now(); }
  };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
}

/** True while a pen touches the screen (and briefly after): touches are then the palm and are ignored. */
export const palmBlocked = () => penDown > 0 || Date.now() - lastPenUp < 350;

/** The ink surface the user drew on last (the palette's undo button acts on it). */
export const lastSurface: { current: { undo: () => void; redo: () => void; key?: string } | null } = { current: null };

// ------------------------------------------------------------------ pen without a mode

/** Marks a pointerdown we re-dispatched ourselves (see penWake), so wake handlers ignore it. */
const REPLAY = Symbol('ink-replay');
export const isReplayedPointerDown = (e: Event) => (e as any)[REPLAY] === true;

/**
 * "A pen touching the page draws, wherever it lands, with no mode to enter first." A surface that is not active
 * yet (margin strip, photo, PDF page) calls this from its pointerdown when `pointerType === 'pen'`: it runs `wake`
 * synchronously (so the ink SVG is rendered and accepting input) and replays the same pointerdown onto that SVG,
 * so the very first stroke is not lost. Returns true when the stroke was handed over.
 */
export function penWake(e: PointerEvent, host: HTMLElement | null, wake: () => void): boolean {
  if (e.pointerType !== 'pen' || isReplayedPointerDown(e) || !host) return false;
  e.preventDefault(); // no text selection / compat mouse events from the original contact
  e.stopPropagation();
  try { flushSync(wake); } catch { wake(); }
  const svg = host.querySelector<SVGSVGElement>('svg.ink-svg');
  if (!svg) return false;
  const init: PointerEventInit = {
    bubbles: true, cancelable: true, composed: true, view: window,
    pointerId: e.pointerId, pointerType: 'pen', isPrimary: e.isPrimary,
    clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY,
    button: e.button, buttons: e.buttons, pressure: e.pressure, tangentialPressure: e.tangentialPressure,
    tiltX: e.tiltX, tiltY: e.tiltY, twist: e.twist, width: e.width, height: e.height,
    ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey
  };
  const ev = new PointerEvent('pointerdown', init);
  (ev as any)[REPLAY] = true;
  svg.dispatchEvent(ev);
  return true;
}
