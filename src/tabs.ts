// One writer per vault: the first tab holds a Web Lock; later tabs are read-only until they take over.
// Falls back to a BroadcastChannel handshake where Web Locks are unavailable.

import { useStore, flush } from './store';

export type TabRole = 'writer' | 'reader' | 'yielded';

const LOCK = 'uninote-writer';
const CH = 'uninote-tabs';
const tabId = Math.random().toString(36).slice(2);
let channel: BroadcastChannel | null = null;
let release: (() => void) | null = null;

const hasLocks = typeof navigator !== 'undefined' && 'locks' in navigator && !!(navigator as any).locks?.request;

function post(msg: Record<string, unknown>) {
  try { channel?.postMessage({ ...msg, from: tabId }); } catch { /* ignore */ }
}

async function tryLock(): Promise<boolean> {
  if (!hasLocks) return true;
  return new Promise<boolean>((resolve) => {
    (navigator as any).locks.request(LOCK, { ifAvailable: true }, (lock: unknown) => {
      if (!lock) { resolve(false); return; }
      resolve(true);
      // Hold the lock for the life of this tab, or until we yield.
      return new Promise<void>((done) => { release = done; });
    }).catch(() => resolve(true));
  });
}

/** Decide this tab's role. Resolves to 'writer' or 'reader'. */
export async function claimWriter(): Promise<TabRole> {
  try { channel = new BroadcastChannel(CH); } catch { channel = null; }
  channel?.addEventListener('message', onMessage);

  let writer = await tryLock();
  if (!hasLocks && channel) {
    // Handshake fallback: anyone already here?
    writer = await new Promise<boolean>((resolve) => {
      let answered = false;
      const h = (e: MessageEvent) => { if (e.data?.type === 'present' && e.data.from !== tabId) { answered = true; resolve(false); } };
      channel!.addEventListener('message', h);
      post({ type: 'hello' });
      setTimeout(() => { channel!.removeEventListener('message', h); if (!answered) resolve(true); }, 350);
    });
  }
  const role: TabRole = writer ? 'writer' : 'reader';
  useStore.setState({ tab: role });
  return role;
}

function onMessage(e: MessageEvent) {
  const d = e.data ?? {};
  if (d.from === tabId) return;
  const role = useStore.getState().tab;
  if (d.type === 'hello' && role === 'writer') post({ type: 'present' });
  if (d.type === 'takeover' && role === 'writer') yieldWriter();
  if (d.type === 'yielded' && role === 'reader' && !hasLocks) {
    // Fallback path: the writer stepped down; reload to become the writer with fresh data.
    location.reload();
  }
}

/** This tab stops writing: flush, release the lock, show the "another tab took over" screen. */
async function yieldWriter() {
  try { await flush(); } catch { /* best effort */ }
  useStore.setState({ tab: 'yielded' });
  release?.();
  release = null;
  post({ type: 'yielded' });
}

/** Ask the writing tab to step down, then reload this tab as the writer. */
export async function takeOver() {
  post({ type: 'takeover' });
  if (hasLocks) {
    // Wait until the lock is free (the writer releases it after flushing), then reload with fresh data.
    await (navigator as any).locks.request(LOCK, () => Promise.resolve()).catch(() => {});
    location.reload();
  }
  // Without Web Locks, the 'yielded' message triggers the reload.
}
