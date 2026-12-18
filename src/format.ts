/** Works out what a file is from its bytes. Names and MIME types are often wrong for HEIC. */

export type Format = 'JPEG' | 'PNG' | 'WebP' | 'GIF' | 'BMP' | 'AVIF' | 'HEIC' | 'PDF' | 'unknown';

/** Clockwise turn needed to show the stored pixels upright. */
export type Turn = 0 | 90 | 180 | 270;

/** Enough of the file to reach the rotation tags. */
export const HEADER_BYTES = 256 * 1024;

const HEVC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx']);

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function detectFormat(b: Uint8Array): Format {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'JPEG';
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'PNG';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'WebP';
  if (ascii(b, 0, 4) === 'GIF8') return 'GIF';
  if (ascii(b, 0, 2) === 'BM') return 'BMP';
  if (ascii(b, 0, 4) === '%PDF') return 'PDF';
  if (ascii(b, 4, 8) === 'ftyp') return detectHeif(b);
  return 'unknown';
}

/** HEIC and AVIF share a container. The brand list says which one this is. */
function detectHeif(b: Uint8Array): Format {
  const size = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0);
  const end = Math.min(size, b.length, 256);
  const brands = [ascii(b, 8, 12)];
  for (let i = 16; i + 4 <= end; i += 4) brands.push(ascii(b, i, i + 4));
  if (brands.some((x) => HEVC_BRANDS.has(x))) return 'HEIC';
  if (brands.some((x) => x === 'avif' || x === 'avis')) return 'AVIF';
  if (brands[0] === 'mif1' || brands[0] === 'msf1') return 'HEIC';
  return 'unknown';
}

/**
 * Reads the rotation stored in the file. This is only used to tell the user what happened:
 * the decoders apply it themselves, so applying it here too would turn the photo twice.
 */
export function readTurn(b: Uint8Array, format: Format): Turn {
  if (format === 'JPEG') return jpegTurn(b);
  if (format === 'HEIC') return heicTurn(b);
  return 0;
}

function heicTurn(b: Uint8Array): Turn {
  // 'irot' holds anticlockwise quarter turns. It overrides any EXIF orientation in the same file.
  for (let i = 4; i + 4 < b.length; i++) {
    if (b[i] === 0x69 && b[i + 1] === 0x72 && b[i + 2] === 0x6f && b[i + 3] === 0x74) {
      return (((4 - (b[i + 4]! & 3)) % 4) * 90) as Turn;
    }
  }
  return 0;
}

function jpegTurn(b: Uint8Array): Turn {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 2;
  while (at + 10 < b.length && b[at] === 0xff) {
    const marker = b[at + 1]!;
    if (marker === 0xda) return 0;
    if (marker === 0xe1 && ascii(b, at + 4, at + 8) === 'Exif') return exifTurn(view, at + 10);
    at += 2 + view.getUint16(at + 2);
  }
  return 0;
}

function exifTurn(view: DataView, tiff: number): Turn {
  try {
    const little = view.getUint16(tiff) === 0x4949;
    const ifd = tiff + view.getUint32(tiff + 4, little);
    const count = view.getUint16(ifd, little);
    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12;
      if (view.getUint16(entry, little) !== 0x0112) continue;
      const value = view.getUint16(entry + 8, little);
      if (value === 3 || value === 4) return 180;
      if (value === 5 || value === 6) return 90;
      if (value === 7 || value === 8) return 270;
      return 0;
    }
  } catch {
    // A cut-off EXIF block only costs us the label.
  }
  return 0;
}
