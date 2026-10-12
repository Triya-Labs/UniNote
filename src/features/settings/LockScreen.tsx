import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Delete, Lock } from 'lucide-react';
import { useStore, setUI, settings, useSettings } from '../../store';
import { verifyPin, readLockout, writeLockout, PIN_LEN_KEY } from './pin';
import { useFocusTrap } from '../../ui/focusTrap';
import './settings.css';

export const LOCK_AFTER_KEY = 'uninote.lock.after';
/** Minutes in the background before the PIN is asked again (0 = immediately, -1 = only on open). Default 5. */
export function readLockAfter(): number {
  try { const v = localStorage.getItem(LOCK_AFTER_KEY); return v == null ? 5 : Number(v); } catch { return 5; }
}

/** Digits in the current vault's PIN (for the dots); unknown → 4. */
function pinLength(vaultId: string): number {
  try { const n = Number(localStorage.getItem(PIN_LEN_KEY + ':' + vaultId)); return n >= 4 && n <= 8 ? n : 4; } catch { return 4; }
}

let startupChecked = false;

/** Full-screen PIN overlay. Locks on start when a PIN is set, and after N minutes in the background. */
export function LockScreen() {
  const locked = useStore((s) => s.ui.locked);
  const st = useSettings();

  // Lock when the app opens (before first paint, so notes never flash).
  useLayoutEffect(() => {
    if (startupChecked) return;
    startupChecked = true;
    if (settings().lockPin) setUI({ locked: true });
  }, []);

  // Lock after time in the background.
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (!settings().lockPin) return;
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      const after = readLockAfter();
      if (hiddenAt && after >= 0 && Date.now() - hiddenAt >= after * 60_000) setUI({ locked: true });
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // The app behind the lock must not be reachable by Tab or screen readers.
  useEffect(() => {
    const app = document.querySelector<HTMLElement>('.app');
    if (!app) return;
    if (locked && st.lockPin) app.setAttribute('inert', '');
    else app.removeAttribute('inert');
    return () => app.removeAttribute('inert');
  }, [locked, st.lockPin]);

  if (!locked || !st.lockPin) return null;
  return <Pad stored={st.lockPin} />;
}

function Pad({ stored }: { stored: string }) {
  const vaultId = useStore((s) => s.vaultId);
  const len = pinLength(vaultId);
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const [shake, setShake] = useState(0);
  const [tries, setTries] = useState(() => readLockout().tries);
  const [wait, setWait] = useState(() => Math.max(0, Math.ceil((readLockout().until - Date.now()) / 1000)));
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const vault = useStore((s) => s.vaults.find((x) => x.id === s.vaultId)?.name ?? 'UniNote');

  // Focus lands on the pad itself (digits typed anywhere on it count); Tab cycles the keys; focus returns after unlocking.
  useFocusTrap(ref, true, { initial: '.lock' });
  useEffect(() => {
    if (!wait) return;
    const t = setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearInterval(t);
  }, [wait > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (val: string) => {
    if (busy) return;
    setBusy(true);
    const ok = await verifyPin(val, stored);
    setBusy(false);
    if (ok) { writeLockout(0, 0); setUI({ locked: false }); return; }
    const n = tries + 1;
    setTries(n);
    setErr('Wrong PIN');
    setShake((s) => s + 1);
    setV('');
    navigator.vibrate?.([30, 40, 30]);
    // Throttle grows with repeated failures and survives a reload.
    const secs = n % 5 === 0 ? Math.min(300, 30 * Math.pow(2, Math.floor(n / 5) - 1)) : 0;
    writeLockout(n, secs ? Date.now() + secs * 1000 : 0);
    if (secs) setWait(secs);
  };
  const press = (d: string) => {
    if (wait || busy) return;
    setErr('');
    const nv = (v + d).slice(0, 8);
    setV(nv);
    if (nv.length === len) setTimeout(() => submit(nv), 90);
  };
  const back = () => { setErr(''); setV((x) => x.slice(0, -1)); };

  const onKey = (e: React.KeyboardEvent) => {
    if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); back(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (v) submit(v); }
    e.stopPropagation();
  };

  return createPortal(
    <div className="lock" role="dialog" aria-modal="true" aria-label="App locked" tabIndex={-1} ref={ref} onKeyDown={onKey}>
      <div className="lock-card">
        <span className="lock-logo" aria-hidden>U</span>
        <div className="lock-t"><Lock size={14} /> {vault} is locked</div>
        <div key={shake} className={'lock-dots' + (shake ? ' shake' : '')} aria-live="polite" aria-label={`${v.length} digits entered`}>
          {Array.from({ length: len }, (_, i) => <i key={i} className={i < v.length ? 'on' : ''} />)}
        </div>
        <div className="lock-msg small" role="alert">{wait ? `Too many tries — wait ${wait} s` : err || 'Enter your PIN'}</div>
        <div className="lock-keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} className="lock-key tnum" onClick={() => press(d)} disabled={!!wait}>{d}</button>)}
          <span />
          <button className="lock-key tnum" onClick={() => press('0')} disabled={!!wait}>0</button>
          <button className="lock-key lock-back" onClick={back} aria-label="Delete digit"><Delete size={20} /></button>
        </div>
        <button className="btn sm lock-help" onClick={() => setHelp(!help)}>Forgot the PIN?</button>
        {help && <p className="xs lock-help-t">The PIN only keeps casual eyes out on shared devices. It is stored as a salted hash and cannot be recovered or reset from here. Clearing this site’s data in the browser removes the lock — and the notes on this device, unless you have a backup to restore.</p>}
      </div>
    </div>,
    document.body
  );
}
