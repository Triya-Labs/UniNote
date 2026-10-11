import { Paperclip, Mic } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import { Placeholder } from '../Placeholder';

export const mediaDefs: BlockDef[] = [
  { type: 'file', label: 'File / PDF', description: 'Attachment; PDFs open in the reader', icon: Paperclip, group: 'Drawing & media', keywords: ['pdf', 'attachment', 'upload'], Component: Placeholder },
  { type: 'audio', label: 'Audio memo', description: 'Voice recording with markers', icon: Mic, group: 'Drawing & media', keywords: ['voice', 'record', 'memo'], Component: Placeholder }
];
