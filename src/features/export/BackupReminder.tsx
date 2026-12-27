// Gentle backup reminder banner + a "Backup & export" card for Settings.
import { useState } from 'react';
import { ShieldAlert, ShieldCheck, Archive, Upload, FileText, ClipboardCheck, Loader2 } from 'lucide-react';
import { useStore, useSettings, updateSettings } from '../../store';
import { isoDateTime } from '../../util/dates';
import { exportVault, importAny } from './archive';
import { pickFile } from './files';
import { folderCovers, useFolder } from './folder';
import './export.css';

const SNOOZE_KEY = 'uninote.backupSnoozeUntil';

function readSnooze(): number {
  try { return Number(localStorage.getItem(SNOOZE_KEY) || 0); } catch { return 0; }
}

export function useBackupStatus() {
  const st = useSettings();
  const createdAt = useStore((s) => s.vaults.find((v) => v.id === s.vaultId)?.createdAt ?? Date.now());
  const at = st.lastBackupAt;
  const interval = st.backupIntervalDays ?? 7;
  const since = Date.now() - (at ?? createdAt);
  const days = Math.floor(since / 864e5);
  const due = interval > 0 && since > interval * 864e5;
  const label = !at ? 'Never backed up' : days === 0 ? 'Backed up today' : days === 1 ? 'Backed up yesterday' : `Last backup ${days} days ago`;
  return { at, days, due, interval, label };
}

/** Mount once near the app root: shows a small banner when a backup is due. */
export function BackupReminder() {
  const ready = useStore((s) => s.ready);
  const { due, label, at } = useBackupStatus();
  const [snoozedUntil, setSnoozedUntil] = useState(readSnooze);
  const [busy, setBusy] = useState(false);
  const covered = useFolder(folderCovers);
  if (!ready || !due || covered || snoozedUntil > Date.now()) return null;
  const snooze = () => {
    const until = Date.now() + 864e5;
    try { localStorage.setItem(SNOOZE_KEY, String(until)); } catch { /* private mode */ }
    setSnoozedUntil(until);
  };
  return (
    <div className="backup-nudge" role="status">
      <ShieldAlert size={18} />
      <div className="bn-text">
        <b>{label}</b>
        <span className="xs muted">{at ? 'Your notes live only on this device.' : 'Everything lives only on this device.'} A backup is one .zip with pages, files and history.</span>
      </div>
      <button className="btn sm primary" disabled={busy} onClick={async () => { setBusy(true); try { await exportVault(); } finally { setBusy(false); } }}>
        {busy ? <Loader2 size={13} className="spin" /> : <Archive size={13} />} Back up now
      </button>
      <button className="btn sm" onClick={snooze}>Later</button>
    </div>
  );
}

/** Settings card: last backup, interval, back up / restore / import. */
export function BackupCard() {
  const { at, due, interval, label } = useBackupStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>) => { setBusy(key); try { await fn(); } finally { setBusy(null); } };
  const pickAndImport = (accept: string) => async () => {
    const files = await pickFile(accept, accept.includes('.md'));
    for (const f of files ?? []) await importAny(f);
  };
  return (
    <div className="backup-card">
      <div className={'bc-status ' + (due ? 'due' : 'ok')}>
        {due ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
        <span><b>{label}</b>{at ? <span className="muted"> · {isoDateTime(at)}</span> : null}</span>
      </div>
      <label className="bc-row">
        Remind me to back up
        <select className="select" style={{ width: 'auto' }} value={interval} onChange={(e) => updateSettings({ backupIntervalDays: Number(e.target.value) })}>
          <option value={1}>every day</option>
          <option value={3}>every 3 days</option>
          <option value={7}>every week</option>
          <option value={14}>every 2 weeks</option>
          <option value={30}>every month</option>
          <option value={0}>never</option>
        </select>
      </label>
      <div className="bc-actions">
        <button className="btn primary" disabled={!!busy} onClick={() => run('backup', () => exportVault())}>
          {busy === 'backup' ? <Loader2 size={14} className="spin" /> : <Archive size={14} />} Back up now
        </button>
        <button className="btn outline" disabled={!!busy} onClick={() => run('restore', pickAndImport('.zip,application/zip,.json'))}>
          <Upload size={14} /> Restore from archive…
        </button>
        <button className="btn outline" disabled={!!busy} onClick={() => run('md', pickAndImport('.md,.markdown,.txt,text/markdown,text/plain,.zip'))}>
          <FileText size={14} /> Import Markdown / text…
        </button>
        <button className="btn outline" disabled={!!busy} onClick={() => run('review', pickAndImport('.json,application/json'))}>
          <ClipboardCheck size={14} /> Import review file…
        </button>
      </div>
      <p className="bc-note">
        A backup is one .zip: <b>vault.json</b> (everything, including history and revisions), a folder of readable Markdown per notebook,
        the original attachments and <b>library.bib</b>. Restoring brings back revisions and sources too.
      </p>
    </div>
  );
}
