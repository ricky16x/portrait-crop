import { cropRect, outputSize, type CropState, type Size } from './crop';

/** 2 MB in the stricter, decimal sense. 2 MiB would be slightly more. */
export const MAX_BYTES = 2_000_000;

const QUALITIES = [0.92, 0.85, 0.78, 0.7, 0.6];
const SCALES = [1, 0.75, 0.5];

export interface Print extends Size {
  blob: Blob;
  quality: number;
}

/**
 * Tries the best quality first and only steps down while the file is too big.
 * Lower quality is tried before fewer pixels.
 */
export async function compressUnder<T extends { size: number }>(
  encode: (quality: number, scale: number) => Promise<T>,
  limit = MAX_BYTES,
): Promise<{ result: T; quality: number; scale: number }> {
  for (const scale of SCALES) {
    for (const quality of QUALITIES) {
      const result = await encode(quality, scale);
      if (result.size < limit) return { result, quality, scale };
    }
  }
  throw new Error('This photo could not be compressed under 2 MB.');
}

export async function makePrint(photo: HTMLCanvasElement, crop: CropState): Promise<Print> {
  const rect = cropRect(photo, crop);
  let canvas: HTMLCanvasElement | undefined;
  let drawnScale = 0;

  const { result, quality } = await compressUnder(async (q, scale) => {
    if (!canvas || drawnScale !== scale) {
      canvas = drawScaled(photo, rect, outputSize(rect, scale));
      drawnScale = scale;
    }
    return toJpeg(canvas, q);
  });

  return { blob: await setPrintDensity(result, canvas!.width), quality, width: canvas!.width, height: canvas!.height };
}

/** Halves the photo step by step before the last resize, which keeps fine detail from shimmering. */
function drawScaled(source: HTMLCanvasElement, from: { x: number; y: number } & Size, to: Size) {
  let current = source;
  let rect = from;
  while (rect.width > to.width * 2) {
    const half = { width: Math.round(rect.width / 2), height: Math.round(rect.height / 2) };
    current = draw(current, rect, half);
    rect = { x: 0, y: 0, ...half };
  }
  return draw(current, rect, to);
}

function draw(source: HTMLCanvasElement, from: { x: number; y: number } & Size, to: Size) {
  const canvas = document.createElement('canvas');
  canvas.width = to.width;
  canvas.height = to.height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, from.x, from.y, from.width, from.height, 0, 0, to.width, to.height);
  return canvas;
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The browser ran out of memory while saving.'))),
      'image/jpeg',
      quality,
    ),
  );
}

async function setPrintDensity(blob: Blob, width: number): Promise<Blob> {
  const head = new Uint8Array(await blob.slice(0, 20).arrayBuffer());
  return markDpi(head, Math.round(width / 4)) ? new Blob([head, blob.slice(20)], { type: 'image/jpeg' }) : blob;
}

/** Writes the DPI into a JPEG's JFIF header, so the crop opens as 4 by 6 inches in print software. */
export function markDpi(head: Uint8Array, dpi: number): boolean {
  const isJfif = head[2] === 0xff && head[3] === 0xe0 && String.fromCharCode(...head.subarray(6, 10)) === 'JFIF';
  if (!isJfif) return false;
  head[13] = 1;
  head[14] = head[16] = dpi >> 8;
  head[15] = head[17] = dpi & 0xff;
  return true;
}
