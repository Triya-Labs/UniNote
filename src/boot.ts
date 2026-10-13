// Boot-time safety: crash counter, safe boot, and a tiny error reporter that works even before React mounts.

const CRASH_KEY = 'uninote.crash';
const CRASH_WINDOW = 60_000; // a crash within this many ms of boot counts as a boot crash

function readCrash(): { n: number; at: number } {
  try { const v = JSON.parse(localStorage.getItem(CRASH_KEY) ?? 'null'); if (v && typeof v.n === 'number') return v; } catch { /* ignore */ }
  return { n: 0, at: 0 };
}

/** True when the previous launch crashed shortly after boot: skip "last page" and open the Journal instead. */
export const safeBoot: boolean = (() => {
  const c = readCrash();
  return c.n > 0 && Date.now() - c.at < 24 * 3600_000;
})();

const bootAt = Date.now();

/** Record a render crash. Boot crashes (within the first minute) make the next launch a safe boot. */
export function recordCrash() {
  try {
    const c = readCrash();
    const early = Date.now() - bootAt < CRASH_WINDOW;
    localStorage.setItem(CRASH_KEY, JSON.stringify({ n: early || safeBoot ? c.n + 1 : c.n, at: Date.now() }));
  } catch { /* ignore */ }
}

/** Called once the app has run normally for a while: the next launch opens the last page again. */
export function clearCrash() {
  try { localStorage.removeItem(CRASH_KEY); } catch { /* ignore */ }
}

/** Human-readable message for any thrown value. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  if (typeof e === 'string') return e;
  try { return JSON.stringify(e); } catch { return String(e); }
}
