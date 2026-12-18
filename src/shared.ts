import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/borel/latin-400.css';
import './style.css';
import { coverSize, fitWithin, type CropState, type Size } from './crop';

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Put together here rather than in the HTML, so simple scrapers don't collect it.
$<HTMLAnchorElement>('email').href = `mailto:${['rounak23449', 'iiitd.ac.in'].join('@')}`;

// Loaded on the first click, because the formulas bring a maths library with them.
$('algos').addEventListener('click', () =>
  import('./algos').then((algos) => algos.openAlgos()).catch(() => say('that didn’t load, try again?')),
);

/* Light or dark: follows the device until the button is pressed, then remembers the choice. */
const root = document.documentElement;
const deviceDark = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : deviceDark.matches);

function labelTheme() {
  const label = `Switch to ${isDark() ? 'light' : 'dark'} mode`;
  $('theme').title = label;
  $('theme').ariaLabel = label;
  root.classList.toggle('dark', isDark());
}

$('theme').addEventListener('click', () => {
  root.dataset.theme = isDark() ? 'light' : 'dark';
  try {
    localStorage.setItem('theme', root.dataset.theme);
  } catch {
    // Storage can be blocked. The theme still changes for this visit.
  }
  labelTheme();
});
deviceDark.addEventListener('change', labelTheme);
labelTheme();

export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
export const touchScreen = matchMedia('(pointer: coarse)').matches;

/** The handwritten line at the top of the page. */
export const say = (line: string) => ($('greeting').textContent = line);

export function haveAGood() {
  const hour = new Date().getHours();
  const time = hour >= 5 && hour < 17 ? 'day' : hour >= 17 && hour < 21 ? 'evening' : 'night';
  return `have a good ${time}!`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function drawPreview(layer: HTMLCanvasElement, photo: HTMLCanvasElement, longest: number) {
  const size = fitWithin(photo, longest);
  layer.width = size.width;
  layer.height = size.height;
  const ctx = layer.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, 0, 0, size.width, size.height);
}

/** Lines a preview up with its 4:6 frame. Percentages keep it right at any screen size. */
export function placeLayer(layer: HTMLElement, photo: Size, crop: CropState): Size {
  const cover = coverSize(photo);
  const width = (photo.width / cover.width) * crop.zoom * 100;
  const height = (photo.height / cover.height) * crop.zoom * 100;
  layer.style.width = `${width}%`;
  layer.style.height = `${height}%`;
  layer.style.left = `${50 - crop.cx * width}%`;
  layer.style.top = `${50 - crop.cy * height}%`;
  return { width, height };
}

/** Lets files be dropped anywhere on the page, or pasted. */
export function acceptDrops(take: (files: File[]) => void) {
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
  const receive = (list: FileList | undefined) => list?.length && take([...list]);
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    document.body.classList.add('dropping');
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) document.body.classList.remove('dropping');
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    document.body.classList.remove('dropping');
    receive(e.dataTransfer?.files);
  });
  window.addEventListener('paste', (e) => receive(e.clipboardData?.files));
}
