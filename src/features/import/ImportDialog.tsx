import { useState } from 'react';
import { FolderInput, Loader2, Upload } from 'lucide-react';
import { useStore, setUI, toast } from '../../store';
import { Modal } from '../../ui/Modal';
import { pickFile } from '../export';
import './import.css';

type App = 'notion' | 'onenote' | 'evernote';

const APPS: Record<App, { name: string; accept: string; steps: string[]; brings: string }> = {
  notion: {
    name: 'Notion', accept: '.zip,application/zip',
    steps: ['In Notion, open Settings, then General, and choose “Export all workspace content”. For one page, use the ••• menu and Export.', 'Choose the format “Markdown & CSV” and include subpages.', 'Pick the .zip file you get. There is no need to unpack it.'],
    brings: 'Pages keep their nesting, links, images and row properties. A database becomes a page with a table.'
  },
  onenote: {
    name: 'OneNote', accept: '.mht,.mhtml,.docx',
    steps: ['In OneNote for Windows, open File, then Export.', 'Choose Section, then “Single File Web Page (*.mht)”. If that is missing, choose Word Document (*.docx).', 'Pick the files here, one for each section.'],
    brings: 'Each section becomes a notebook with its pages, text, tables and images. Handwriting comes across as pictures.'
  },
  evernote: {
    name: 'Evernote', accept: '.enex',
    steps: ['In the Evernote desktop app, open the menu of a notebook and choose “Export notebook”.', 'Choose the ENEX format.', 'Pick the files here, one for each notebook.'],
    brings: 'Notes keep their dates, tags, checklists, images and attachments.'
  }
};

export function ImportDialog() {
  const open = useStore((s) => s.ui.dialog?.name === 'import');
  return open ? <Picker /> : null;
}

function Picker() {
  const [app, setApp] = useState<App>('notion');
  const [busy, setBusy] = useState(false);
  const a = APPS[app];
  const close = () => setUI({ dialog: null });
  const pick = async () => {
    const files = await pickFile(a.accept, app !== 'notion');
    if (!files?.length) return;
    setBusy(true);
    try {
      if (app === 'notion') await (await import('./notion')).importNotion(files[0]);
      else if (app === 'evernote') await (await import('./evernote')).importEvernote(files);
      else await (await import('./onenote')).importOneNote(files);
      close();
    } catch (e: any) {
      console.error('[UniNote] import failed', e);
      toast('Import failed: ' + (e?.message ?? e), { tone: 'err' });
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Bring notes from another app" icon={<FolderInput size={18} />} onClose={close} footer={
      <>
        <button className="btn outline" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={pick}>{busy ? <Loader2 size={14} className="spin" /> : <Upload size={14} />} Choose {app === 'notion' ? 'the .zip file' : 'files'}…</button>
      </>
    }>
      <div className="col" style={{ gap: 14 }}>
        <span className="seg im-seg" role="group" aria-label="App">
          {(Object.keys(APPS) as App[]).map((k) => <button key={k} aria-pressed={app === k} onClick={() => setApp(k)}>{APPS[k].name}</button>)}
        </span>
        <ol className="im-steps small">{a.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <p className="small" style={{ margin: 0 }}>{a.brings}</p>
        <p className="xs muted" style={{ margin: 0 }}>The files are read on this device and go into new notebooks. Your existing notes are not touched.</p>
      </div>
    </Modal>
  );
}
