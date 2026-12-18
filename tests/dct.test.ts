import { expect, it } from 'vitest';
import { quantise, SAMPLE_BLOCK, transform } from '../src/dct';

it('turns a flat block into a single number', () => {
  const [first, ...rest] = transform(Array(64).fill(228));
  expect(first).toBeCloseTo(800);
  for (const f of rest) expect(f).toBeCloseTo(0);
});

it('keeps the total energy, so nothing is lost before rounding', () => {
  const energy = (values: number[]) => values.reduce((sum, v) => sum + v * v, 0);
  expect(energy(transform(SAMPLE_BLOCK))).toBeCloseTo(energy(SAMPLE_BLOCK.map((p) => p - 128)), 3);
});

it('keeps fewer numbers at lower quality', () => {
  const kept = (q: number) => quantise(transform(SAMPLE_BLOCK), q).filter(Boolean).length;
  expect(kept(85)).toBeLessThan(kept(92) + 1);
  expect(kept(50)).toBeLessThan(kept(92));
  expect(kept(85)).toBeGreaterThan(2);
});
