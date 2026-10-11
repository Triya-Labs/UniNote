import type { BlockType } from '../types';
import type { BlockDef } from './types';
import { coreDefs } from '../blocks/core';
import { mathDefs } from '../blocks/math';
import { dataDefs } from '../blocks/data';
import { inkDefs } from '../blocks/ink';
import { mediaDefs } from '../blocks/media';
import { setRegistryLookup } from '../blocks/core/misc';

const ORDER: BlockType[] = [
  'text', 'checklist', 'callout', 'code', 'quote',
  'equation', 'calc', 'table', 'datalog', 'plot', 'property', 'chemistry',
  'sketch', 'diagram', 'image', 'file', 'audio',
  'mirror', 'section', 'stamp'
];

const all = [...coreDefs, ...mathDefs, ...dataDefs, ...inkDefs, ...mediaDefs];
export const BLOCKS: Record<BlockType, BlockDef> = Object.fromEntries(all.map((d) => [d.type, d])) as any;
export const BLOCK_LIST: BlockDef[] = ORDER.map((t) => BLOCKS[t]).filter(Boolean);

export const blockDef = (t: BlockType) => BLOCKS[t];

setRegistryLookup((t) => BLOCKS[t as BlockType]?.Component);
