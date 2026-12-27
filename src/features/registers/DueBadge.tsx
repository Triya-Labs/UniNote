import { useEffect } from 'react';
import { useStore, useSettings } from '../../store';
import { actionItems } from './ActionsView';
import { dueNow } from './ics';

/** Keeps the count of due actions on the installed app's icon (where the system supports it). */
export function DueBadge() {
  const on = useSettings().dueBadge !== false;
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (!nav.setAppBadge) return;
    let shown = -1, timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const s = useStore.getState();
      const n = on ? dueNow(actionItems(s.pages, s.vaultId)) : 0;
      if (n === shown) return;
      shown = n;
      (n ? nav.setAppBadge!(n) : nav.clearAppBadge?.())?.catch(() => {});
    };
    update();
    // Typing changes pages many times a second; the badge can wait for a pause. The hourly check is for midnight.
    const off = useStore.subscribe((s, prev) => { if (s.pages !== prev.pages) { clearTimeout(timer); timer = setTimeout(update, 2000); } });
    const hourly = setInterval(update, 3600_000);
    document.addEventListener('visibilitychange', update);
    return () => { off(); clearTimeout(timer); clearInterval(hourly); document.removeEventListener('visibilitychange', update); };
  }, [on]);
  return null;
}
