import { useEffect, useState } from 'react';
import { Square } from 'lucide-react';
import { openPage } from '../../store';
import { fmtTime } from './recorder';
import { useRecording, finishRecording } from './session';
import './media.css';

/** Shown in the top bar while a recording runs, on every page: how long, a way back to it, and stop. */
export function RecordingPill() {
  const active = useRecording((s) => s.active);
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!active) return;
    const tick = () => setT(active.rec.elapsed());
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [active]);
  if (!active) return null;
  return (
    <span className="rec-pill" role="status">
      <button className="rec-pill-t tnum" onClick={() => openPage(active.pageId, active.blockId)} title="Go to the recording">
        <span className="au-dot" aria-hidden="true" /> {fmtTime(t)}
      </button>
      <button className="btn icon sm" onClick={() => { void finishRecording(); }} aria-label="Stop recording" title="Stop recording"><Square size={12} fill="currentColor" /></button>
    </span>
  );
}
