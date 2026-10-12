// Downscale photos before they are stored. Phone cameras produce 10–20 MB files; 2048 px on the long edge is plenty for
// notes, annotation and print, and keeps IndexedDB, backups and HTML exports small. PNGs stay PNG (screenshots and
// diagrams need lossless and alpha); everything else becomes JPEG. Anything the browser cannot decode (HEIC on Chrome)
// is stored as it came.

export const MAX_IMAGE_EDGE = 2048;

export async function downscaleImage(file: Blob, maxEdge = MAX_IMAGE_EDGE, quality = 0.85): Promise<Blob> {
  const type = file.type || '';
  if (!type.startsWith('image/') || type === 'image/svg+xml' || type === 'image/gif') return file;
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions); } catch { return file; }
  try {
    const { width: w, height: h } = bmp;
    if (!w || !h) return file;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const png = type === 'image/png';
    const smallEnough = file.size < (png ? 4_000_000 : 1_200_000);
    if (scale === 1 && smallEnough && (png || type === 'image/jpeg')) return file;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const ctx = c.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const outType = png ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, outType, quality));
    if (!blob || (scale === 1 && blob.size >= file.size)) return file;
    const base = ((file as File).name || 'photo').replace(/\.[a-z0-9]+$/i, '');
    return new File([blob], base + (png ? '.png' : '.jpg'), { type: outType, lastModified: Date.now() });
  } finally {
    bmp.close?.();
  }
}
