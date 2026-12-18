import { describe, expect, it } from 'vitest';
import { detectFormat, readTurn } from '../src/format';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

const ftyp = (major: string, ...compatible: string[]) =>
  bytes([0, 0, 0, 16 + compatible.length * 4], 'ftyp', major, [0, 0, 0, 0], ...compatible);

/** A minimal JPEG header with one EXIF tag. */
const jpeg = (orientation: number, little: boolean) => {
  const u16 = (n: number) => (little ? [n, 0] : [0, n]);
  const u32 = (n: number) => (little ? [n, 0, 0, 0] : [0, 0, 0, n]);
  const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1),
    ...(little ? [0x12, 0x01] : [0x01, 0x12]), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
  return bytes([0xff, 0xd8, 0xff, 0xe1, 0, tiff.length + 8], 'Exif', [0, 0], tiff, [0xff, 0xda, 0, 0, 0, 0, 0, 0, 0, 0]);
};

describe('detectFormat', () => {
  it.each([
    ['JPEG', bytes([0xff, 0xd8, 0xff, 0xe0])],
    ['PNG', bytes([0x89], 'PNG')],
    ['WebP', bytes('RIFF', [0, 0, 0, 0], 'WEBP')],
    ['PDF', bytes('%PDF-1.7')],
    ['HEIC', ftyp('heic', 'mif1', 'heic')],
    ['HEIC', ftyp('mif1', 'heic')],
    ['AVIF', ftyp('mif1', 'avif')],
    ['AVIF', ftyp('avif', 'mif1')],
    ['unknown', ftyp('isom', 'mp42')],
    ['unknown', bytes('hello')],
    ['unknown', new Uint8Array()],
  ] as const)('recognises %s', (format, data) => expect(detectFormat(data)).toBe(format));
});

describe('readTurn', () => {
  it.each([[1, 0], [3, 180], [6, 90], [8, 270]])('reads JPEG orientation %i as %i°', (tag, turn) => {
    expect(readTurn(jpeg(tag, true), 'JPEG')).toBe(turn);
    expect(readTurn(jpeg(tag, false), 'JPEG')).toBe(turn);
  });

  it.each([[0, 0], [1, 270], [2, 180], [3, 90]])('reads HEIC irot %i as %i° clockwise', (quarter, turn) => {
    expect(readTurn(bytes([0, 0, 0, 0, 0, 0, 0, 9], 'irot', [quarter, 0]), 'HEIC')).toBe(turn);
  });

  it('copes with a cut-off file', () => {
    expect(readTurn(jpeg(6, true).slice(0, 24), 'JPEG')).toBe(0);
  });
});
