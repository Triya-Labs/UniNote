// Voice memo recording for the capture card.
// Prefers the media module's recorder (src/blocks/media/recorder.ts) when it exists; otherwise a minimal
// MediaRecorder + AnalyserNode fallback with the same shape.

export interface RecordingResult {
  blob: Blob;
  duration: number; // seconds
  peaks: number[]; // 0..1, about 10 per second
}

export interface Recording {
  stop(): Promise<RecordingResult>;
  mark(): number;
  level(): number;
}

const external = import.meta.glob('../../blocks/media/recorder.ts');

export async function startRecording(): Promise<Recording> {
  const load = external['../../blocks/media/recorder.ts'];
  if (load) {
    try {
      const m: any = await load();
      if (typeof m.startRecording === 'function') return await m.startRecording();
    } catch (e) {
      console.warn('media recorder unavailable, using capture fallback', e);
    }
  }
  return startFallback();
}

async function startFallback(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  // AAC in MP4 first (plays everywhere, Safari included), then Opus/WebM, then whatever the browser gives.
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) ?? '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const AC: typeof AudioContext = (window as any).AudioContext ?? (window as any).webkitAudioContext;
  const ac = new AC();
  const srcNode = ac.createMediaStreamSource(stream);
  const an = ac.createAnalyser();
  an.fftSize = 1024;
  srcNode.connect(an);
  const buf = new Float32Array(an.fftSize);
  const t0 = performance.now();
  const peaks: number[] = [];
  let cur = 0;
  const level = () => {
    an.getFloatTimeDomainData(buf);
    let m = 0;
    for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
    return Math.min(1, m * 1.4);
  };
  const timer = setInterval(() => { cur = level(); peaks.push(Number(cur.toFixed(3))); }, 100);
  rec.start(250);
  return {
    level: () => cur,
    mark: () => (performance.now() - t0) / 1000,
    stop: () => new Promise<RecordingResult>((resolve) => {
      clearInterval(timer);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        ac.close().catch(() => {});
        resolve({ blob: new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), duration: (performance.now() - t0) / 1000, peaks });
      };
      if (rec.state !== 'inactive') rec.stop(); else rec.onstop?.(new Event('stop'));
    })
  };
}
