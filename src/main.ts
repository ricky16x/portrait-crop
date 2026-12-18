import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { autoCrop, clampCrop, coverSize, fitWithin, maxZoom, type CropState } from './crop';
import { openPhoto, PhotoError, turnPhoto, type Photo } from './decode';
import { makePrint, MAX_BYTES } from './encode';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const body = document.body;
const sheet = $('sheet');
const handle = $('handle');
const layers = [$<HTMLCanvasElement>('photo'), $<HTMLCanvasElement>('offcut')];
const fileInput = $<HTMLInputElement>('file');
const zoomInput = $<HTMLInputElement>('zoom');
const download = $<HTMLAnchorElement>('download');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const SAMPLE_URL = './sample-sideways.heic';
/** The preview never needs more pixels than a large, sharp screen can show. */
const PREVIEW_SIDE = 2000;

let photo: Photo | undefined;
let crop: CropState = { cx: 0.5, cy: 0.5, zoom: 1 };
let source: { name: string; size: number } = { name: '', size: 0 };
let loading: AbortController | undefined;
let printJob = 0;
let printTimer = 0;

if (matchMedia('(pointer: coarse)').matches) $('blank-title').textContent = 'Add a photo';

/* ------------------------------------------------------------- Opening */

type State = 'empty' | 'busy' | 'ready' | 'error';

function setState(state: State, message = '') {
  body.dataset.state = state;
  handle.tabIndex = state === 'ready' ? 0 : -1;
  if (message) $('status').textContent = message;
}

async function load(getFile: () => Promise<File> | File, message: string) {
  loading?.abort();
  const job = (loading = new AbortController());
  cancelPrint();
  $('busy-text').textContent = message;
  setState('busy', message);

  try {
    const file = await getFile();
    if (job.signal.aborted) return;
    if (/\.hei[cf]$/i.test(file.name) || /hei[cf]/.test(file.type)) $('busy-text').textContent = 'Developing your HEIC…';
    const opened = await openPhoto(file, job.signal);
    if (job.signal.aborted) return;
    source = { name: file.name, size: file.size };
    show(opened);
    setState('ready', 'Photo cropped to 4:6.');
    if (!reducedMotion.matches) playTrim();
  } catch (e) {
    if (job.signal.aborted) return;
    photo = undefined;
    if (!(e instanceof PhotoError)) console.error(e);
    const text = e instanceof PhotoError ? e.message : 'Something went wrong opening that photo. Try another one.';
    $('blank-title').textContent = 'That didn’t work';
    $('blank-note').textContent = text;
    setState('error', text);
  }
}

const loadFile = (file: File | null | undefined) => file && void load(() => file, 'Opening your photo…');

async function fetchSample(): Promise<File> {
  const response = await fetch(SAMPLE_URL).catch(() => undefined);
  if (!response?.ok) throw new PhotoError('The sample couldn’t be downloaded. Check your connection, or use your own photo.');
  return new File([await response.blob()], 'hawa-mahal-sideways.heic', { type: 'image/heic' });
}

function show(next: Photo) {
  photo = next;
  crop = autoCrop(next.canvas);
  zoomInput.max = String(maxZoom(next.canvas));
  zoomInput.disabled = maxZoom(next.canvas) <= 1;

  const preview = fitWithin(next.canvas, PREVIEW_SIDE);
  for (const layer of layers) {
    layer.width = preview.width;
    layer.height = preview.height;
    const ctx = layer.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(next.canvas, 0, 0, preview.width, preview.height);
  }

  $('filename').textContent = source.name;
  $('from-pixels').textContent = `${next.original.width} × ${next.original.height}`;
  $('from-format').textContent = `${next.format === 'unknown' ? 'Image' : next.format}, ${formatBytes(source.size)}`;
  $('from-turn').textContent = next.turn === 0 ? 'Upright' : next.turn === 180 ? 'Upside down' : 'Sideways';
  placePhoto();
  schedulePrint(0);
}

/* ------------------------------------------------------------ Cropping */

/** Moves the preview so the crop lines up with the sheet. Percentages keep it right at any size. */
function placePhoto() {
  if (!photo) return;
  const { width, height } = photo.canvas;
  const cover = coverSize(photo.canvas);
  const w = (width / cover.width) * crop.zoom * 100;
  const h = (height / cover.height) * crop.zoom * 100;
  for (const layer of layers) {
    layer.style.width = `${w}%`;
    layer.style.height = `${h}%`;
    layer.style.left = `${50 - crop.cx * w}%`;
    layer.style.top = `${50 - crop.cy * h}%`;
  }
  zoomInput.value = String(crop.zoom);
  handle.classList.toggle('sideways-only', h < 100.5);
}

function updateCrop(change: Partial<CropState>) {
  if (!photo) return;
  crop = clampCrop(photo.canvas, { ...crop, ...change });
  placePhoto();
  schedulePrint(180);
}

/** Moves by screen pixels: the photo follows the finger. */
function moveBy(dx: number, dy: number) {
  const { width, height } = layers[0]!.getBoundingClientRect();
  updateCrop({ cx: crop.cx - dx / width, cy: crop.cy - dy / height });
}

const pointers = new Map<number, { x: number; y: number }>();
const spread = () => {
  const [a, b] = [...pointers.values()];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
};

handle.addEventListener('pointerdown', (e) => {
  if (body.dataset.state !== 'ready' || (e.pointerType === 'mouse' && e.button !== 0)) return;
  handle.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  body.classList.add('adjusting');
});

handle.addEventListener('pointermove', (e) => {
  const last = pointers.get(e.pointerId);
  if (!last) return;
  const before = spread();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const share = 1 / pointers.size;
  moveBy((e.clientX - last.x) * share, (e.clientY - last.y) * share);
  if (before > 0) updateCrop({ zoom: (crop.zoom * spread()) / before });
});

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  handle.addEventListener(type, (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) body.classList.remove('adjusting');
  });
}

let adjustTimer = 0;
/** Shows the cropped-off area briefly for changes that have no clear end, like a key press. */
function flashAdjusting() {
  body.classList.add('adjusting');
  clearTimeout(adjustTimer);
  adjustTimer = window.setTimeout(() => pointers.size === 0 && body.classList.remove('adjusting'), 700);
}

handle.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 40 : 10;
  const moves: Record<string, () => void> = {
    ArrowLeft: () => moveBy(-step, 0),
    ArrowRight: () => moveBy(step, 0),
    ArrowUp: () => moveBy(0, -step),
    ArrowDown: () => moveBy(0, step),
    '+': () => updateCrop({ zoom: crop.zoom * 1.1 }),
    '=': () => updateCrop({ zoom: crop.zoom * 1.1 }),
    '-': () => updateCrop({ zoom: crop.zoom / 1.1 }),
  };
  const move = moves[e.key];
  if (!move || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  move();
  flashAdjusting();
});

// Trackpad pinch arrives as ctrl + wheel. Plain scrolling is left alone.
handle.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey || !photo) return;
    e.preventDefault();
    updateCrop({ zoom: crop.zoom * Math.exp(-e.deltaY / 100) });
    flashAdjusting();
  },
  { passive: false },
);

zoomInput.addEventListener('input', () => {
  updateCrop({ zoom: Number(zoomInput.value) });
  flashAdjusting();
});

$('turn').addEventListener('click', () => photo && show(turnPhoto(photo)));
$('reset').addEventListener('click', () => photo && updateCrop(autoCrop(photo.canvas)));

/** The whole photo lands on the mat, then the part outside 4:6 is trimmed away. */
function playTrim() {
  body.classList.remove('trimming');
  void sheet.offsetWidth;
  body.classList.add('trimming');
}
$('offcut').addEventListener('animationend', () => body.classList.remove('trimming'));

/* ------------------------------------------------------------ Printing */

function cancelPrint() {
  printJob++;
  clearTimeout(printTimer);
  download.setAttribute('aria-disabled', 'true');
  download.removeAttribute('href');
}

function schedulePrint(delay: number) {
  cancelPrint();
  download.textContent = 'Preparing…';
  printTimer = window.setTimeout(() => void runPrint(), delay);
}

let printUrl = '';

async function runPrint() {
  const job = printJob;
  if (!photo) return;
  try {
    const print = await makePrint(photo.canvas, crop);
    if (job !== printJob) return;

    URL.revokeObjectURL(printUrl);
    printUrl = URL.createObjectURL(print.blob);
    download.href = printUrl;
    download.download = `${source.name.replace(/\.[^.]+$/, '') || 'photo'}-4x6.jpg`;
    download.removeAttribute('aria-disabled');
    download.textContent = 'Download';

    const saved = 1 - print.blob.size / source.size;
    $('size').textContent = formatBytes(print.blob.size);
    $('saving').textContent = saved >= 0.01 ? `${Math.round(saved * 100)}% smaller` : '';
    $('bar').style.transform = `scaleX(${print.blob.size / MAX_BYTES})`;
    $('to-pixels').textContent = `${print.width} × ${print.height}`;

    const dpi = Math.round(print.width / 4);
    const note = $('note');
    note.hidden = dpi >= 150;
    note.textContent = `This crop is only ${print.width} pixels wide, so it may look soft printed at 4 × 6 inches.`;
  } catch (e) {
    if (job !== printJob) return;
    console.error(e);
    download.textContent = 'Couldn’t save this crop';
    $('status').textContent = 'The crop couldn’t be saved. Move it or choose another photo to try again.';
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/* -------------------------------------------------------------- Inputs */

fileInput.addEventListener('change', () => {
  loadFile(fileInput.files?.[0]);
  fileInput.value = ''; // so choosing the same file again still works
});

$('sample').addEventListener('click', () => void load(fetchSample, 'Fetching the sample…'));

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  body.classList.add('dropping');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) body.classList.remove('dropping');
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  body.classList.remove('dropping');
  loadFile(e.dataTransfer?.files[0]);
});
window.addEventListener('paste', (e) => loadFile(e.clipboardData?.files[0]));
