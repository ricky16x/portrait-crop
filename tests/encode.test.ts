import { describe, expect, it, vi } from 'vitest';
import { compressUnder, markDpi } from '../src/encode';

describe('compressUnder', () => {
  it('keeps the best quality when it already fits', async () => {
    const encode = vi.fn(async () => ({ size: 500 }));
    expect(await compressUnder(encode, 1000)).toMatchObject({ quality: 0.92, scale: 1 });
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it('lowers quality before dropping pixels', async () => {
    const found = await compressUnder(async (q, s) => ({ size: 2000 * q * s }), 1600);
    expect(found).toMatchObject({ quality: 0.78, scale: 1 });
  });

  it('drops pixels when quality is not enough', async () => {
    const found = await compressUnder(async (q, s) => ({ size: 2000 * q * s }), 1000);
    expect(found.scale).toBe(0.75);
    expect(found.result.size).toBeLessThan(1000);
  });

  it('is strictly under the limit, and fails loudly if it cannot be', async () => {
    await expect(compressUnder(async () => ({ size: 1000 }), 1000)).rejects.toThrow('2 MB');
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
