import { downloadZip } from 'client-zip';
import { $, acceptDrops, drawPreview, formatBytes, haveAGood, placeLayer, reducedMotion, say, touchScreen } from './shared';
import { autoCrop, clampCrop, maxZoom, type CropState, type Size } from './crop';
import { openPhoto, PhotoError, turnCanvas, turnPhoto, type Photo } from './decode';
import { createEditor } from './editor';
import { makePrint, toJpeg } from './encode';
import { receiveFiles } from './handoff';
import { printName, uniqueNames } from './names';

/**
 * Full-size pixels for dozens of photos would not fit in memory (each takes about 50 MB), so only
 * one is open at a time. Each photo keeps its file, a compressed preview and the finished JPEG.
 */
interface Item {
  name: string;
  file: Blob;
  /** Upright size of the original, known once it has been opened. */
  original?: Size;
  /** Shape of the opened photo after any turns. Crops are measured against it. */
  shape?: Size;
  crop: CropState;
  /** Output size asked for, as a share of the crop's own pixels. */
  scale: number;
  quarterTurns: number;
  /** What the editor shows, and how many turns it already includes. */
  preview?: { image: Blob; turns: number };
  /** Goes up with every change, so a print made from old settings is thrown away. */
  version: number;
  printed: number;
  print?: { blob: Blob; url: string; width: number; height: number; percent: number };
  problem?: string;
  thumb: HTMLButtonElement;
  thumbCanvas: HTMLCanvasElement;
  abort: AbortController;
}

const PREVIEW_SIDE = 1600;
const THUMB_SIDE = 200;
const MAX_PHOTOS = 100;

const body = document.body;
const print = $('print');
const zoomInput = $<HTMLInputElement>('zoom');
const scaleInput = $<HTMLInputElement>('scale');
const zipButton = $<HTMLButtonElement>('zip');
const save = $<HTMLAnchorElement>('save');
const picker = $<HTMLInputElement>('files');
const moveButton = $('move');

let items: Item[] = [];
let current: Item | undefined;
let working = false;
let zipping = false;

if (touchScreen) $('blank-title').textContent = 'Add your photos';

const isDone = (item: Item) => item.problem !== undefined || item.printed === item.version;
const goHome = (hash = '') => location.replace(`./${hash}`);

/** What the controls change: the photo on the mat, or every photo. */
const forAll = () => items.length > 1 && $('scope').querySelector<HTMLInputElement>('input:checked')!.value === 'all';
const targets = () => (forAll() ? items : current ? [current] : []).filter((i) => i.problem === undefined);

/* ------------------------------------------------------ Adding, removing */

function add(files: File[]) {
  const room = MAX_PHOTOS - items.length;
  if (files.length > room) $('status').textContent = `Only ${MAX_PHOTOS} photos fit at once, so some were left out.`;
  const fresh = files.slice(0, room).map(createItem);
  if (fresh.length === 0) return;
  items.push(...fresh);
  $('strip').append(...fresh.map((i) => i.thumb.parentElement!));
  say('on it, one second…');
  body.dataset.state = 'ready';
  if (current) refresh();
  else void select(fresh[0]!);
  void work();
}

function createItem(file: File): Item {
  const thumb = document.createElement('button');
  const thumbCanvas = document.createElement('canvas');
  thumb.type = 'button';
  thumb.className = 'thumb busy';
  thumb.ariaLabel = file.name;
  thumb.append(thumbCanvas);
  document.createElement('li').append(thumb);
  const item: Item = {
    name: file.name, file, thumb, thumbCanvas, abort: new AbortController(),
    crop: { cx: 0.5, cy: 0.5, zoom: 1 }, scale: 1, quarterTurns: 0, version: 1, printed: 0,
  };
  thumb.addEventListener('click', () => void select(item));
  return item;
}

function remove(gone: Item[]) {
  const index = current ? items.indexOf(current) : 0;
  for (const item of gone) {
    item.abort.abort();
    if (item.print) URL.revokeObjectURL(item.print.url);
    item.thumb.parentElement!.remove();
  }
  items = items.filter((i) => !gone.includes(i));
  // An empty table is a dead end. The home page offers one photo or many.
  if (items.length === 0) return goHome('#again');
  if (current && !items.includes(current)) void select(items[Math.min(index, items.length - 1)]!);
  else refresh();
}

/* ----------------------------------------------------- One at a time */

const editor = createEditor(
  (crop) => {
    if (!current) return;
    current.crop = crop;
    placeThumb(current);
    changed([current]);
  },
  { active: () => items.length > 1 && moveButton.ariaPressed !== 'true', go: (direction) => step(direction) },
);

let showing = 0;

/** Puts a photo on the mat. `direction` is the side it slides in from. */
async function select(item: Item, direction = 0) {
  const job = ++showing;
  direction ||= current ? Math.sign(items.indexOf(item) - items.indexOf(current)) : 0;
  current = item;
  for (const i of items) i.thumb.removeAttribute('aria-current');
  item.thumb.setAttribute('aria-current', 'true');
  item.thumb.parentElement!.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  refresh();

  const image = await openPreview(item);
  if (job !== showing) return;
  if (image && item.shape) editor.show(image, item.shape, item.crop);
  else editor.hide();
  refresh();
  if (direction && !reducedMotion.matches) {
    print.animate([{ transform: `translateX(${direction * 70}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], {
      duration: 240,
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    });
  }
  $('status').textContent = `Photo ${items.indexOf(item) + 1} of ${items.length}, ${item.name}`;
}

async function openPreview(item: Item): Promise<HTMLCanvasElement | undefined> {
  if (!item.preview) return undefined;
  const { image, turns } = item.preview;
  const bitmap = await createImageBitmap(image);
  let canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  for (let i = turns; i % 4 !== item.quarterTurns; i++) canvas = turnCanvas(canvas);
  return canvas;
}

function step(direction: 1 | -1) {
  const next = current && items[items.indexOf(current) + direction];
  if (next) void select(next, direction);
}

$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));

// Arrow keys change photos, unless something that uses them itself has the focus.
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (e.target instanceof HTMLInputElement || e.target === $('handle')) return;
  if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
});

function setMoving(on: boolean) {
  moveButton.ariaPressed = String(on);
  moveButton.textContent = on ? 'Done' : 'Move crop';
  $('swipe-hint').textContent = on ? 'Drag the photo to move it' : 'Swipe for the next photo';
  body.classList.toggle('swiping-on', !on);
}
moveButton.addEventListener('click', () => setMoving(moveButton.ariaPressed !== 'true'));
setMoving(false);

/* ------------------------------------------------------------- Working */

/** Goes through every photo that needs a new print, one at a time, starting with the one on the mat. */
async function work() {
  if (working) return;
  working = true;
  for (let item; (item = current && !isDone(current) ? current : items.find((i) => !isDone(i))); ) {
    try {
      await process(item, item.version);
    } catch (e) {
      if (item.abort.signal.aborted) continue;
      if (!(e instanceof PhotoError)) console.error(e);
      item.problem = e instanceof PhotoError ? e.message : 'This photo couldn’t be saved.';
      if (item === current) editor.hide();
    }
    refresh();
  }
  working = false;
  if (items.some((i) => i.print)) say('looking sharp!');
  else if (items.length) say('hmm, none of those worked');
}

async function process(item: Item, version: number) {
  const { signal } = item.abort;
  let photo: Photo = await openPhoto(item.file, signal);
  if (!item.original) {
    item.original = photo.original;
    // Decoding a HEIC takes seconds. A near-perfect JPEG copy makes every later change quick.
    if (photo.slow) item.file = await toJpeg(photo.canvas, 0.96);
  }
  // The JPEG copy may be smaller than the original, which matters for the percentages.
  photo = { ...photo, original: item.original };
  const turns = item.quarterTurns;
  for (let i = 0; i < turns; i++) photo = turnPhoto(photo);

  if (!item.shape) {
    item.shape = { width: photo.canvas.width, height: photo.canvas.height };
    item.crop = clampCrop(item.shape, { ...autoCrop(item.shape), zoom: item.crop.zoom });
  }
  if (!item.preview) {
    const small = document.createElement('canvas');
    drawPreview(small, photo.canvas, PREVIEW_SIDE);
    const image = await toJpeg(small, 0.9);
    signal.throwIfAborted();
    item.preview = { image, turns };
    drawPreview(item.thumbCanvas, small, THUMB_SIDE);
    // If the photo was turned while this was being made, catch the thumbnail up.
    for (let i = turns; i % 4 !== item.quarterTurns; i++) turnThumb(item);
    placeThumb(item);
    if (item === current) void select(item);
  }
  if (version !== item.version) return;

  const { blob, width, height, percent } = await makePrint(photo, item.crop, item.scale);
  if (version !== item.version || signal.aborted) return;
  if (item.print) URL.revokeObjectURL(item.print.url);
  item.print = { blob, url: URL.createObjectURL(blob), width, height, percent };
  item.printed = version;
}

/** Marks photos as needing a new print. Waits a moment, so dragging doesn't start dozens of them. */
let timer = 0;
function changed(some: Item[]) {
  for (const item of some) item.version++;
  refresh();
  clearTimeout(timer);
  timer = window.setTimeout(() => void work(), 300);
}

/* ------------------------------------------------------------ Changing */

function placeThumb(item: Item) {
  if (item.shape) placeLayer(item.thumbCanvas, item.shape, item.crop);
}

function turnThumb(item: Item) {
  drawPreview(item.thumbCanvas, turnCanvas(item.thumbCanvas), THUMB_SIDE);
}

/** Changes crops without going through the editor, then brings the editor up to date. */
function recrop(some: Item[], next: (shape: Size, crop: CropState) => CropState) {
  for (const item of some) {
    if (!item.shape) continue;
    item.crop = clampCrop(item.shape, next(item.shape, item.crop));
    placeThumb(item);
  }
  if (current?.shape && some.includes(current)) editor.sync(current.crop);
}

function turn(some: Item[], times = 1) {
  for (const item of some) {
    for (let i = 0; i < times; i++) {
      item.quarterTurns = (item.quarterTurns + 1) % 4;
      if (!item.shape) continue;
      item.shape = { width: item.shape.height, height: item.shape.width };
      item.crop = autoCrop(item.shape);
      turnThumb(item);
    }
    placeThumb(item);
  }
  if (current && some.includes(current)) void select(current);
  changed(some);
}

zoomInput.addEventListener('input', () => {
  const zoom = Number(zoomInput.value);
  const some = targets();
  for (const item of some) if (!item.shape) item.crop.zoom = zoom;
  recrop(some, (_, crop) => ({ ...crop, zoom }));
  editor.flashAdjusting();
  changed(some);
});

scaleInput.addEventListener('input', () => {
  const some = targets();
  for (const item of some) item.scale = Number(scaleInput.value) / 100;
  changed(some);
});

$('turn').addEventListener('click', () => turn(targets()));

$('reset').addEventListener('click', () => {
  const some = targets();
  for (const item of some) {
    item.scale = 1;
    item.crop.zoom = 1;
    if (item.quarterTurns) turn([item], 4 - item.quarterTurns);
  }
  recrop(some, autoCrop);
  changed(some);
});

$('remove').addEventListener('click', () => remove(forAll() ? items : current ? [current] : []));
$('scope').addEventListener('change', () => refresh());

/* --------------------------------------------------------------- Panel */

function refresh() {
  const usable = items.filter((i) => i.problem === undefined);
  const ready = usable.filter(isDone);
  const failed = items.length - usable.length;
  const allReady = ready.length === usable.length;
  body.classList.toggle('solo', items.length === 1);

  $('count').textContent =
    usable.length === 0
      ? 'Nothing to download'
      : allReady
        ? `${ready.length} ${ready.length === 1 ? 'photo' : 'photos'} ready`
        : `${ready.length} of ${usable.length} ready`;
  const total = formatBytes(ready.reduce((sum, i) => sum + i.print!.blob.size, 0));
  $('total').textContent = failed ? `${total} in total, ${failed} couldn’t be opened` : `${total} in total`;
  $('bar').style.transform = `scaleX(${usable.length ? ready.length / usable.length : 0})`;

  for (const item of items) {
    item.thumb.classList.toggle('busy', !isDone(item));
    item.thumb.classList.toggle('failed', item.problem !== undefined);
  }

  // With one photo, "all" and a ZIP make no sense.
  const single = usable.length === 1;
  if (!zipping) zipButton.textContent = single ? 'Download' : 'Download all (ZIP)';
  zipButton.disabled = zipping || !allReady || ready.length === 0;
  if (current) refreshCurrent(current);
}

function refreshCurrent(item: Item) {
  const index = items.indexOf(item);
  const fresh = isDone(item) ? item.print : undefined;
  $('position').textContent = `Photo ${index + 1} of ${items.length}`;
  $('name').textContent = item.name;
  $('meta').textContent = item.problem
    ? 'Can’t be opened'
    : fresh
      ? `${formatBytes(fresh.blob.size)}, ${fresh.width} × ${fresh.height}${fresh.percent < 100 ? ` (${fresh.percent}%)` : ''}`
      : 'Trimming…';
  $<HTMLButtonElement>('prev').disabled = index <= 0;
  $<HTMLButtonElement>('next').disabled = index >= items.length - 1;

  print.dataset.item = item.problem ? 'failed' : item.preview ? 'photo' : 'waiting';
  $('notice').textContent = item.problem ?? 'Trimming…';

  if (fresh) {
    save.href = fresh.url;
    save.download = printName(item.name);
    save.removeAttribute('aria-disabled');
  } else {
    save.removeAttribute('href');
    save.ariaDisabled = 'true';
  }

  const all = forAll();
  const nothing = targets().length === 0;
  zoomInput.max = String(all || !item.shape ? 4 : maxZoom(item.shape));
  zoomInput.value = String(item.crop.zoom);
  zoomInput.disabled = nothing || (!all && Number(zoomInput.max) <= 1);
  const percent = fresh?.percent ?? Math.round(item.scale * 100);
  scaleInput.value = String(percent);
  scaleInput.disabled = nothing;
  $('scale-value').textContent = `${percent}%`;
  $('turn').textContent = all ? 'Rotate all' : 'Rotate';
  $('reset').textContent = all ? 'Reset all' : 'Reset';
  $('remove').textContent = all ? 'Remove all' : 'Remove';
  for (const id of ['turn', 'reset']) $<HTMLButtonElement>(id).disabled = nothing;
}

/* -------------------------------------------------------------- Saving */

const saved = () => say(`it’s yours. ${haveAGood()}`);
save.addEventListener('click', saved);

function download(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

zipButton.addEventListener('click', async () => {
  const ready = items.filter((i) => i.problem === undefined && i.print && isDone(i));
  if (ready.length === 1) {
    download(ready[0]!.print!.url, printName(ready[0]!.name));
    return saved();
  }
  const names = uniqueNames(ready.map((i) => printName(i.name)));
  zipping = true;
  zipButton.textContent = 'Zipping…';
  refresh();
  try {
    const zip = await downloadZip(ready.map((i, n) => ({ input: i.print!.blob, name: names[n]!, lastModified: new Date() }))).blob();
    const url = URL.createObjectURL(zip);
    download(url, 'photos-4x6.zip');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    say(`all yours. ${haveAGood()}`);
  } catch (e) {
    console.error(e);
    $('status').textContent = 'The ZIP couldn’t be made.';
    say('zip failed, try them one by one');
  } finally {
    zipping = false;
    refresh();
  }
});

/* -------------------------------------------------------------- Inputs */

picker.addEventListener('change', () => {
  add([...(picker.files ?? [])]);
  picker.value = '';
});
picker.addEventListener('cancel', () => items.length === 0 && goHome());
acceptDrops(add);

void receiveFiles().then((files) => {
  if (files.length) add(files);
  else if (location.hash === '#again') say('please pick them once more');
  // Opened directly, or reloaded: there is nothing to show, and the home page can do everything.
  else if (items.length === 0) goHome();
});

// Nothing is saved anywhere, so warn before finished work is lost.
window.addEventListener('beforeunload', (e) => {
  if (working && items.length > 1) e.preventDefault();
});
