import { PenTool, Workflow, Image } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import { Placeholder } from '../Placeholder';

export const inkDefs: BlockDef[] = [
  { type: 'sketch', label: 'Sketch', description: 'Freehand drawing with paper styles', icon: PenTool, group: 'Drawing & media', keywords: ['draw', 'ink', 'pen'], Component: Placeholder, wide: true },
  { type: 'diagram', label: 'Diagram', description: 'Boxes, symbols and connectors', icon: Workflow, group: 'Drawing & media', keywords: ['flowchart', 'circuit', 'pid'], Component: Placeholder, wide: true },
  { type: 'image', label: 'Image', description: 'Photo with annotation and measuring', icon: Image, group: 'Drawing & media', keywords: ['photo', 'picture', 'screenshot'], Component: Placeholder }
];
