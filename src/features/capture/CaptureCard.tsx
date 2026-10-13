import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { downscaleImage } from '../../util/image';
import { createPortal } from 'react-dom';
import {
  Camera, ImagePlus, Mic, Square, Play, PenLine, MapPin, X, Check, Undo2, Trash2, Zap, Loader2, CameraOff, SwitchCamera, GripVertical
} from 'lucide-react';
import { useStore, setUI, saveCapture, putFile, toast, navigate } from '../../store';
import { db } from '../../db';
import { makeBlock } from '../../blocks/defaults';
import { confirmDialog } from '../../ui/Dialogs';
import { hhmm } from '../../util/dates';
import { uid } from '../../util/id';
import type { Block, InkStroke } from '../../types';
import { startRecording, type Recording, type RecordingResult } from './recorder';
import './capture.css';

// ------------------------------------------------------------------ share target

interface SharePayload { title?: string; text?: string; url?: string; files?: { name: string; type: string; blob: Blob }[] }

/** Build capture blocks from shared text/link/files and file them into Scratch. */
async function fileShare(p: SharePayload) {
  const title = (p.title ?? '').trim();
  const text = (p.text ?? '').trim();
  let url = (p.url ?? '').trim();
  // Some apps put the link inside the text.
  if (!url) { const m = /https?:\/\/\S+/.exec(text); if (m) url = m[0]; }
  const blocks: Block[] = [];
  if (text) for (const para of text.split(/\n{2,}/)) if (para.trim()) blocks.push(makeBlock('text', { text: para.trim(), variant: 'p' }));
  if (url && !text.includes(url)) blocks.push(makeBlock('text', { text: url, variant: 'p' }));
  const imageIds: string[] = [];
  let n = 0;
  for (const f of p.files ?? []) {
    try {
      const type = f.type || f.blob.type || '';
      if (type.startsWith('image/')) {
        const small = await downscaleImage(new File([f.blob], f.name, { type }));
        imageIds.push(await putFile(small, (small as File).name || f.name));
      } else if (type.startsWith('audio/')) {
        const id = await putFile(f.blob, f.name);
        blocks.push(makeBlock('audio', { fileId: id, caption: f.name, markers: [] }));
      } else {
        const id = await putFile(f.blob, f.name);
        blocks.push(makeBlock('file', { fileId: id, name: f.name, size: f.blob.size, mime: type, addedAt: Date.now() }));
      }
      n++;
    } catch { /* storage error already toasted by putFile */ }
  }
  // Photos shared together stay in one card, in order (spec §6.5: bursts).
  if (imageIds.length) blocks.unshift(makeBlock('image', { fileId: imageIds[0], fileIds: imageIds, caption: '', annotations: [] }));
  if (!blocks.length && !title) return;
  if (!blocks.length) blocks.push(makeBlock('text', { text: '', variant: 'p' }));
  saveCapture(blocks, title);
  toast(`Shared into Scratch${n ? ` with ${n} file${n === 1 ? '' : 's'}` : ''} — saved on this device, ${hhmm()}`, { action: { label: 'Open Scratch', run: () => navigate({ name: 'scratch' }) } });
}

/**
 * Files a capture from the PWA share target, then cleans the URL. Two forms arrive here:
 * GET ./?share-target&title=…&text=…&url=… (text/links; older manifests), and
 * ./?share-target=<key> after the service worker parked a POSTed share (text, link and files) in the meta store.
 */
export function useShareTarget() {
  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    if (!sp.has('share-target')) return;
    const key = sp.get('share-target') ?? '';
    const clean = location.pathname + location.hash;
    history.replaceState(history.state, '', clean);
    if (key.startsWith('share:')) {
      db.meta.get(key).then(async (rec) => {
        if (!rec) return;
        await fileShare(rec.value as SharePayload);
        await db.meta.delete(key).catch(() => {});
      }).catch(() => {});
      return;
    }
    void fileShare({ title: sp.get('title') ?? '', text: sp.get('text') ?? '', url: sp.get('url') ?? '' });
  }, []);
}

// ------------------------------------------------------------------ card

export function CaptureCard() {
  useShareTarget();
  const open = useStore((s) => s.ui.captureOpen);
  if (!open) return null;
  return <Card />;
}

interface Photo { id: string; blob: Blob; url: string }
type CamState = 'off' | 'starting' | 'live' | 'denied' | 'none';
type Place = { lat: number; lon: number; acc?: number };

const PLACE_KEY = 'uninote.capture.place';
const isPhone = () => window.matchMedia?.('(max-width: 700px)').matches;
const coarse = () => window.matchMedia?.('(pointer: coarse)').matches;

function readPlacePref() {
  try { return localStorage.getItem(PLACE_KEY) === '1'; } catch { return false; }
}

function Card() {
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [cam, setCam] = useState<CamState>('off');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [flash, setFlash] = useState(0);
  const [inkOpen, setInkOpen] = useState(false);
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [padSize, setPadSize] = useState({ w: 520, h: 200 });
  const [rec, setRec] = useState<{ r: Recording; t0: number; mode: 'hold' | 'toggle' } | null>(null);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [audio, setAudio] = useState<(RecordingResult & { url: string }) | null>(null);
  const [placeOn, setPlaceOn] = useState(readPlacePref);
  const [place, setPlace] = useState<Place | null>(null);
  const [placeErr, setPlaceErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileCam = useRef<HTMLInputElement>(null);
  const fileAdd = useRef<HTMLInputElement>(null);
  const openedAt = useRef(Date.now());
  const recRef = useRef(rec);
  recRef.current = rec;
  const phone = isPhone();

  // Focus the text field immediately (on touch phones the camera comes first; tapping the field brings the keyboard).
  useLayoutEffect(() => {
    if (!(phone && coarse())) textRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- camera
  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(async (face: 'environment' | 'user' = facing) => {
    if (!navigator.mediaDevices?.getUserMedia) { setCam('none'); return; }
    setCam('starting');
    stopCamera();
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: face }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      streamRef.current = s;
      setCam('live');
      requestAnimationFrame(() => {
        const v = videoRef.current;
        if (v) { v.srcObject = s; v.play().catch(() => {}); }
      });
    } catch (e: any) {
      setCam(e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? 'none' : 'denied');
    }
  }, [facing, stopCamera]);

  useEffect(() => {
    // Camera live in the top half on phones and touch tablets.
    if (coarse() && 'mediaDevices' in navigator) startCamera();
    return () => stopCamera();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = videoRef.current;
    if (cam === 'live' && v && streamRef.current && v.srcObject !== streamRef.current) { v.srcObject = streamRef.current; v.play().catch(() => {}); }
  }, [cam]);

  const addBlobs = (blobs: Blob[]) => {
    const add = blobs.filter((b) => b.type.startsWith('image/')).map((b) => ({ id: uid(), blob: b, url: URL.createObjectURL(b) }));
    if (add.length) setPhotos((p) => [...p, ...add]);
  };

  const shoot = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    setFlash((f) => f + 1);
    navigator.vibrate?.(15);
    c.toBlob((b) => { if (b) addBlobs([new File([b], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' })]); }, 'image/jpeg', 0.88);
  };

  // ---------- place
  useEffect(() => {
    try { localStorage.setItem(PLACE_KEY, placeOn ? '1' : '0'); } catch { /* ignore */ }
    if (!placeOn) { setPlace(null); setPlaceErr(''); return; }
    if (!navigator.geolocation) { setPlaceErr('No location on this device'); return; }
    let alive = true;
    navigator.geolocation.getCurrentPosition(
      (p) => { if (alive) setPlace({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }); },
      (e) => { if (alive) setPlaceErr(e.code === 1 ? 'Location not allowed' : 'Location unavailable'); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
    return () => { alive = false; };
  }, [placeOn]);

  // ---------- voice memo
  const recStart = async (mode: 'hold' | 'toggle') => {
    if (recRef.current) return;
    try {
      const r = await startRecording();
      setRec({ r, t0: Date.now(), mode });
      navigator.vibrate?.(20);
    } catch {
      toast('Microphone not available or not allowed', { tone: 'warn' });
    }
  };
  const recStop = async () => {
    const cur = recRef.current;
    if (!cur) return null;
    setRec(null);
    const res = await cur.r.stop();
    if (res.duration < 0.4) { toast('Hold the mic button to record — or tap it to start and tap again to stop'); return null; }
    if (audio) URL.revokeObjectURL(audio.url);
    const a = { ...res, url: URL.createObjectURL(res.blob) };
    setAudio(a);
    return a;
  };
  useEffect(() => {
    if (!rec) { setLevel(0); setElapsed(0); return; }
    let raf = 0;
    const tick = () => { setLevel(rec.r.level()); setElapsed((Date.now() - rec.t0) / 1000); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rec]);
  const micDown = useRef(0);
  const onMicDown = (e: React.PointerEvent) => {
    e.preventDefault();
    if (recRef.current?.mode === 'toggle') { recStop(); return; }
    micDown.current = Date.now();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    recStart('hold');
  };
  const onMicUp = () => {
    const held = Date.now() - micDown.current;
    micDown.current = 0;
    const cur = recRef.current;
    if (!cur) {
      // Started asynchronously: if it was a tap, switch into toggle mode once it begins.
      if (held < 350) setTimeout(() => { if (recRef.current) setRec({ ...recRef.current, mode: 'toggle' }); }, 0);
      return;
    }
    if (cur.mode === 'hold' && held >= 350) recStop();
    else if (cur.mode === 'hold') setRec({ ...cur, mode: 'toggle' });
  };
  const onMicKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (recRef.current) recStop(); else recStart('toggle');
  };

  // ---------- close / done
  const isEmpty = !text.trim() && !photos.length && !strokes.length && !audio && !rec;

  const finish = () => {
    setClosing(true);
    stopCamera();
    setTimeout(() => setUI({ captureOpen: false }), 160);
  };

  const cancel = async () => {
    if (!isEmpty) {
      const ok = await confirmDialog({ title: 'Discard this capture?', message: 'The photos, text, ink and voice memo in this card will be lost.', confirm: 'Discard', danger: true });
      if (!ok) return;
    }
    if (recRef.current) await recRef.current.r.stop().catch(() => null);
    finish();
  };

  const done = async () => {
    if (saving) return;
    let a = audio;
    if (recRef.current) a = await recStop();
    const empty = !text.trim() && !photos.length && !strokes.length && !a;
    if (empty) { finish(); return; }
    setSaving(true);
    try {
      const blocks: Block[] = [];
      if (photos.length) {
        const ids: string[] = [];
        for (const p of photos) { const small = await downscaleImage(p.blob); ids.push(await putFile(small, (small as File).name || (p.blob as File).name || 'photo.jpg')); }
        blocks.push(makeBlock('image', { fileId: ids[0], fileIds: ids, caption: '', annotations: [] }));
      }
      for (const para of textToParas(text)) blocks.push(makeBlock('text', para));
      if (strokes.length) {
        const scale = 720 / padSize.w;
        blocks.push(makeBlock('sketch', {
          strokes: strokes.map((s) => ({ ...s, width: s.width * scale, points: s.points.map((p) => ({ ...p, x: +(p.x * scale).toFixed(1), y: +(p.y * scale).toFixed(1) })) })),
          paper: 'blank', height: Math.round(padSize.h * scale), width: 720, caption: ''
        }));
      }
      if (a) {
        const fid = await putFile(a.blob, `voice-memo-${Date.now()}.${a.blob.type.includes('mp4') ? 'm4a' : 'webm'}`);
        blocks.push(makeBlock('audio', { fileId: fid, duration: a.duration, peaks: a.peaks, markers: [], caption: '', recordedAt: openedAt.current }));
      }
      saveCapture(blocks, '', place ? { lat: place.lat, lon: place.lon } : undefined);
      toast(`Saved on this device, ${hhmm()}`, { tone: 'ok' });
      finish();
    } catch (e) {
      console.error(e);
      toast('Could not save the capture — check storage', { tone: 'err' });
      setSaving(false);
    }
  };

  useEffect(() => () => { photos.forEach((p) => URL.revokeObjectURL(p.url)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard: Ctrl+Enter done, Esc cancel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.modal') || useStore.getState().ui.searchOpen || useStore.getState().ui.locked) return; // a layer on top handles its own keys
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); done(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Paste or drop images straight into the card.
  const onPaste = (e: React.ClipboardEvent) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); addBlobs(files); }
  };
  const onDrop = (e: React.DragEvent) => {
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); addBlobs(files); }
  };

  const camArea = cam === 'live' || cam === 'starting';
  const now = new Date(openedAt.current);

  return createPortal(
    <div className={'cap-scrim' + (closing ? ' closing' : '')} onPointerDown={(e) => { if (e.target === e.currentTarget) cancel(); }}>
      <div className={'cap' + (camArea ? ' has-cam' : '') + (inkOpen || rec || audio ? ' compact' : '') + (closing ? ' closing' : '')} role="dialog" aria-modal="true" aria-label="Capture" onPaste={onPaste} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <div className="cap-head">
          <span className="cap-badge"><Zap size={14} /></span>
          <div className="cap-head-t">
            <b>Capture</b>
            <span className="xs muted tnum">{hhmm(now)} · into Scratch{place ? ' · 📍' : ''}</span>
          </div>
          <span className="spacer" />
          <button className="btn icon sm" onClick={cancel} aria-label="Close capture"><X size={17} /></button>
        </div>

        {camArea && (
          <div className="cap-cam">
            <video ref={videoRef} playsInline muted autoPlay className="cap-video" />
            {cam === 'starting' && <div className="cap-cam-msg"><Loader2 size={20} className="spin" /> Starting camera…</div>}
            <div key={flash} className={flash ? 'cap-flash' : ''} />
            <div className="cap-cam-bar">
              <button className="cap-cam-btn" onClick={() => { stopCamera(); setCam('off'); }} aria-label="Turn camera off"><CameraOff size={18} /></button>
              <button className="cap-shutter" onClick={shoot} aria-label="Take photo" disabled={cam !== 'live'}>
                <span />
                {photos.length > 0 && <b className="cap-shutter-n tnum">{photos.length}</b>}
              </button>
              <button className="cap-cam-btn" onClick={() => { const f = facing === 'environment' ? 'user' : 'environment'; setFacing(f); startCamera(f); }} aria-label="Switch camera"><SwitchCamera size={18} /></button>
            </div>
          </div>
        )}

        <div className="cap-scroll">
          {photos.length > 0 && <Strip photos={photos} setPhotos={setPhotos} />}
          <textarea
            ref={textRef}
            className="cap-text"
            placeholder={photos.length ? 'Add a note to the photos…' : 'Type anything — it goes to Scratch. **bold**, $math$, #tags work.'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={phone ? 3 : 5}
            aria-label="Capture text"
          />
          {inkOpen && <InkPad strokes={strokes} setStrokes={setStrokes} onSize={setPadSize} />}
          {(rec || audio) && (
            <div className={'cap-audio' + (rec ? ' live' : '')}>
              {rec ? (
                <>
                  <span className="cap-rec-dot" />
                  <span className="tnum small"><b>{fmtDur(elapsed)}</b></span>
                  <Meter level={level} />
                  <span className="xs muted">{rec.mode === 'hold' ? 'Release to stop' : 'Tap the mic to stop'}</span>
                </>
              ) : audio && (
                <>
                  <Mic size={15} className="accent-ico" />
                  <span className="small tnum">Voice memo · {fmtDur(audio.duration)}</span>
                  <Waveform peaks={audio.peaks} />
                  <PlayButton url={audio.url} />
                  <button className="btn icon sm" onClick={() => { URL.revokeObjectURL(audio.url); setAudio(null); }} aria-label="Remove voice memo"><Trash2 size={14} /></button>
                </>
              )}
            </div>
          )}
          {(placeOn && (place || placeErr)) && (
            <div className="cap-place xs">
              <MapPin size={12} /> {place ? <span className="tnum">{place.lat.toFixed(5)}, {place.lon.toFixed(5)}{place.acc ? ` ±${Math.round(place.acc)} m` : ''}</span> : <span className="muted">{placeErr}</span>}
            </div>
          )}
        </div>

        <div className="cap-tools">
          {!camArea && (
            <button className="cap-tool" onClick={() => (cam === 'denied' || cam === 'none' || !navigator.mediaDevices?.getUserMedia ? fileCam.current?.click() : startCamera())} title="Camera">
              <Camera size={19} /><span>{cam === 'denied' ? 'Camera (file)' : 'Camera'}</span>
            </button>
          )}
          <button className="cap-tool" onClick={() => fileAdd.current?.click()} title="Add photos from the device">
            <ImagePlus size={19} /><span>Photos</span>
          </button>
          <button className="cap-tool" aria-pressed={inkOpen} onClick={() => setInkOpen(!inkOpen)} title="Ink pad">
            <PenLine size={19} /><span>Ink</span>
          </button>
          <button
            className={'cap-tool cap-mic' + (rec ? ' rec' : '')}
            onPointerDown={onMicDown}
            onPointerUp={onMicUp}
            onPointerCancel={onMicUp}
            onKeyDown={onMicKey}
            onContextMenu={(e) => e.preventDefault()}
            aria-pressed={!!rec}
            title="Hold to record a voice memo · tap to start / stop"
            aria-label={rec ? 'Stop recording' : 'Record voice memo (hold, or tap to toggle)'}
          >
            {rec ? <Square size={17} /> : <Mic size={19} />}<span>{rec ? 'Stop' : 'Hold mic'}</span>
          </button>
          <button className="cap-tool" aria-pressed={placeOn} onClick={() => setPlaceOn(!placeOn)} title="Stamp the place (remembered)">
            <MapPin size={19} /><span>Place</span>
          </button>
          <span className="spacer" />
          <button className="btn primary cap-done" onClick={done} disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" /> : <Check size={17} />} Done
            <kbd className="hide-phone">Ctrl ↵</kbd>
          </button>
        </div>
        {cam === 'denied' && <div className="cap-note xs muted"><CameraOff size={12} /> Camera permission was declined — the Camera button opens the system camera instead.</div>}

        <input ref={fileCam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { addBlobs([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <input ref={fileAdd} type="file" accept="image/*" multiple hidden onChange={(e) => { addBlobs([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
    </div>,
    document.body
  );
}

/** Lines → text blocks. "- " bullets and "1. " numbered items keep their list style; blank lines separate paragraphs. */
function textToParas(text: string) {
  const out: { text: string; variant: 'p' | 'bullet' | 'numbered' }[] = [];
  let buf: string[] = [];
  const flush = () => { if (buf.length) out.push({ text: buf.join('\n'), variant: 'p' }); buf = []; };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const l = raw.trimEnd();
    if (!l.trim()) { flush(); continue; }
    const b = /^\s*[-*•]\s+(.*)$/.exec(l);
    const n = /^\s*\d+[.)]\s+(.*)$/.exec(l);
    if (b) { flush(); out.push({ text: b[1], variant: 'bullet' }); }
    else if (n) { flush(); out.push({ text: n[1], variant: 'numbered' }); }
    else buf.push(l);
  }
  flush();
  return out;
}

function PlayButton({ url }: { url: string }) {
  const [playing, setPlaying] = useState(false);
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { ref.current?.pause(); }, []);
  const toggle = () => {
    if (!ref.current) { ref.current = new Audio(url); ref.current.onended = () => setPlaying(false); }
    if (playing) { ref.current.pause(); setPlaying(false); } else { ref.current.currentTime = 0; ref.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false)); }
  };
  return <button className="btn sm outline" onClick={toggle} aria-label={playing ? 'Stop playback' : 'Play voice memo'}>{playing ? <Square size={12} /> : <Play size={12} />} {playing ? 'Stop' : 'Play'}</button>;
}

const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function Meter({ level }: { level: number }) {
  const bars = 14;
  return (
    <span className="cap-meter" aria-hidden>
      {Array.from({ length: bars }, (_, i) => <i key={i} className={i / bars < level ? 'on' : ''} />)}
    </span>
  );
}

function Waveform({ peaks }: { peaks: number[] }) {
  const n = 48;
  const step = Math.max(1, peaks.length / n);
  const vals = Array.from({ length: Math.min(n, peaks.length) }, (_, i) => peaks[Math.floor(i * step)] ?? 0);
  return (
    <svg className="cap-wave" viewBox={`0 0 ${n * 3} 20`} preserveAspectRatio="none" aria-hidden>
      {vals.map((v, i) => { const h = Math.max(1.5, v * 18); return <rect key={i} x={i * 3} y={10 - h / 2} width={2} height={h} rx={1} />; })}
    </svg>
  );
}

// ------------------------------------------------------------------ burst strip (drag to reorder)

function Strip({ photos, setPhotos }: { photos: Photo[]; setPhotos: (fn: (p: Photo[]) => Photo[]) => void }) {
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; dx: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const onDown = (e: React.PointerEvent, id: string) => {
    if ((e.target as HTMLElement).closest('.cap-thumb-x')) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id, x: e.clientX, y: e.clientY, dx: 0 });
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    setDrag({ ...drag, dx: e.clientX - drag.x });
    const els = [...(ref.current?.querySelectorAll<HTMLElement>('[data-pid]') ?? [])];
    const target = els.find((el) => { const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && el.dataset.pid !== drag.id; });
    if (target) {
      const to = target.dataset.pid!;
      setPhotos((ps) => {
        const from = ps.findIndex((p) => p.id === drag.id);
        const ti = ps.findIndex((p) => p.id === to);
        if (from < 0 || ti < 0) return ps;
        const out = ps.slice();
        const [m] = out.splice(from, 1);
        out.splice(ti, 0, m);
        return out;
      });
      setDrag((d) => (d ? { ...d, x: e.clientX, dx: 0 } : d));
    }
  };
  return (
    <div className="cap-strip" ref={ref} onPointerMove={onMove} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
      {photos.map((p, i) => (
        <div
          key={p.id}
          data-pid={p.id}
          className={'cap-thumb' + (drag?.id === p.id ? ' dragging' : '')}
          style={drag?.id === p.id ? { transform: `translateX(${drag.dx}px) scale(1.06)` } : undefined}
          onPointerDown={(e) => onDown(e, p.id)}
          title="Drag to reorder"
        >
          <img src={p.url} alt={`Photo ${i + 1}`} draggable={false} />
          <span className="cap-thumb-n tnum">{i + 1}</span>
          <GripVertical size={12} className="cap-thumb-grip" />
          <button className="cap-thumb-x" onClick={() => { URL.revokeObjectURL(p.url); setPhotos((ps) => ps.filter((x) => x.id !== p.id)); }} aria-label={`Remove photo ${i + 1}`}><X size={12} /></button>
        </div>
      ))}
      <span className="cap-strip-hint xs muted">{photos.length} {photos.length === 1 ? 'photo' : 'photos'} · drag to reorder</span>
    </div>
  );
}

// ------------------------------------------------------------------ ink pad

function InkPad({ strokes, setStrokes, onSize }: { strokes: InkStroke[]; setStrokes: (fn: (s: InkStroke[]) => InkStroke[]) => void; onSize: (s: { w: number; h: number }) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const cur = useRef<InkStroke | null>(null);
  const [, force] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); onSize({ w: Math.max(1, r.width), h: Math.max(1, r.height) }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onSize]);
  const pt = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: +(e.clientX - r.left).toFixed(1), y: +(e.clientY - r.top).toFixed(1), ...(e.pointerType === 'pen' ? { p: +e.pressure.toFixed(2) } : {}) };
  };
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    cur.current = { id: uid(), tool: 'pen', color: 'ink', width: 2.2, points: [pt(e)] };
    force((n) => n + 1);
  };
  const move = (e: React.PointerEvent) => {
    if (!cur.current) return;
    const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
    if (evs.length) for (const ce of evs) cur.current.points.push(pt(ce as any));
    else cur.current.points.push(pt(e));
    force((n) => n + 1);
  };
  const up = () => {
    const s = cur.current;
    cur.current = null;
    if (s && s.points.length) setStrokes((ss) => [...ss, s.points.length === 1 ? { ...s, points: [s.points[0], { ...s.points[0], x: s.points[0].x + 0.5 }] } : s]);
    force((n) => n + 1);
  };
  const all = cur.current ? [...strokes, cur.current] : strokes;
  return (
    <div className="cap-ink">
      <svg ref={ref} className="cap-ink-pad" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Ink pad — draw with pen, finger or mouse">
        {all.map((s) => <path key={s.id} d={pathD(s.points)} fill="none" stroke="var(--ink)" strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />)}
      </svg>
      {!all.length && <span className="cap-ink-hint">Draw here</span>}
      <div className="cap-ink-tools">
        <button className="btn icon sm" disabled={!strokes.length} onClick={() => setStrokes((s) => s.slice(0, -1))} aria-label="Undo stroke"><Undo2 size={14} /></button>
        <button className="btn icon sm" disabled={!strokes.length} onClick={() => setStrokes(() => [])} aria-label="Clear ink"><Trash2 size={14} /></button>
      </div>
    </div>
  );
}

function pathD(pts: { x: number; y: number }[]) {
  if (!pts.length) return '';
  if (pts.length < 3) return `M${pts[0].x} ${pts[0].y}` + pts.slice(1).map((p) => ` L${p.x} ${p.y}`).join('');
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q${pts[i].x} ${pts[i].y} ${mx} ${my}`;
  }
  const l = pts[pts.length - 1];
  return d + ` L${l.x} ${l.y}`;
}

