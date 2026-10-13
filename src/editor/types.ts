import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Block, BlockType, ID, Page } from '../types';

/** Where to place the caret when a block takes focus. */
export type FocusWhere = 'start' | 'end' | number;

export interface BlockCtx {
  index: number;
  /** Equation numbers on this page: blockId -> n */
  equationNumbers: Map<ID, number>;
  /** For numbered list items: the item's number */
  listNumber?: number;
  /** True when rendered statically: print view, history preview, compare, search preview (no interactive chrome). */
  embedded?: boolean;
  /** True when rendered inside a mirror block: fully editable (spec: "edit in either place"), but nested mirrors are not shown. */
  mirror?: boolean;
  /** Print / static rendering — no interactive chrome */
  print?: boolean;
}

export interface BlockProps<T = any> {
  block: Block<T>;
  page: Page;
  /** False when page is locked/sealed (for this block) or rendering a history snapshot. */
  editable: boolean;
  /** Merge a patch into block.data (persists, records history). */
  update: (patch: Partial<T> | ((d: T) => Partial<T>)) => void;
  /** When non-null the block should take keyboard focus at that position, then call clearFocus(). */
  focus: FocusWhere | null;
  clearFocus: () => void;
  ctx: BlockCtx;
}

export type BlockGroup = 'Writing' | 'Numbers & math' | 'Drawing & media' | 'Structure';

export interface BlockPreset {
  label: string;
  description?: string;
  icon?: LucideIcon;
  keywords?: string[];
  data: any;
}

export interface BlockDef<T = any> {
  type: BlockType;
  label: string;
  description: string;
  icon: LucideIcon;
  group: BlockGroup;
  keywords: string[];
  Component: ComponentType<BlockProps<T>>;
  /** Extra slash-menu entries that create this type with preset data (e.g. Heading 1, Warning callout). */
  presets?: BlockPreset[];
  /** Plain text for search & excerpts. */
  toText?: (data: T, block: Block<T>) => string;
  /** Markdown export. */
  toMarkdown?: (data: T, block: Block<T>, page: Page) => string;
  /** True if block can break out to full width by default. */
  wide?: boolean;
}
