// Tiny event bus: ask a calc block to highlight one of its lines (from the Quantities tab, inline chips, search).
import type { ID } from '../types';

export interface CalcLineFlash { blockId: ID; name?: string; line?: number }
const EVT = 'uninote:calc-line';

export function flashCalcLine(detail: CalcLineFlash, delay = 60) {
  setTimeout(() => window.dispatchEvent(new CustomEvent<CalcLineFlash>(EVT, { detail })), delay);
}

export function onCalcLineFlash(fn: (d: CalcLineFlash) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<CalcLineFlash>).detail);
  window.addEventListener(EVT, h);
  return () => window.removeEventListener(EVT, h);
}
