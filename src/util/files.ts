// Files the user drops, pastes or shares → blocks. Shared by pages, the capture card and the PWA share target.
import type { Block, ID } from '../types';
import { makeBlock } from '../blocks/defaults';
import { putFile } from '../store';
import { downscaleImage } from './image';

export interface IncomingFile { blob: Blob; name: string; type?: string }

/** Store the files and build one block each; photos that arrive together share a single image block, in order. Files that
 *  could not be stored are left out (putFile has already told the user). */
export async function filesToBlocks(files: IncomingFile[]): Promise<{ blocks: Block[]; stored: number }> {
  const blocks: Block[] = [];
  const imageIds: ID[] = [];
  let stored = 0;
  for (const f of files) {
    const type = f.type || f.blob.type || '';
    try {
      if (type.startsWith('image/')) {
        const small = await downscaleImage(new File([f.blob], f.name, { type }));
        imageIds.push(await putFile(small, f.name));
      } else {
        const fileId = await putFile(f.blob, f.name);
        blocks.push(type.startsWith('audio/')
          ? makeBlock('audio', { fileId, caption: f.name, markers: [] })
          : makeBlock('file', { fileId, name: f.name, size: f.blob.size, mime: type, addedAt: Date.now() }));
      }
      stored++;
    } catch (e) { console.warn('[UniNote] could not store', f.name, e); }
  }
  if (imageIds.length) blocks.unshift(makeBlock('image', { fileId: imageIds[0], fileIds: imageIds, caption: '', annotations: [] }));
  return { blocks, stored };
}
