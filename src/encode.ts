import { cropRect, outputSize, type CropState, type Size } from './crop';
import type { Photo } from './decode';

/** 2 MB in the stricter, decimal sense. 2 MiB would be slightly more. */
export const MAX_BYTES = 2_000_000;

/** Below about 85%, JPEG marks start to show, so from there it's better to lose pixels. */
const QUALITIES = [0.92, 0.85];
const MAX_RESIZES = 8;

export interface Print extends Size {
  blob: Blob;
  /** True if the print had to be made smaller than asked to fit the limit. */
  reduced: boolean;
  /** True if the original is larger than the copy kept in memory, so full size isn't available. */
  capped: boolean;
  /** Size kept, as a share of the original crop's pixels across. */
  percent: number;
}

/**
 * Finds the largest version that fits, starting at the size asked for.
 * File size roughly follows the number of pixels, so each miss tells us how far to shrink next.
 */
export async function compressUnder<T extends { size: number }>(
  encode: (quality: number, scale: number) => Promise<T>,
  wanted = 1,
  limit = MAX_BYTES,
): Promise<{ result: T; quality: number; scale: number }> {
  let scale = wanted;
  for (let i = 0; i < MAX_RESIZES; i++) {
    let size = 0;
    for (const quality of QUALITIES) {
      const result = await encode(quality, scale);
      if (result.size < limit) return { result, quality, scale };
      size = result.size;
    }
    scale *= Math.min(0.97, Math.sqrt(limit / size) * 0.99);
  }
  throw new Error('This photo could not be compressed under 2 MB.');
}

/** `wanted` is the output size as a share of the original crop's pixels, from 0 to 1. */
export async function makePrint({ canvas: photo, original }: Photo, crop: CropState, wanted = 1): Promise<Print> {
  const rect = cropRect(photo, crop);
  const held = photo.width / original.width;
  const target = Math.min(1, wanted / held);
  let canvas: HTMLCanvasElement | undefined;
  let drawnScale = 0;

  const { result, scale } = await compressUnder(async (quality, scale) => {
    if (!canvas || drawnScale !== scale) {
      canvas = drawScaled(photo, rect, outputSize(rect, scale));
      drawnScale = scale;
    }
    return toJpeg(canvas, quality);
  }, target);

  const { width, height } = canvas!;
  const percent = Math.min(100, Math.max(1, Math.round(((width * held) / rect.width) * 100)));
  return { blob: await setPrintDensity(result, width), reduced: scale < target, capped: wanted > held, percent, width, height };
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

export function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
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
