import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Delete, Lock } from 'lucide-react';
import { useStore, setUI, settings, useSettings } from '../../store';
import './settings.css';

export const LOCK_AFTER_KEY = 'uninote.lock.after';
/** Minutes in the background before the PIN is asked again (0 = immediately, -1 = only on open). Default 5. */
export function readLockAfter(): number {
  try { const v = localStorage.getItem(LOCK_AFTER_KEY); return v == null ? 5 : Number(v); } catch { return 5; }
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

  if (!locked || !st.lockPin) return null;
  return <Pad pin={st.lockPin} />;
}

function Pad({ pin }: { pin: string }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const [shake, setShake] = useState(0);
  const [tries, setTries] = useState(0);
  const [wait, setWait] = useState(0);
  const [help, setHelp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const vault = useStore((s) => s.vaults.find((x) => x.id === s.vaultId)?.name ?? 'UniNote');

  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => {
    if (!wait) return;
    const t = setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearInterval(t);
  }, [wait > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (val: string) => {
    if (val === pin) { setUI({ locked: false }); return; }
    const n = tries + 1;
    setTries(n);
    setErr('Wrong PIN');
    setShake((s) => s + 1);
    setV('');
    navigator.vibrate?.([30, 40, 30]);
    if (n % 5 === 0) setWait(30);
  };
  const press = (d: string) => {
    if (wait) return;
    setErr('');
    const nv = (v + d).slice(0, 8);
    setV(nv);
    if (nv.length === pin.length) setTimeout(() => submit(nv), 90);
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
          {Array.from({ length: Math.max(pin.length, 4) }, (_, i) => <i key={i} className={i < v.length ? 'on' : ''} />)}
        </div>
        <div className="lock-msg small" role="alert">{wait ? `Too many tries — wait ${wait} s` : err || 'Enter your PIN'}</div>
        <div className="lock-keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} className="lock-key tnum" onClick={() => press(d)} disabled={!!wait}>{d}</button>)}
          <span />
          <button className="lock-key tnum" onClick={() => press('0')} disabled={!!wait}>0</button>
          <button className="lock-key lock-back" onClick={back} aria-label="Delete digit"><Delete size={20} /></button>
        </div>
        <button className="btn sm lock-help" onClick={() => setHelp(!help)}>Forgot the PIN?</button>
        {help && <p className="xs lock-help-t">The PIN only keeps casual eyes out on shared devices. It cannot be recovered or reset from here. Clearing this site’s data in the browser removes the lock — and the notes on this device, unless you have a backup to restore.</p>}
      </div>
    </div>,
    document.body
  );
}
