/** Crop maths. No DOM here, so all of it can be unit tested. */

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/** Where the crop is centred, as a fraction of the photo, and how far it is zoomed in. */
export interface CropState {
  cx: number;
  cy: number;
  zoom: number;
}

/** 4 by 6 inches at 300 DPI, which is print quality. */
export const OUTPUT: Size = { width: 1200, height: 1800 };

const RATIO = 4 / 6;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** The largest 4:6 area that fits inside the photo. */
export function coverSize(photo: Size): Size {
  return photo.width / photo.height > RATIO
    ? { width: photo.height * RATIO, height: photo.height }
    : { width: photo.width, height: photo.width / RATIO };
}

/** Stops zooming before the print would drop below 100 DPI. */
export function maxZoom(photo: Size): number {
  return clamp(coverSize(photo).width / 400, 1, 4);
}

/** Keeps the crop inside the photo. */
export function clampCrop(photo: Size, crop: CropState): CropState {
  const zoom = clamp(crop.zoom, 1, maxZoom(photo));
  const cover = coverSize(photo);
  const halfW = cover.width / zoom / photo.width / 2;
  const halfH = cover.height / zoom / photo.height / 2;
  return { zoom, cx: clamp(crop.cx, halfW, 1 - halfW), cy: clamp(crop.cy, halfH, 1 - halfH) };
}

/**
 * The automatic crop. Wide photos are cropped around the middle. Tall ones lose twice as much
 * from the bottom as from the top, because heads are usually near the top.
 */
export function autoCrop(photo: Size): CropState {
  const cover = coverSize(photo);
  const spare = photo.height - cover.height;
  return clampCrop(photo, { cx: 0.5, cy: (spare / 3 + cover.height / 2) / photo.height, zoom: 1 });
}

export function cropRect(photo: Size, state: CropState): Rect {
  const { cx, cy, zoom } = clampCrop(photo, state);
  const cover = coverSize(photo);
  const width = cover.width / zoom;
  const height = cover.height / zoom;
  return { x: cx * photo.width - width / 2, y: cy * photo.height - height / 2, width, height };
}

/** Output size for a crop: never enlarged, and always a whole-pixel 2:3 so the ratio is exact. */
export function outputSize(crop: Size, scale = 1): Size {
  const unit = Math.max(1, Math.floor(Math.min(OUTPUT.width, crop.width + 0.01) * scale / 2));
  return { width: unit * 2, height: unit * 3 };
}

/** Shrinks a photo to fit a longest side, keeping its shape. */
export function fitWithin(photo: Size, longest: number): Size {
  const scale = Math.min(1, longest / Math.max(photo.width, photo.height));
  return {
    width: Math.max(1, Math.round(photo.width * scale)),
    height: Math.max(1, Math.round(photo.height * scale)),
  };
}
