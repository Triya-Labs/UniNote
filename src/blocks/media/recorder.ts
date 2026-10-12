// Reusable voice recorder (MediaRecorder + level meter). No transcription — audio stays a file.
//
//   const rec = await startRecording();          // asks for the microphone
//   rec.level();                                 // 0..1 live level, poll it for a meter
//   const t = rec.mark();                        // seconds since start, for a marker
//   const { blob, duration, peaks } = await rec.stop();
//
// peaks: about 10 level samples per second (0..1), enough for a waveform.

export interface RecordingResult {
  blob: Blob;
  duration: number; // seconds
  peaks: number[];
}

export interface Recording {
  stop(): Promise<RecordingResult>;
  /** Drop a marker; returns the elapsed time in seconds. */
  mark(): number;
  /** Current input level 0..1. */
  level(): number;
  /** Seconds since recording started. */
  elapsed(): number;
  /** Level samples so far (live waveform). */
  peaks(): number[];
  /** Abort without producing a file. */
  cancel(): void;
  mimeType: string;
}

export const PEAK_RATE = 10; // samples per second

export function canRecord(): boolean {
  return typeof window !== 'undefined' && 'MediaRecorder' in window && !!navigator.mediaDevices?.getUserMedia;
}

function pickMime(): string {
  // AAC in MP4 first: it plays everywhere, Safari included. Opus/WebM for the rest; the browser picks otherwise.
  const prefs = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  for (const m of prefs) { try { if ((window as any).MediaRecorder?.isTypeSupported?.(m)) return m; } catch { /* ignore */ } }
  return '';
}

/** Friendly message for getUserMedia / MediaRecorder failures. */
export function micErrorMessage(e: any): string {
  const n = e?.name ?? '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Microphone access was blocked. Allow it in the browser’s site settings to record.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No microphone was found on this device.';
  if (n === 'NotReadableError') return 'The microphone is busy in another app.';
  if (!canRecord()) return 'This browser cannot record audio.';
  return 'Could not start recording: ' + (e?.message ?? String(e));
}

/** Start recording from the microphone. Rejects if permission is refused or recording is unsupported. */
export async function startRecording(): Promise<Recording> {
  if (!canRecord()) throw Object.assign(new Error('Recording is not supported in this browser.'), { name: 'NotSupportedError' });
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const mimeType = pickMime();
  const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };

  // Level metering
  let ctx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let buf: Float32Array<ArrayBuffer> | null = null;
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    ctx = new AC();
    const srcNode = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    srcNode.connect(analyser);
    buf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
  } catch { /* metering is optional */ }

  let current = 0;
  let windowPeak = 0;
  const peaks: number[] = [];
  const read = () => {
    if (!analyser || !buf) return 0;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    // Perceptual-ish mapping: -55 dB → 0, 0 dB → 1
    const db = 20 * Math.log10(rms + 1e-8);
    return Math.max(0, Math.min(1, (db + 55) / 55));
  };
  const meter = setInterval(() => {
    current = read();
    windowPeak = Math.max(windowPeak, current);
  }, 25);
  const sampler = setInterval(() => { peaks.push(Math.round(windowPeak * 100) / 100); windowPeak = 0; }, 1000 / PEAK_RATE);

  const t0 = performance.now();
  rec.start(250);
  let finished = false;

  const cleanup = () => {
    clearInterval(meter);
    clearInterval(sampler);
    stream.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
  };

  return {
    mimeType: rec.mimeType || mimeType || 'audio/webm',
    elapsed: () => (performance.now() - t0) / 1000,
    mark: () => Math.round(((performance.now() - t0) / 1000) * 10) / 10,
    level: () => current,
    peaks: () => peaks,
    cancel: () => {
      if (finished) return;
      finished = true;
      try { rec.stop(); } catch { /* ignore */ }
      cleanup();
    },
    stop: () =>
      new Promise<RecordingResult>((resolve, reject) => {
        if (finished) { reject(new Error('Recording already finished')); return; }
        finished = true;
        const duration = (performance.now() - t0) / 1000;
        rec.onstop = () => {
          cleanup();
          const type = (rec.mimeType || mimeType || 'audio/webm').split(';')[0];
          resolve({ blob: new Blob(chunks, { type }), duration: Math.round(duration * 10) / 10, peaks: peaks.slice() });
        };
        rec.onerror = (e: any) => { cleanup(); reject(e?.error ?? e); };
        try { rec.stop(); } catch (e) { cleanup(); reject(e); }
      })
  };
}

/** Resample peaks to n bars (max within each bucket). */
export function resamplePeaks(peaks: number[], n: number): number[] {
  if (!peaks.length || n <= 0) return Array.from({ length: Math.max(0, n) }, () => 0.04);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i / n) * peaks.length);
    const b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length));
    let m = 0;
    for (let k = a; k < b && k < peaks.length; k++) m = Math.max(m, peaks[k]);
    out.push(m);
  }
  return out;
}

export function fmtTime(s: number): string {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}
