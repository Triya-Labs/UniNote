import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Modal } from './Modal';

interface AskReq {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  confirm?: string;
  danger?: boolean;
  message?: string;
  input?: boolean;
  /** Hide what is typed. */
  password?: boolean;
  options?: { value: string; label: string }[];
  resolve: (v: string | null) => void;
}

const useDialogs = create<{ req: AskReq | null }>(() => ({ req: null }));

/** Ask for a text value. Resolves null on cancel. */
export function ask(o: Omit<AskReq, 'resolve' | 'input'>): Promise<string | null> {
  return new Promise((resolve) => useDialogs.setState({ req: { input: true, ...o, resolve } }));
}

/** Ask for confirmation. */
export function confirmDialog(o: { title: string; message?: string; confirm?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) =>
    useDialogs.setState({ req: { ...o, input: false, resolve: (v) => resolve(v != null) } })
  );
}

export function DialogHost() {
  const req = useDialogs((s) => s.req);
  const [v, setV] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (req) {
      setV(req.initial ?? req.options?.[0]?.value ?? '');
      setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 30);
    }
  }, [req]);
  if (!req) return null;
  const done = (val: string | null) => { useDialogs.setState({ req: null }); req.resolve(val); };
  return (
    <Modal
      title={req.title}
      onClose={() => done(null)}
      footer={
        <>
          <button className="btn outline" onClick={() => done(null)}>Cancel</button>
          <button className={'btn primary' + (req.danger ? ' danger-fill' : '')} style={req.danger ? { background: 'var(--red)' } : undefined} onClick={() => done(req.input ? v : '')}>
            {req.confirm ?? 'OK'}
          </button>
        </>
      }
    >
      <form onSubmit={(e) => { e.preventDefault(); done(req.input ? v : ''); }} className="col">
        {req.message && <p style={{ margin: 0 }} className="small">{req.message}</p>}
        {req.input && (
          <div className="field">
            {req.label && <label>{req.label}</label>}
            {req.options ? (
              <select className="select" value={v} onChange={(e) => setV(e.target.value)}>
                {req.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input ref={ref} className="input" type={req.password ? 'password' : 'text'} autoComplete={req.password ? 'off' : undefined} value={v} placeholder={req.placeholder} onChange={(e) => setV(e.target.value)} />
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
