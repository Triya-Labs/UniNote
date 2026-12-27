// A page kind as a small file that a colleague or classmate can import. It holds structure and text only: no
// attachments, no sources, no names or places.
import type { Block, BlockType, CustomKind } from '../../types';
import { addCustomKind, navigate, toast, useStore } from '../../store';
import { cloneBlocks, defaultData } from '../../blocks/defaults';
import { mapBlockText } from '../../editor/textFields';
import { download } from '../../util/misc';
import { safeName } from '../export/files';
import { uid } from '../../util/id';

export const TEMPLATE_FORMAT = 'uninote-template';
export interface TemplateFile { format: typeof TEMPLATE_FORMAT; version: 1; name: string; header: string[]; blocks: { type: BlockType; id: string; data: any }[] }

const without = (d: any, ...keys: string[]) => Object.fromEntries(Object.entries(d).filter(([k]) => !keys.includes(k)));

/** A block's data without anything that belongs to this vault or to a person. */
function strip(b: Block): any {
  const d = structuredClone(mapBlockText(b, (t) => t.replace(/@\[([^\]]*)\]\([^)]*\)/g, '$1')).data);
  switch (b.type) {
    case 'image': return { caption: d.caption ?? '', annotations: [] };
    case 'file': return { name: '' };
    case 'audio': return { markers: [], caption: d.caption ?? '' };
    case 'mirror': return {};
    case 'quote': return without(d, 'sourceId');
    case 'sketch': return without(d, 'bg');
    case 'equation': return without(d, 'origin');
    case 'calc': return without(d, 'lineSources', 'refs', 'frozen', 'ripple');
    case 'table': case 'datalog': return without(d, 'cellSources', 'startedAt', ...(b.type === 'datalog' ? ['running'] : []));
    case 'checklist': return { ...without(d, 'signoff'), items: (d.items ?? []).map((i: any) => ({ ...without(i, 'doneBy', 'doneAt', 'owner', 'due'), done: false })) };
    case 'stamp': return { kind: d.kind, at: 0 };
    default: return d;
  }
}

export function templateOf(k: Pick<CustomKind, 'name' | 'header' | 'blocks'>): TemplateFile {
  return { format: TEMPLATE_FORMAT, version: 1, name: k.name, header: k.header, blocks: k.blocks.map((b) => ({ type: b.type, id: b.id, data: strip(b) })) };
}

export function exportTemplate(k: CustomKind) {
  download(`${safeName(k.name)}.uninote-template.json`, JSON.stringify(templateOf(k), null, 1), 'application/json');
  toast(`“${k.name}” saved as a file. Anyone with UniNote can import it.`);
}

/** Read a template file. Whatever does not fit a block's shape is replaced by that block's default. */
export function readTemplate(data: any): Omit<CustomKind, 'id' | 'vaultId'> {
  if (data?.format !== TEMPLATE_FORMAT || !Array.isArray(data.blocks)) throw new Error('That is not a UniNote template');
  if (data.version !== 1) throw new Error('This template was made with a newer version of UniNote');
  const now = Date.now();
  const blocks: Block[] = data.blocks.slice(0, 2000).flatMap((b: any) => {
    const base = b && typeof b.type === 'string' ? defaultData(b.type) : undefined;
    if (!base) return [];
    const given = b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? b.data : {};
    const d = { ...base, ...given };
    for (const k of Object.keys(base)) if (typeof d[k] !== typeof base[k] || Array.isArray(d[k]) !== Array.isArray(base[k])) d[k] = base[k];
    const block = { id: typeof b.id === 'string' && b.id ? b.id : uid(), type: b.type, data: d, createdAt: now, updatedAt: now } as Block;
    // Strip again: the file may have been written by hand.
    return [{ ...block, data: { ...base, ...strip(block), ...(b.type === 'stamp' ? { at: now } : {}) } }];
  });
  return {
    name: (typeof data.name === 'string' && data.name.trim().slice(0, 80)) || 'Template', icon: 'Stamp',
    header: Array.isArray(data.header) ? data.header.filter((x: any) => typeof x === 'string' && x.trim()).slice(0, 40) : [],
    blocks: cloneBlocks(blocks)
  };
}

export function importTemplate(data: any): void {
  const k = readTemplate(data);
  const used = new Set(useStore.getState().customKinds.map((x) => x.name.toLowerCase()));
  let name = k.name, i = 2;
  while (used.has(name.toLowerCase())) name = `${k.name} ${i++}`;
  if (!addCustomKind({ ...k, name })) return;
  navigate({ name: 'templates' });
  toast(`Page kind “${name}” added. It is now in the New page dialog.`, { tone: 'ok' });
}
