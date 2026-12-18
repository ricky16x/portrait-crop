/**
 * Decodes HEIC off the main thread, for browsers that can't open it themselves.
 * The photo is shrunk here, so only the smaller copy reaches the page.
 */
import loadLibheif from 'libheif-js/libheif-wasm/libheif.js';
import wasmUrl from 'libheif-js/libheif-wasm/libheif.wasm?url';
import { fitWithin } from './crop';

export type HeicRequest = { file: Blob; longest: number };
export type HeicReply =
  | { ok: true; bitmap: ImageBitmap; width: number; height: number }
  | { ok: false; error: string };

const scope = self as unknown as {
  onmessage: (e: MessageEvent<HeicRequest>) => void;
  postMessage(reply: HeicReply, transfer?: Transferable[]): void;
};

scope.onmessage = async ({ data }: MessageEvent<HeicRequest>) => {
  try {
    const [wasmBinary, bytes] = await Promise.all([
      fetch(wasmUrl).then((r) => {
        if (!r.ok) throw new Error('The HEIC decoder could not be downloaded.');
        return r.arrayBuffer();
      }),
      data.file.arrayBuffer(),
    ]);
    const libheif = loadLibheif({ wasmBinary });
    const images = new libheif.HeifDecoder().decode(new Uint8Array(bytes));
    const image = images.find((i) => i.is_primary()) ?? images[0];
    if (!image) throw new Error('No photo found inside this HEIC file.');

    // These are the upright dimensions: libheif has already applied the stored rotation.
    const width = image.get_width();
    const height = image.get_height();
    const pixels = await new Promise<ImageData>((resolve, reject) => {
      image.display(new ImageData(width, height), (done) =>
        done ? resolve(done) : reject(new Error('This HEIC file is damaged.')),
      );
    });

    const size = fitWithin({ width, height }, data.longest);
    const bitmap = await createImageBitmap(pixels, {
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: 'high',
    });
    scope.postMessage({ ok: true, bitmap, width, height } satisfies HeicReply, [bitmap]);
  } catch (e) {
    scope.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies HeicReply);
  }
};
