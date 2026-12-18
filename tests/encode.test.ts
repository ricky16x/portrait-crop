import { describe, expect, it, vi } from 'vitest';
import { compressUnder, markDpi } from '../src/encode';

/** Size grows with quality and with the number of pixels, like a real JPEG. */
const fake = (full: number) => vi.fn(async (q: number, s: number) => ({ size: full * q * s * s }));

describe('compressUnder', () => {
  it('keeps full size and best quality when it already fits', async () => {
    const encode = fake(500);
    expect(await compressUnder(encode, 1, 1000)).toMatchObject({ quality: 0.92, scale: 1 });
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it('lowers quality a little before losing pixels', async () => {
    expect(await compressUnder(fake(1150), 1, 1000)).toMatchObject({ quality: 0.85, scale: 1 });
  });

  it.each([1.5, 3, 10, 50])('uses most of the limit when a photo is %i times over', async (times) => {
    const { result, scale } = await compressUnder(fake(1000 * times), 1, 1000);
    expect(scale).toBeLessThan(1);
    expect(result.size).toBeLessThan(1000);
    expect(result.size).toBeGreaterThan(850);
  });

  it('starts from the size asked for', async () => {
    expect((await compressUnder(fake(500), 0.4, 1000)).scale).toBe(0.4);
  });

  it('fails loudly if it can never fit', async () => {
    await expect(compressUnder(async () => ({ size: 1000 }), 1, 1000)).rejects.toThrow('2 MB');
  });
});

describe('markDpi', () => {
  it('writes 300 DPI into a JFIF header', () => {
    const head = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    expect(markDpi(head, 300)).toBe(true);
    expect([...head.slice(13, 18)]).toEqual([1, 1, 44, 1, 44]);
  });

  it('leaves anything else untouched', () => {
    expect(markDpi(new Uint8Array(20), 300)).toBe(false);
  });
});
