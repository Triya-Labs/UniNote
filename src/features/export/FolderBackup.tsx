import { useEffect, useState } from 'react';
import { FolderSync, FolderX } from 'lucide-react';
import { useStore } from '../../store';
import { folderStale, folderSupported, refreshFolder, resumeFolder, runFolderBackup, useFolder } from './folder';
import './export.css';

/** Runs the daily folder backup while the app is open. Browsers take folder access away on restart unless the person
 *  allowed it for every visit; then this asks for one click. */
export function FolderBackup() {
  const vaultId = useStore((s) => s.vaultId);
  const f = useFolder();
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (!folderSupported()) return;
    setLater(false);
    void refreshFolder();
    // Not while the app is starting; then once an hour, so a tab left open for days still backs up daily.
    const first = setTimeout(() => { void runFolderBackup(); }, 60_000);
    const hourly = setInterval(() => { void runFolderBackup(); }, 3600_000);
    return () => { clearTimeout(first); clearInterval(hourly); };
  }, [vaultId]);
  if (later || !folderStale(f) || (f.state !== 'paused' && f.state !== 'error')) return null;
  const paused = f.state === 'paused';
  return (
    <div className="backup-nudge" role="status">
      {paused ? <FolderSync size={18} /> : <FolderX size={18} />}
      <div className="bn-text">
        <b>{paused ? 'Folder backup needs your permission' : 'Folder backup did not work'}</b>
        <span className="xs muted">{paused ? `The browser asks again after a restart. Choose “Allow on every visit” to skip this next time. Folder: ${f.name}` : f.error}</span>
      </div>
      <button className="btn sm primary" onClick={() => { void (paused ? resumeFolder() : runFolderBackup(true)); }}>{paused ? 'Allow' : 'Try again'}</button>
      <button className="btn sm" onClick={() => setLater(true)}>Later</button>
    </div>
  );
}
