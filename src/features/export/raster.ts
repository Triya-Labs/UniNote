// Tiny rasteriser shared by the Word exporter: natural size of an image, conversion to a format Word can embed
// (PNG for WebP / HEIC / AVIF / SVG), SVG string → PNG, and fit-to-width. Everything is best effort: every step
// returns null instead of throwing, so a caller can fall back to text where canvases are unavailable (jsdom, Safari quirks).
import { svgStringToPng } from '../ink/render';

export type RasterType = 'png' | 'jpg' | 'gif' | 'bmp';

export interface Raster {
  data: ArrayBuffer;
  type: RasterType;
  /** Natural size in CSS pixels. */
  width: number;
  height: number;
}

const EMBEDDABLE: Record<string, RasterType> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp' };

export function blobToArrayBuffer(b: Blob): Promise<ArrayBuffer> {
  if (typeof (b as any).arrayBuffer === 'function') return b.arrayBuffer();
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });
}

/** Decode an image blob into something a canvas can draw: an ImageBitmap where available, else an <img>. */
async function decode(blob: Blob, timeoutMs = 4000): Promise<ImageBitmap | HTMLImageElement | null> {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob); } catch { /* unsupported format here (e.g. HEIC on Chrome) → try <img> */ }
  }
  if (typeof Image === 'undefined' || typeof URL?.createObjectURL !== 'function') return null;
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement | null>((res) => {
      const img = new Image();
      // jsdom never fires load or error for images, so a timer keeps the exporter from hanging.
      const t = setTimeout(() => res(null), timeoutMs);
      img.onload = () => { clearTimeout(t); res(img); };
      img.onerror = () => { clearTimeout(t); res(null); };
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

const sizeOf = (im: ImageBitmap | HTMLImageElement) => ('naturalWidth' in im ? { width: im.naturalWidth, height: im.naturalHeight } : { width: im.width, height: im.height });

/** Natural pixel size of an image blob, or null when it cannot be decoded here. */
export async function imageSize(blob: Blob): Promise<{ width: number; height: number } | null> {
  const im = await decode(blob);
  if (!im) return null;
  const s = sizeOf(im);
  if ('close' in im) im.close();
  return s.width > 0 && s.height > 0 ? s : null;
}

/** Draw a decoded image onto a fresh canvas and return it as PNG bytes. */
async function toPng(im: ImageBitmap | HTMLImageElement): Promise<ArrayBuffer | null> {
  try {
    const { width, height } = sizeOf(im);
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const g = c.getContext('2d');
    if (!g) return null;
    g.drawImage(im, 0, 0);
    const blob = await new Promise<Blob | null>((res) => c.toBlob((b) => res(b), 'image/png'));
    return blob ? blobToArrayBuffer(blob) : null;
  } catch {
    return null;
  }
}

/**
 * An image blob as Word-embeddable bytes with its size. PNG/JPEG/GIF/BMP pass through untouched; anything else is
 * re-encoded as PNG. `fallbackAspect` (height / width) lets a known image still be placed when decoding fails here.
 */
export async function toRaster(blob: Blob, fallbackAspect?: number): Promise<Raster | null> {
  const mime = (blob.type || '').split(';')[0].toLowerCase();
  const direct = EMBEDDABLE[mime];
  const im = await decode(blob);
  if (direct) {
    const size = im ? sizeOf(im) : fallbackAspect ? { width: 600, height: Math.round(600 * fallbackAspect) } : null;
    if (im && 'close' in im) im.close();
    if (!size || !(size.width > 0 && size.height > 0)) return null;
    return { data: await blobToArrayBuffer(blob), type: direct, ...size };
  }
  if (!im) return null;
  const data = await toPng(im);
  const size = sizeOf(im);
  if ('close' in im) im.close();
  return data ? { data, type: 'png', ...size } : null;
}

/** An SVG document string as PNG bytes (2× for sharpness), sized from its width/height attributes. */
export async function svgToRaster(svg: string, width?: number, height?: number): Promise<Raster | null> {
  const attr = (n: string) => Number(new RegExp(`<svg[^>]*\\s${n}="([\\d.]+)`).exec(svg)?.[1]);
  const w = width ?? attr('width'), h = height ?? attr('height');
  if (!(w > 0 && h > 0)) return null;
  try {
    const png = await svgStringToPng(svg, w, h, 2);
    return { data: await blobToArrayBuffer(png), type: 'png', width: w, height: h };
  } catch {
    return null;
  }
}

/** Scale a size down (never up) to at most `maxWidth` CSS pixels wide. */
export function fitWidth(width: number, height: number, maxWidth = 600): { width: number; height: number } {
  if (width <= maxWidth) return { width: Math.round(width), height: Math.round(height) };
  return { width: maxWidth, height: Math.max(1, Math.round((height * maxWidth) / width)) };
}
