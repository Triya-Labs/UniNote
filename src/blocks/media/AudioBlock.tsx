import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Square, Play, Pause, Flag, X, RotateCcw, Download, MicOff } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { AudioData } from '../../types';
import { putFile, fileUrl, getFile, toast } from '../../store';
import { RichText } from '../../editor/RichText';
import { confirmDialog } from '../../ui/Dialogs';
import { download } from '../../util/misc';
import { startRecording, canRecord, micErrorMessage, resamplePeaks, fmtTime, type Recording } from './recorder';
import './media.css';

const SPEEDS = [1, 1.5, 2];

export function AudioBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<AudioData>) {
  const d = block.data;
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focus == null) return;
    root.current?.querySelector<HTMLElement>('.au-main-btn')?.focus();
    clearFocus();
  }, [focus]);

  return (
    <div className="au" ref={root}>
      {d.fileId && ctx.print ? (
        <div className="au-static small">
          <Mic size={14} /> Voice memo{d.duration ? ` · ${fmtTime(d.duration)}` : ''}{d.recordedAt ? ` · ${new Date(d.recordedAt).toLocaleString()}` : ''}
          {d.markers.length > 0 && <ol className="au-static-marks">{d.markers.map((m, i) => <li key={i}><span className="tnum">{fmtTime(m.t)}</span> {m.label}</li>)}</ol>}
        </div>
      ) : d.fileId ? (
        <Player block={block} page={page} editable={editable} update={update} focus={null} clearFocus={clearFocus} ctx={ctx} />
      ) : editable && !ctx.embedded && !ctx.print ? (
        <Recorder onDone={(r) => update(r)} />
      ) : (
        <div className="au-empty muted small"><MicOff size={16} /> No recording</div>
      )}
      {(d.caption || (editable && !ctx.print)) && (
        <RichText
          value={d.caption}
          pageId={page.id}
          editable={editable}
          onChange={(caption) => update({ caption })}
          placeholder="Caption — what is this memo about?"
          className="media-caption"
          showPlaceholder={editable}
          singleLine
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ recorder

function Recorder({ onDone }: { onDone: (patch: Partial<AudioData>) => void }) {
  const [rec, setRec] = useState<Recording | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [marks, setMarks] = useState<number[]>([]);
  const recRef = useRef<Recording | null>(null);

  useEffect(() => () => recRef.current?.cancel(), []);

  useEffect(() => {
    if (!rec) return;
    let raf = 0;
    const tick = () => {
      setT(rec.elapsed());
      setLevels((l) => [...l.slice(-47), rec.level()]);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rec]);

  const start = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await startRecording();
      recRef.current = r;
      setMarks([]); setLevels([]);
      setRec(r);
    } catch (e) {
      setErr(micErrorMessage(e));
    } finally { setBusy(false); }
  };
  // Markers live in a ref too: the Esc handler below captures `stop` from an earlier render.
  const marksRef = useRef<number[]>([]);
  const mark = () => { if (recRef.current) { const t = recRef.current.mark(); marksRef.current = [...marksRef.current, t]; setMarks(marksRef.current); } };
  const stop = async () => {
    const r = recRef.current;
    if (!r) return;
    setBusy(true);
    try {
      const res = await r.stop();
      recRef.current = null;
      setRec(null);
      const ext = res.blob.type.includes('mp4') ? 'm4a' : res.blob.type.includes('ogg') ? 'ogg' : 'webm';
      const fileId = await putFile(res.blob, `voice-memo-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`);
      onDone({ fileId, duration: res.duration, peaks: res.peaks, markers: marksRef.current.map((m, i) => ({ t: m, label: `Mark ${i + 1}` })), recordedAt: Date.now() });
      marksRef.current = [];
    } catch (e: any) {
      setErr('Recording failed: ' + (e?.message ?? e));
    } finally { setBusy(false); }
  };

  // M drops a marker, Space / Enter stops — while this recorder has focus or is recording.
  useEffect(() => {
    if (!rec) return;
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,[contenteditable="true"]');
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'm' || e.key === 'M') { e.preventDefault(); e.stopPropagation(); mark(); }
      if (e.key === 'Escape') { e.preventDefault(); stop(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [rec]);

  if (!canRecord()) {
    return <div className="au-empty muted small"><MicOff size={16} /> This browser cannot record audio.</div>;
  }

  const recording = !!rec;
  return (
    <div className={'au-rec' + (recording ? ' is-recording' : '')}>
      <button
        className="au-main-btn au-rec-btn"
        onClick={recording ? stop : start}
        disabled={busy}
        aria-label={recording ? 'Stop recording' : 'Record a voice memo'}
        title={recording ? 'Stop (Esc)' : 'Record'}
        style={recording ? { ['--lvl' as any]: levels.at(-1) ?? 0 } : undefined}
      >
        {recording ? <Square size={18} fill="currentColor" /> : <Mic size={20} />}
      </button>
      <div className="au-rec-mid">
        {recording ? (
          <>
            <div className="au-rec-top">
              <span className="au-dot" aria-hidden="true" />
              <span className="au-rec-label">Recording</span>
              <span className="au-time tnum">{fmtTime(t)}</span>
              {marks.length > 0 && <span className="chip amber tnum"><Flag size={11} /> {marks.length}</span>}
            </div>
            <div className="au-live" aria-hidden="true">
              {Array.from({ length: 48 }, (_, i) => {
                const v = levels[levels.length - 48 + i] ?? 0;
                return <i key={i} style={{ height: `${8 + v * 92}%` }} />;
              })}
            </div>
          </>
        ) : (
          <>
            <div className="au-rec-title">Voice memo</div>
            <div className="xs muted">{err ?? <>Tap to record. While recording, tap <b>Mark</b> or press <span className="kbd">M</span> to drop markers.</>}</div>
          </>
        )}
      </div>
      {recording && (
        <button className="btn au-mark-btn" onClick={mark} title="Drop a marker (M)"><Flag size={15} /> Mark</button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ player

function Player({ block, editable, update }: BlockProps<AudioData>) {
  const d = block.data;
  const audio = useRef<HTMLAudioElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [bars, setBars] = useState(72);
  const wave = useRef<HTMLDivElement>(null);
  const dur = d.duration && isFinite(d.duration) ? d.duration : 0;

  useEffect(() => {
    let dead = false;
    if (!d.fileId) return;
    fileUrl(d.fileId).then((u) => { if (!dead) { setUrl(u); setMissing(!u); } });
    return () => { dead = true; };
  }, [d.fileId]);

  useEffect(() => {
    const el = wave.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBars(Math.max(24, Math.min(160, Math.floor(el.clientWidth / 5)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => { if (audio.current) setT(audio.current.currentTime); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) { a.playbackRate = speed; a.play().catch((e) => toast('Could not play: ' + e.message, { tone: 'err' })); }
    else a.pause();
  };
  const seek = (s: number) => {
    const a = audio.current;
    const v = Math.max(0, Math.min(dur || a?.duration || 0, s));
    if (a) a.currentTime = v;
    setT(v);
  };
  const seekFromEvent = (e: React.PointerEvent) => {
    const r = wave.current!.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * (dur || 1));
  };
  const cycleSpeed = () => {
    const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(s);
    if (audio.current) audio.current.playbackRate = s;
  };
  const addMarker = useCallback(() => {
    const at = Math.round((audio.current?.currentTime ?? t) * 10) / 10;
    update((dd) => ({ markers: [...dd.markers, { t: at, label: `Mark ${dd.markers.length + 1}` }].sort((a, b) => a.t - b.t) }));
  }, [t, update]);

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea')) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(t - 5); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(t + 5); }
    else if ((e.key === 'm' || e.key === 'M') && editable) { e.preventDefault(); addMarker(); }
  };

  const peaks = resamplePeaks(d.peaks ?? [], bars);
  const progress = dur ? t / dur : 0;

  return (
    <div className="au-player" onKeyDown={onKey}>
      {url && (
        <audio
          ref={audio}
          src={url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setT(dur); }}
        />
      )}
      <div className="au-row">
        <button className="au-main-btn au-play" onClick={toggle} disabled={!url} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'}>
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />}
        </button>
        <div className="au-body">
          <div
            className="au-wave"
            ref={wave}
            role="slider"
            tabIndex={0}
            aria-label="Position"
            aria-valuemin={0}
            aria-valuemax={Math.round(dur)}
            aria-valuenow={Math.round(t)}
            aria-valuetext={`${fmtTime(t)} of ${fmtTime(dur)}`}
            onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); seekFromEvent(e); }}
            onPointerMove={(e) => { if (e.buttons === 1) seekFromEvent(e); }}
          >
            {peaks.map((p, i) => (
              <i key={i} className={(i + 0.5) / peaks.length <= progress ? 'on' : ''} style={{ height: `${10 + Math.pow(p, 0.8) * 90}%` }} />
            ))}
            {dur > 0 && d.markers.map((m, i) => (
              <button
                key={i}
                className="au-tick"
                style={{ left: `${(m.t / dur) * 100}%` }}
                title={`${m.label} · ${fmtTime(m.t)}`}
                aria-label={`Jump to ${m.label} at ${fmtTime(m.t)}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); seek(m.t); if (audio.current?.paused) toggle(); }}
              />
            ))}
            <span className="au-head" style={{ left: `${progress * 100}%` }} />
          </div>
          <div className="au-meta">
            <span className="tnum">{fmtTime(t)} <span className="muted">/ {fmtTime(dur)}</span></span>
            {d.recordedAt && <span className="muted hide-phone">· {new Date(d.recordedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>}
            <span className="spacer" />
            {missing && <span className="chip red">File missing on this device</span>}
            {editable && <button className="btn sm au-ghost" onClick={addMarker} title="Add a marker here (M)"><Flag size={13} /> Mark</button>}
            <button className="btn sm au-ghost tnum" onClick={cycleSpeed} title="Playback speed" aria-label={`Speed ${speed}×`}>{speed}×</button>
            <button className="btn icon sm au-ghost" onClick={async () => { const f = d.fileId && (await getFile(d.fileId)); if (f) download(f.name, f.blob); }} aria-label="Download" title="Download"><Download size={14} /></button>
            {editable && (
              <button className="btn icon sm au-ghost" title="Record again" aria-label="Record again" onClick={async () => {
                if (await confirmDialog({ title: 'Record again?', message: 'The current recording and its markers will be replaced. The old version stays in this page’s history.', confirm: 'Record again', danger: true })) {
                  update({ fileId: undefined, duration: undefined, peaks: undefined, markers: [] });
                }
              }}><RotateCcw size={14} /></button>
            )}
          </div>
        </div>
      </div>
      {d.markers.length > 0 && (
        <ol className="au-markers">
          {d.markers.map((m, i) => (
            <li key={i} className={Math.abs(t - m.t) < 0.6 && playing ? 'is-now' : ''}>
              <button className="au-mt tnum" onClick={() => { seek(m.t); if (audio.current?.paused) toggle(); }} title="Play from here">
                <Flag size={11} /> {fmtTime(m.t)}
              </button>
              {editable ? (
                <input
                  className="input bare au-ml"
                  value={m.label}
                  aria-label={`Marker ${i + 1} label`}
                  onChange={(e) => update((dd) => ({ markers: dd.markers.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) }))}
                />
              ) : <span className="au-ml">{m.label}</span>}
              {editable && (
                <button className="btn icon sm au-ghost au-mx" aria-label="Remove marker" onClick={() => update((dd) => ({ markers: dd.markers.filter((_, k) => k !== i) }))}><X size={12} /></button>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function audioToText(d: AudioData): string {
  return ['Voice memo', d.caption, ...d.markers.map((m) => m.label)].filter(Boolean).join(' · ');
}
