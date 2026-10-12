// Visual-viewport CSS variables for phones (iOS Safari in particular).
//
//   --vvh  visual viewport height in px (what is actually visible, toolbars and keyboard excluded)
//   --kb   on-screen keyboard inset in px: the part of the layout viewport hidden under the keyboard
//
// Both live on <html>. Desktop browsers and Android Chrome (which resizes the layout viewport for the
// keyboard) leave --kb at 0, so CSS can use `calc(84px + var(--kb, 0px))` unconditionally.

let installed = false;

export function installViewportVars(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const vv = window.visualViewport;
  if (!vv) return; // no-op: --vvh / --kb fall back to their CSS defaults

  const root = document.documentElement;
  let raf = 0;
  let lastVvh = -1;
  let lastKb = -1;

  const apply = () => {
    raf = 0;
    // Pinch zoom shrinks the visual viewport too; that is not a keyboard, so only measure at 1:1.
    const zoomed = vv.scale > 1.01;
    const vvh = Math.round(vv.height);
    const kb = zoomed ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    if (vvh !== lastVvh) { lastVvh = vvh; root.style.setProperty('--vvh', vvh + 'px'); }
    if (kb !== lastKb) { lastKb = kb; root.style.setProperty('--kb', kb + 'px'); }
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };

  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  window.addEventListener('orientationchange', schedule);
  apply();
}
