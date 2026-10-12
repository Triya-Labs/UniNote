import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, vaultNotebooks } from '../../store';

/** A per-device preference stored in localStorage (falls back to memory when storage is unavailable). */
export function useLocalPref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const raw = localStorage.getItem(key); return raw != null ? (JSON.parse(raw) as T) : initial; } catch { return initial; }
  });
  const set = (nv: T) => {
    setV(nv);
    try { localStorage.setItem(key, JSON.stringify(nv)); } catch { /* ignore */ }
  };
  return [v, set];
}

/** "All notebooks" + every notebook (system notebooks included at the end). */
export function NotebookSelect({ value, onChange, includeSystem = true }: { value?: string; onChange: (id?: string) => void; includeSystem?: boolean }) {
  const nbs = useStore(useShallow((s) => vaultNotebooks(s)));
  const user = nbs.filter((n) => !n.system);
  const sys = nbs.filter((n) => n.system);
  return (
    <select className="select vw-select" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} aria-label="Notebook">
      <option value="">All notebooks</option>
      {user.map((n) => <option key={n.id} value={n.id}>{n.icon} {n.title}</option>)}
      {includeSystem && sys.map((n) => <option key={n.id} value={n.id}>{n.icon} {n.title}</option>)}
    </select>
  );
}
