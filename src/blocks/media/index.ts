import { Paperclip, Mic } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import type { AudioData, FileData } from '../../types';
import { FileBlock, fileToText } from './FileBlock';
import { AudioBlock, audioToText } from './AudioBlock';
import { fmtTime } from './recorder';
import { fmtBytes } from '../../util/misc';

export { startRecording, canRecord, micErrorMessage, resamplePeaks, fmtTime, type Recording, type RecordingResult } from './recorder';

const slugName = (n: string) => n.replace(/[^\w.\-]+/g, '_');

export const mediaDefs: BlockDef[] = [
  {
    type: 'file', label: 'File / PDF', description: 'Attachment; PDFs open in the reader', icon: Paperclip, group: 'Drawing & media',
    keywords: ['pdf', 'attachment', 'upload', 'document', 'paper'], Component: FileBlock,
    toText: (d: FileData) => fileToText(d),
    toMarkdown: (d: FileData) => (d.fileId ? `[📎 ${d.name || 'file'}](attachments/${slugName(d.name || d.fileId)})${d.size != null ? ` (${fmtBytes(d.size)})` : ''}` : '')
  },
  {
    type: 'audio', label: 'Audio memo', description: 'Voice recording with markers', icon: Mic, group: 'Drawing & media',
    keywords: ['voice', 'record', 'memo', 'audio', 'dictate'], Component: AudioBlock,
    toText: (d: AudioData) => audioToText(d),
    toMarkdown: (d: AudioData) => {
      const head = `🎙️ Voice memo${d.duration ? ` (${fmtTime(d.duration)})` : ''}${d.caption ? ` — ${d.caption}` : ''}`;
      const marks = d.markers.map((m) => `- ${fmtTime(m.t)} ${m.label}`).join('\n');
      return marks ? `${head}\n\n${marks}` : head;
    }
  }
];
