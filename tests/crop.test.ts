import { describe, expect, it } from 'vitest';
import { autoCrop, clampCrop, coverSize, cropRect, fitWithin, maxZoom, outputSize } from '../src/crop';

const photos = [
  { width: 4032, height: 3024 },
  { width: 3024, height: 4032 },
  { width: 1000, height: 1000 },
  { width: 600, height: 3000 },
  { width: 8000, height: 500 },
  { width: 40, height: 30 },
  { width: 2, height: 3 },
];

describe('cropping', () => {
  it.each(photos)('stays 4:6 and inside a $width × $height photo', (photo) => {
    for (const state of [autoCrop(photo), { cx: -5, cy: 9, zoom: 99 }, { cx: 1, cy: 0, zoom: 1.7 }]) {
      const r = cropRect(photo, state);
      expect(r.width / r.height).toBeCloseTo(4 / 6, 6);
      expect(r.x).toBeGreaterThanOrEqual(-1e-6);
      expect(r.y).toBeGreaterThanOrEqual(-1e-6);
      expect(r.x + r.width).toBeLessThanOrEqual(photo.width + 1e-6);
      expect(r.y + r.height).toBeLessThanOrEqual(photo.height + 1e-6);

      const out = outputSize(r);
      expect(out.width * 3).toBe(out.height * 2);
      expect(out.width).toBeLessThanOrEqual(1200);
    }
  });

  it('centres wide photos', () => {
    expect(autoCrop({ width: 4032, height: 3024 })).toEqual({ cx: 0.5, cy: 0.5, zoom: 1 });
  });

  it('keeps more of the top of tall photos', () => {
    const r = cropRect({ width: 600, height: 3000 }, autoCrop({ width: 600, height: 3000 }));
    expect(r.y).toBeCloseTo(700);
    expect(3000 - r.y - r.height).toBeCloseTo(1400);
  });

  it('uses the whole photo when it is already 4:6', () => {
    expect(coverSize({ width: 1000, height: 1500 })).toEqual({ width: 1000, height: 1500 });
  });

  it('never enlarges a small photo', () => {
    expect(outputSize({ width: 800, height: 1200 })).toEqual({ width: 800, height: 1200 });
    expect(outputSize({ width: 2688, height: 4032 })).toEqual({ width: 1200, height: 1800 });
  });

  it('does not zoom into photos with no spare detail', () => {
    expect(maxZoom({ width: 300, height: 450 })).toBe(1);
    expect(clampCrop({ width: 300, height: 450 }, { cx: 0.5, cy: 0.5, zoom: 3 }).zoom).toBe(1);
  });

  it('shrinks large photos for memory and leaves small ones alone', () => {
    expect(fitWithin({ width: 8064, height: 6048 }, 4096)).toEqual({ width: 4096, height: 3072 });
    expect(fitWithin({ width: 100, height: 50 }, 4096)).toEqual({ width: 100, height: 50 });
  });
});
