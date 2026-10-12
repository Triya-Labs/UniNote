import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

/** Elements inside `root` that Tab can reach (visible, not inert). */
export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[inert],[aria-hidden="true"]') && (el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement)
  );
}

interface Trap { prev: HTMLElement | null; block?: string; closed: boolean }
/** One record per trapping root. It survives React's dev-mode effect re-run, so the remembered element is the real one. */
const TRAPS = new Map<HTMLElement, Trap>();

/**
 * Keeps keyboard focus inside `ref` while `active`: remembers the element that had focus, moves focus in
 * (opts.initial selector → [autofocus] → first focusable → the root), cycles Tab / Shift+Tab, and gives focus back
 * when deactivated. If the remembered element is gone (a block's textarea unmounts on blur), its block is focused instead.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, opts: { initial?: string; restore?: boolean } = {}) {
  const { initial, restore = true } = opts;
  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root) return;
    let trap = TRAPS.get(root);
    if (!trap) {
      const prev = document.activeElement as HTMLElement | null;
      trap = { prev, block: prev?.closest<HTMLElement>('[data-block]')?.id, closed: false };
      TRAPS.set(root, trap);
    }
    trap.closed = false;
    const t = trap;

    if (!root.contains(document.activeElement)) {
      const first = (initial && (root.matches(initial) ? root : root.querySelector<HTMLElement>(initial))) ||
        root.querySelector<HTMLElement>('[autofocus]') || focusables(root)[0] || root;
      first.focus({ preventScroll: true });
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusables(root);
      const a = document.activeElement as HTMLElement | null;
      if (!list.length) { e.preventDefault(); root.focus(); return; }
      const i = a ? list.indexOf(a) : -1;
      const outside = !a || !root.contains(a);
      if (e.shiftKey && (i <= 0 || outside)) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (i === list.length - 1 || outside)) { e.preventDefault(); list[0].focus(); }
    };
    root.addEventListener('keydown', onKey);

    return () => {
      root.removeEventListener('keydown', onKey);
      t.closed = true;
      // After React has finished the commit: a dev re-mount reopens the same trap, and an `inert` ancestor may still be
      // in place during cleanup.
      queueMicrotask(() => {
        if (!t.closed || TRAPS.get(root) !== t) return;
        TRAPS.delete(root);
        if (!restore) return;
        const a = document.activeElement;
        if (a && a !== document.body && !root.contains(a) && a.isConnected) return; // something else took focus
        const { prev, block } = t;
        if (prev && prev.isConnected && prev !== document.body) { prev.focus({ preventScroll: true }); return; }
        const blk = block ? document.getElementById(block) : null;
        const target = blk && ((blk.querySelector('.block-body') ?? blk).querySelector<HTMLElement>(FOCUSABLE) ?? blk);
        target?.focus({ preventScroll: true });
      });
    };
  }, [ref, active, initial, restore]);
}
