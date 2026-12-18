/** The heart of JPEG for one 8 × 8 block. Used only to draw the explanation; the browser does the real encoding. */

/** The standard brightness table from the JPEG specification. Bigger numbers mean rougher rounding. */
const TABLE = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87,
  80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92,
  95, 98, 112, 100, 103, 99,
];

/** A soft diagonal edge, like the side of a window frame. Values are brightness, 0 to 255. */
export const SAMPLE_BLOCK = Array.from({ length: 64 }, (_, i) => {
  const x = i % 8;
  const y = Math.floor(i / 8);
  return Math.round(70 + 150 / (1 + Math.exp(-(x + y * 0.6 - 5) * 1.1)) - y * 4);
});

/** Turns 64 brightness values into 64 frequencies: flat colour first, finest detail last. */
export function transform(pixels: number[]): number[] {
  const weight = (n: number) => (n === 0 ? Math.SQRT1_2 : 1);
  return pixels.map((_, i) => {
    const u = i % 8;
    const v = Math.floor(i / 8);
    const sum = pixels.reduce((total, value, j) => {
      const x = j % 8;
      const y = Math.floor(j / 8);
      return total + (value - 128) * Math.cos(((2 * x + 1) * u * Math.PI) / 16) * Math.cos(((2 * y + 1) * v * Math.PI) / 16);
    }, 0);
    return (sum * weight(u) * weight(v)) / 4;
  });
}

/** Rounds the frequencies for a quality from 50 to 100. Most fine detail becomes zero, which packs into almost nothing. */
export function quantise(frequencies: number[], quality: number): number[] {
  const scale = 200 - 2 * quality;
  return frequencies.map((f, i) => Math.round(f / Math.max(1, Math.floor((TABLE[i]! * scale + 50) / 100))) || 0);
}
