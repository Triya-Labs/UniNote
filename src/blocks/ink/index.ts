import { PenTool, Workflow, Image, Grid3x3, Radar, Box, CircuitBoard, Waypoints, Triangle, Activity } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import type { DiagramData, ImageData, SketchData } from '../../types';
import { inlineToText } from '../../editor/inline';
import { SketchBlock } from './SketchBlock';
import { DiagramBlock } from './DiagramBlock';
import { ImageBlock, imageFiles } from './ImageBlock';
import { symbolDef } from './stencils';

const capMd = (s: string) => (s || '').replace(/[[\]]/g, '');

export const inkDefs: BlockDef[] = [
  {
    type: 'sketch', label: 'Sketch', description: 'Freehand drawing with paper styles', icon: PenTool, group: 'Drawing & media',
    keywords: ['draw', 'ink', 'pen', 'freehand', 'dimension', 'grid', 'isometric', 'polar', 'log'], Component: SketchBlock, wide: true,
    presets: [
      { label: 'Sketch on isometric paper', icon: Box, keywords: ['iso', '3d'], data: { paper: 'isometric' } },
      { label: 'Sketch on polar paper', icon: Radar, keywords: ['polar', 'angle'], data: { paper: 'polar' } },
      { label: 'Sketch on log–log paper', icon: Activity, keywords: ['log', 'loglog'], data: { paper: 'log' } },
      { label: 'Blank sketch', icon: Grid3x3, keywords: ['blank'], data: { paper: 'blank' } }
    ],
    // Handwriting is never converted: search finds a sketch by its caption.
    toText: (d: SketchData) => inlineToText(d.caption ?? ''),
    toMarkdown: (d: SketchData, b) => `![${capMd(inlineToText(d.caption ?? '')) || 'Sketch'}](attachments/sketch-${b.id}.svg)`
  },
  {
    type: 'diagram', label: 'Diagram', description: 'Boxes, symbols and connectors', icon: Workflow, group: 'Drawing & media',
    keywords: ['flowchart', 'circuit', 'pid', 'p&id', 'block', 'free-body', 'truss', 'schematic'], Component: DiagramBlock, wide: true,
    presets: [
      { label: 'Circuit diagram', icon: CircuitBoard, keywords: ['circuit', 'schematic', 'electrical'], data: { stencil: 'circuit' } },
      { label: 'P&ID diagram', icon: Waypoints, keywords: ['pid', 'piping', 'instrument', 'process'], data: { stencil: 'pid' } },
      { label: 'Free-body diagram', icon: Activity, keywords: ['fbd', 'force', 'moment', 'support'], data: { stencil: 'freebody' } },
      { label: 'Block diagram', icon: Box, keywords: ['control', 'transfer'], data: { stencil: 'block' } },
      { label: 'Truss diagram', icon: Triangle, keywords: ['truss', 'member', 'joint'], data: { stencil: 'truss' } }
    ],
    toText: (d: DiagramData) => [inlineToText(d.caption ?? ''), ...(d.nodes ?? []).map((n) => n.label), ...(d.edges ?? []).map((e) => e.label ?? '')].filter(Boolean).join(' '),
    toMarkdown: (d: DiagramData, b) => {
      const head = `![${capMd(inlineToText(d.caption ?? '')) || 'Diagram'}](attachments/diagram-${b.id}.svg)`;
      const byId = new Map((d.nodes ?? []).map((n) => [n.id, n]));
      const name = (id: string) => { const n = byId.get(id); return n ? (n.label || symbolDef(n.kind).label).replace(/\n/g, ' ') : '?'; };
      const lines = (d.edges ?? []).map((e) => `- ${name(e.from)} → ${name(e.to)}${e.label ? ` (${e.label})` : ''}`);
      return lines.length ? `${head}\n\n${lines.join('\n')}` : head;
    }
  },
  {
    type: 'image', label: 'Image', description: 'Photo with annotation and measuring', icon: Image, group: 'Drawing & media',
    keywords: ['photo', 'picture', 'screenshot', 'camera', 'measure', 'annotate'], Component: ImageBlock,
    toText: (d: ImageData) => {
      const ann = [...(d.annotations ?? []), ...Object.values(d.marks ?? {}).flat()].map((s) => (s.text ?? '').replace(/\{\{|\}\}/g, '')).filter(Boolean);
      return [inlineToText(d.caption ?? ''), ...Object.values(d.captions ?? {}), ...ann].filter(Boolean).join(' ');
    },
    toMarkdown: (d: ImageData) => {
      const cap = capMd(inlineToText(d.caption ?? ''));
      const files = imageFiles(d);
      if (!files.length) return cap ? `*${cap}*` : '';
      return files.map((f, i) => `![${capMd(d.captions?.[f] ?? '') || cap || 'Photo'}](attachments/${f})`).join('\n') + (files.length > 1 && cap ? `\n\n*${cap}*` : '');
    }
  }
];

export { SketchBlock, DiagramBlock, ImageBlock };
export { inkBlockSvg } from './svg';
