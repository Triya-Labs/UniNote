import { useEffect, type RefObject } from 'react';

/** Roots currently trapping focus (a StrictMode re-mount must not be mistaken for a close). */
const ACTIVE = new Set<HTMLElement>();
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

/** Elements inside `root` that Tab can reach (visible, not inert). */
export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[inert],[aria-hidden="true"]') && (el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement)
  );
}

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
    const prev = document.activeElement as HTMLElement | null;
    const prevBlock = prev?.closest<HTMLElement>('[data-block]')?.id;
    ACTIVE.add(root);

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
      ACTIVE.delete(root);
      if (!restore) return;
      // After React has finished the commit (an `inert` ancestor may still be in place during cleanup).
      queueMicrotask(() => {
        if (ACTIVE.has(root)) return; // re-activated (dev StrictMode), not closed
        const a = document.activeElement;
        if (a && a !== document.body && !root.contains(a) && a.isConnected) return; // something else took focus
        if (prev && prev.isConnected && prev !== document.body) { prev.focus({ preventScroll: true }); return; }
        const blk = prevBlock ? document.getElementById(prevBlock) : null;
        const target = blk && ((blk.querySelector('.block-body') ?? blk).querySelector<HTMLElement>(FOCUSABLE) ?? blk);
        target?.focus({ preventScroll: true });
      });
    };
  }, [ref, active, initial, restore]);
}
