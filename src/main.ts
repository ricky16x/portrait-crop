import { $, acceptDrops, drawPreview, formatBytes, haveAGood, placeLayer, say, touchScreen } from './shared';
import { autoCrop, clampCrop, maxZoom, resizeFromCorner, type Corner, type CropState } from './crop';
import { openPhoto, PhotoError, turnPhoto, type Photo } from './decode';
import { makePrint, MAX_BYTES } from './encode';
import { clearHandoff, sendToMultiple } from './handoff';
import { printName } from './names';

const body = document.body;
const sheet = $('sheet');
const handle = $('handle');
const layers = [$<HTMLCanvasElement>('photo'), $<HTMLCanvasElement>('offcut')];
const fileInput = $<HTMLInputElement>('file');
const zoomInput = $<HTMLInputElement>('zoom');
const scaleInput = $<HTMLInputElement>('scale');
const download = $<HTMLAnchorElement>('download');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const SAMPLE_URL = './sample-sideways.heic';
/** The preview never needs more pixels than a large, sharp screen can show. */
const PREVIEW_SIDE = 2000;

let photo: Photo | undefined;
let crop: CropState = { cx: 0.5, cy: 0.5, zoom: 1 };
/** Output size the user asked for, as a share of the original crop's pixels. */
let wantedScale = 1;
let source: { name: string; size: number } = { name: '', size: 0 };
let loading: AbortController | undefined;
let printJob = 0;
let printTimer = 0;

if (touchScreen) $('blank-title').textContent = 'Add a photo';

download.addEventListener('click', () => download.href && say(`it’s yours. ${haveAGood()}`));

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
  say('hold on, let me look…');

  try {
    const file = await getFile();
    if (job.signal.aborted) return;
    if (/\.hei[cf]$/i.test(file.name) || /hei[cf]/.test(file.type)) $('busy-text').textContent = 'Developing your HEIC…';
    const opened = await openPhoto(file, job.signal);
    if (job.signal.aborted) return;
    source = { name: file.name, size: file.size };
    show(opened);
    setState('ready', 'Photo cropped to 4:6.');
    say(opened.turn ? 'it was sideways, fixed it' : 'looking sharp!');
    if (!reducedMotion.matches) playTrim();
  } catch (e) {
    if (job.signal.aborted) return;
    photo = undefined;
    if (!(e instanceof PhotoError)) console.error(e);
    const text = e instanceof PhotoError ? e.message : 'Something went wrong opening that photo. Try another one.';
    $('blank-title').textContent = 'That didn’t work';
    $('blank-note').textContent = text;
    setState('error', text);
    say('hmm, not that one');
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
  wantedScale = 1;
  zoomInput.max = String(maxZoom(next.canvas));
  zoomInput.disabled = maxZoom(next.canvas) <= 1;

  for (const layer of layers) drawPreview(layer, next.canvas, PREVIEW_SIDE);

  $('filename').textContent = source.name;
  $('from-pixels').textContent = `${next.original.width} × ${next.original.height}`;
  $('from-format').textContent = `${next.format === 'unknown' ? 'Image' : next.format}, ${formatBytes(source.size)}`;
  $('from-turn').textContent = next.turn === 0 ? 'Upright' : next.turn === 180 ? 'Upside down' : 'Sideways';
  placePhoto();
  schedulePrint(0);
}

/* ------------------------------------------------------------ Cropping */

function placePhoto() {
  if (!photo) return;
  let h = 0;
  for (const layer of layers) h = placeLayer(layer, photo.canvas, crop).height;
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

/** If the button is let go outside the window, the release can get lost. The next plain move ends the drag. */
function onMissedRelease(finish: (e: PointerEvent) => void) {
  window.addEventListener('pointermove', (e) => e.buttons === 0 && finish(e), { capture: true });
}

const endMove = (e: PointerEvent) => {
  if (pointers.delete(e.pointerId) && pointers.size === 0) body.classList.remove('adjusting');
};
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) handle.addEventListener(type, endMove);
onMissedRelease(endMove);

// The browser's own drag and drop would end ours halfway.
$('mat').addEventListener('dragstart', (e) => e.preventDefault());

/* Dragging a corner resizes the crop box over a still photo. Letting go zooms the box back to full size. */
const print = $('print');
const SIDES = ['--top', '--right', '--bottom', '--left'] as const;

const setBox = (top: number, right: number, bottom: number, left: number) =>
  [top, right, bottom, left].forEach((inset, i) => print.style.setProperty(SIDES[i]!, `${inset}px`));

for (const mark of $('corners').querySelectorAll('b')) {
  const corner = { x: Number(mark.dataset.x), y: Number(mark.dataset.y) } as Corner;
  let start: { id: number; x: number; y: number } | undefined;
  let resized: ReturnType<typeof resizeFromCorner> | undefined;

  mark.addEventListener('pointerdown', (e) => {
    if (body.dataset.state !== 'ready' || pointers.size > 0 || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (body.classList.contains('resizing')) return;
    mark.setPointerCapture(e.pointerId);
    start = { id: e.pointerId, x: e.clientX, y: e.clientY };
    print.classList.remove('settling');
    body.classList.add('adjusting', 'resizing');
  });

  mark.addEventListener('pointermove', (e) => {
    if (e.pointerId !== start?.id || !photo) return;
    const { clientWidth: w, clientHeight: h } = print;
    // How far the pointer has gone along the box's diagonal, which keeps the shape at 4:6.
    const along = (corner.x * (e.clientX - start.x) * w + corner.y * (e.clientY - start.y) * h) / (w * w + h * h);
    resized = resizeFromCorner(photo.canvas, crop, corner, 1 + along);
    const dx = (1 - resized.factor) * w;
    const dy = (1 - resized.factor) * h;
    setBox(corner.y < 0 ? dy : 0, corner.x > 0 ? dx : 0, corner.y > 0 ? dy : 0, corner.x < 0 ? dx : 0);
  });

  const finish = (e: PointerEvent) => {
    if (e.pointerId !== start?.id) return;
    start = undefined;
    body.classList.remove('adjusting', 'resizing');
    print.classList.add('settling');
    setBox(0, 0, 0, 0);
    if (resized && e.type !== 'pointercancel') updateCrop(resized.crop);
    resized = undefined;
    setTimeout(() => print.classList.remove('settling'), 320);
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) mark.addEventListener(type, finish);
  onMissedRelease(finish);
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

scaleInput.addEventListener('input', () => {
  wantedScale = Number(scaleInput.value) / 100;
  $('scale-value').textContent = `${scaleInput.value}%`;
  schedulePrint(180);
});

$('turn').addEventListener('click', () => photo && show(turnPhoto(photo)));
$('reset').addEventListener('click', () => {
  if (!photo) return;
  wantedScale = 1;
  updateCrop(autoCrop(photo.canvas));
});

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
    const made = await makePrint(photo, crop, wantedScale);
    if (job !== printJob) return;

    URL.revokeObjectURL(printUrl);
    printUrl = URL.createObjectURL(made.blob);
    download.href = printUrl;
    download.download = printName(source.name);
    download.removeAttribute('aria-disabled');
    download.textContent = 'Download';

    const saved = 1 - made.blob.size / source.size;
    $('size').textContent = formatBytes(made.blob.size);
    $('saving').textContent = saved >= 0.01 ? `${Math.round(saved * 100)}% smaller` : '';
    $('bar').style.transform = `scaleX(${made.blob.size / MAX_BYTES})`;
    $('to-pixels').textContent = `${made.width} × ${made.height}`;

    const { percent } = made;
    scaleInput.value = String(percent);
    $('scale-value').textContent = `${percent}%`;
    $('scale-hint').textContent = made.reduced
      ? `${percent}% is the largest that stays under 2 MB.`
      : made.capped
        ? `${percent}% is the largest for a photo this big.`
        : percent === 100
          ? 'Full size: no pixels lost after the crop.'
          : `${percent}% of the cropped photo’s original size.`;

    const dpi = Math.round(made.width / 4);
    const note = $('note');
    note.hidden = dpi >= 150;
    note.textContent = `This crop is only ${made.width} pixels wide, so it may look soft printed at 4 × 6 inches.`;
  } catch (e) {
    if (job !== printJob) return;
    console.error(e);
    download.textContent = 'Couldn’t save this crop';
    $('status').textContent = 'The crop couldn’t be saved. Move it or choose another photo to try again.';
  }
}

/* -------------------------------------------------------------- Inputs */

fileInput.addEventListener('change', () => {
  loadFile(fileInput.files?.[0]);
  fileInput.value = ''; // so choosing the same file again still works
});

$('sample').addEventListener('click', () => void load(fetchSample, 'Fetching the sample…'));

const manyInput = $<HTMLInputElement>('many');
function openMany(files: File[]) {
  // One photo doesn't need the multiple page. The editor here can do more with it.
  if (files.length <= 1) return loadFile(files[0]);
  say('on it, one second…');
  void sendToMultiple(files);
}
manyInput.addEventListener('change', () => {
  openMany([...(manyInput.files ?? [])]);
  manyInput.value = '';
});

manyInput.addEventListener('cancel', () => body.dataset.state === 'empty' && say('no rush, take your time'));

acceptDrops(openMany);

// Photos left behind by an interrupted move should not stay in storage.
void clearHandoff();
// The browser may show this page again from memory, still saying "on it".
window.addEventListener('pageshow', (e) => e.persisted && body.dataset.state === 'empty' && say('hello, strange visitor'));
