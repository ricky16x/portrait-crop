import { fitWithin, type Size } from './crop';
import { detectFormat, HEADER_BYTES, readTurn, type Format, type Turn } from './format';
import type { HeicReply, HeicRequest } from './heic.worker';

/** Longest side kept in memory. Enough to zoom in and still print sharply. */
const WORKING_SIDE = 4096;
const MAX_INPUT_BYTES = 100 * 1024 * 1024;

export interface Photo {
  /** Upright pixels, on white, at most WORKING_SIDE long. */
  canvas: HTMLCanvasElement;
  /** Upright size of the original. */
  original: Size;
  format: Format;
  /** The turn that was stored in the file and has been applied. */
  turn: Turn;
  /** True if the browser couldn't open it alone, so opening it again would take a while. */
  slow: boolean;
}

/** An error whose message is written for the person using the page. */
export class PhotoError extends Error {}

export async function openPhoto(file: Blob, signal: AbortSignal): Promise<Photo> {
  if (file.size === 0) throw new PhotoError('That file is empty. Try choosing it again.');
  if (file.size > MAX_INPUT_BYTES) throw new PhotoError('That file is over 100 MB. Try a smaller copy.');

  const header = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const format = detectFormat(header);
  if (format === 'PDF') throw new PhotoError('That’s a PDF. Choose a photo instead.');

  const native = await decodeNatively(file);
  const decoded = native ?? (format === 'HEIC' ? await decodeInWorker(file, signal) : undefined);
  signal.throwIfAborted();
  if (!decoded) {
    throw new PhotoError(
      format === 'unknown'
        ? 'That doesn’t look like a photo. JPG, PNG, WebP and HEIC all work.'
        : `This ${format} file is damaged and can’t be opened.`,
    );
  }
  const { original, canvas } = decoded;
  if (original.width < 2 || original.height < 3) throw new PhotoError('That photo is too small to crop.');
  return { canvas, original, format, turn: readTurn(header, format), slow: !native };
}

type Decoded = Pick<Photo, 'canvas' | 'original'>;

/** The browser's own decoder. It's the fastest route, and it applies EXIF rotation for us. */
async function decodeNatively(file: Blob): Promise<Decoded | undefined> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
    const original = { width: img.naturalWidth, height: img.naturalHeight };
    return original.width ? { original, canvas: paint(img, fitWithin(original, WORKING_SIDE)) } : undefined;
  } catch {
    return undefined;
  } finally {
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function decodeInWorker(file: Blob, signal: AbortSignal): Promise<Decoded> {
  const worker = new Worker(new URL('./heic.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Decoded>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    worker.onerror = () => reject(new PhotoError('The HEIC decoder couldn’t start. Check your connection and try again.'));
    worker.onmessage = ({ data }: MessageEvent<HeicReply>) => {
      if (!data.ok) return reject(new PhotoError(data.error));
      const { bitmap, width, height } = data;
      const canvas = paint(bitmap, bitmap);
      bitmap.close();
      resolve({ original: { width, height }, canvas });
    };
    worker.postMessage({ file, longest: WORKING_SIDE } satisfies HeicRequest);
    // Ending the worker hands back all the memory the decoder used.
  }).finally(() => worker.terminate());
}

/** Draws onto white, because JPEG has no transparency and would turn it black. */
function paint(source: CanvasImageSource, { width, height }: Size): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

/** A quarter turn clockwise, for photos that lost their rotation tag (WhatsApp often strips it). */
export function turnPhoto(photo: Photo): Photo {
  const { canvas, original } = photo;
  return { ...photo, canvas: turnCanvas(canvas), original: { width: original.height, height: original.width } };
}

export function turnCanvas(from: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = from.height;
  canvas.height = from.width;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(from, 0, 0);
  return canvas;
}
