// One recording at a time, owned by the app rather than by the block on screen: it keeps running while other pages are
// open, and notes when each block of its page is first written so that the block can play that moment back.
import { create } from 'zustand';
import type { AudioData, Block, ID } from '../../types';
import { useStore, canEditBlock, updateBlock, putFile, saveCapture, openPage, setUI, toast } from '../../store';
import { makeBlock } from '../defaults';
import { startRecording, type Recording } from './recorder';

export interface ActiveRecording { rec: Recording; pageId: ID; blockId: ID; marks: number[] }

export const useRecording = create<{ active: ActiveRecording | null }>(() => ({ active: null }));

/** People write a little after they hear something, so playback starts this many seconds earlier. */
export const LEAD_IN = 3;

/** Follow a page and note when each block is first written. `clock` gives seconds since the start. */
export function trackEdits(pageId: ID, except: ID, clock: () => number): { links: () => { blockId: ID; t: number }[]; stop: () => void } {
  const seen = new Map<ID, number>();
  const versions = (blocks: Block[] = []) => new Map(blocks.map((b) => [b.id, b.updatedAt]));
  let blocks = useStore.getState().pages[pageId]?.blocks;
  let was = versions(blocks);
  const stop = useStore.subscribe((s) => {
    const now = s.pages[pageId]?.blocks;
    if (!now || now === blocks) return;
    blocks = now;
    for (const b of now) {
      if (b.id !== except && !seen.has(b.id) && was.get(b.id) !== b.updatedAt) seen.set(b.id, Math.round(clock() * 10) / 10);
    }
    was = versions(now);
  });
  return {
    stop,
    links: () => {
      const here = new Set(useStore.getState().pages[pageId]?.blocks.map((b) => b.id));
      return [...seen].filter(([id]) => here.has(id)).map(([blockId, t]) => ({ blockId, t })).sort((a, b) => a.t - b.t);
    }
  };
}

let tracker: ReturnType<typeof trackEdits> | null = null;

const warnBeforeLeaving = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };

/** Ask for the microphone and start recording into an audio block. Rejects when the microphone is refused. */
export async function beginRecording(pageId: ID, blockId: ID) {
  if (useRecording.getState().active) return;
  const rec = await startRecording();
  if (useRecording.getState().active) { rec.cancel(); return; }
  tracker = trackEdits(pageId, blockId, rec.elapsed);
  useRecording.setState({ active: { rec, pageId, blockId, marks: [] } });
  window.addEventListener('beforeunload', warnBeforeLeaving);
}

export function markRecording() {
  const a = useRecording.getState().active;
  if (a) useRecording.setState({ active: { ...a, marks: [...a.marks, a.rec.mark()] } });
}

/** Stop, store the audio and put it in its block. If the block has gone or been locked meanwhile, it goes to Scratch. */
export async function finishRecording() {
  const a = useRecording.getState().active;
  if (!a || !tracker) return;
  const links = tracker.links();
  tracker.stop();
  tracker = null;
  try {
    const res = await a.rec.stop();
    const ext = res.blob.type.includes('mp4') ? 'm4a' : res.blob.type.includes('ogg') ? 'ogg' : 'webm';
    const fileId = await putFile(res.blob, `voice-memo-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`);
    const data: Partial<AudioData> = {
      fileId, duration: res.duration, peaks: res.peaks, recordedAt: Date.now(),
      markers: a.marks.map((t, i) => ({ t, label: `Mark ${i + 1}` })), ...(links.length ? { links } : {})
    };
    const page = useStore.getState().pages[a.pageId];
    const block = page?.blocks.find((b) => b.id === a.blockId);
    if (page && !page.trashed && block && canEditBlock(page, block)) updateBlock<AudioData>(a.pageId, a.blockId, data);
    else {
      const id = saveCapture([makeBlock('audio', { ...data, links: undefined })], 'Recording');
      toast('The page can no longer hold the recording, so it was saved to Scratch', { tone: 'warn', action: { label: 'Open', run: () => openPage(id) } });
    }
  } catch (e: any) {
    console.error('[UniNote] recording failed', e);
    toast('Recording failed: ' + (e?.message ?? e), { tone: 'err' });
  } finally {
    window.removeEventListener('beforeunload', warnBeforeLeaving);
    useRecording.setState({ active: null });
  }
}

// ------------------------------------------------------------------ playing a block's moment

const players = new Map<ID, (t: number) => void>();

/** A player on screen offers to play from a given second. */
export function onPlayAt(blockId: ID, play: (t: number) => void): () => void {
  players.set(blockId, play);
  return () => { if (players.get(blockId) === play) players.delete(blockId); };
}

/** Where each block of a page can be heard. */
export function audioLinks(blocks: Block[]): Map<ID, { audioId: ID; t: number }> {
  const out = new Map<ID, { audioId: ID; t: number }>();
  for (const b of blocks) {
    if (b.type !== 'audio' || !b.data.fileId) continue;
    for (const l of (b.data as AudioData).links ?? []) if (!out.has(l.blockId)) out.set(l.blockId, { audioId: b.id, t: l.t });
  }
  return out;
}

export function playMoment(audioId: ID, t: number) {
  const play = players.get(audioId);
  if (play) play(Math.max(0, t - LEAD_IN));
  else { setUI({ flashBlockId: audioId }); toast('Open the section that holds the recording first', { tone: 'warn' }); }
}
