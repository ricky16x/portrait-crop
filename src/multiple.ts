import { downloadZip } from 'client-zip';
import { $, acceptDrops, drawPreview, formatBytes, haveAGood, placeLayer, say, touchScreen } from './shared';
import { autoCrop, clampCrop, type CropState, type Size } from './crop';
import { openPhoto, PhotoError, turnPhoto, type Photo } from './decode';
import { receiveFiles } from './handoff';
import { makePrint, toJpeg } from './encode';
import { printName, uniqueNames } from './names';

/**
 * Full-size pixels for dozens of photos would not fit in memory (each takes about 50 MB), so only
 * one is open at a time. Each tile keeps its file, a small preview and the finished JPEG.
 */
interface Item {
  name: string;
  file: Blob;
  /** Upright size of the original, known once it has been opened. */
  original?: Size;
  /** Size of the opened photo after any turns. Crops are measured against its shape. */
  shape?: Size;
  crop: CropState;
  quarterTurns: number;
  /** Goes up with every change, so a print made from old settings is thrown away. */
  version: number;
  printed: number;
  print?: Blob;
  url?: string;
  failed: boolean;
  tile: HTMLLIElement;
  canvas: HTMLCanvasElement;
  abort: AbortController;
}

const PREVIEW_SIDE = 800;
const MAX_PHOTOS = 100;

const body = document.body;
const zoomInput = $<HTMLInputElement>('zoom');
const scaleInput = $<HTMLInputElement>('scale');
const zipButton = $<HTMLButtonElement>('zip');
const picker = $<HTMLInputElement>('files');

let items: Item[] = [];
let wantedScale = 1;
let working = false;
let zipping = false;

if (touchScreen) $('blank-title').textContent = 'Add your photos';

const part = <T extends HTMLElement>(item: Item, selector: string) => item.tile.querySelector<T>(selector)!;
const isDone = (item: Item) => item.failed || item.printed === item.version;

/* -------------------------------------------------------------- Adding */

function add(files: File[]) {
  const room = MAX_PHOTOS - items.length;
  if (files.length > room) $('status').textContent = `Only ${MAX_PHOTOS} photos fit at once, so some were left out.`;
  const fresh = files.slice(0, room).map(createItem);
  items.push(...fresh);
  $('tiles').append(...fresh.map((i) => i.tile));
  if (fresh.length) say('on it, one second…');
  refresh();
  void work();
}

function createItem(file: File): Item {
  const tile = $<HTMLTemplateElement>('tile').content.firstElementChild!.cloneNode(true) as HTMLLIElement;
  const item: Item = {
    name: file.name, file, tile, canvas: tile.querySelector('canvas')!, abort: new AbortController(),
    crop: { cx: 0.5, cy: 0.5, zoom: 1 }, quarterTurns: 0, version: 1, printed: 0, failed: false,
  };
  part(item, '.tile-name').textContent = file.name;
  part(item, '.tile-state').textContent = 'Waiting';
  part(item, '.frame').ariaLabel = `${file.name}. Arrow keys move the crop.`;
  for (const tool of tile.querySelectorAll<HTMLElement>('[data-do]')) tool.ariaLabel = `${tool.title} ${file.name}`;
  part(item, '[data-do=save]').ariaDisabled = 'true';
  part(item, '[data-do=turn]').addEventListener('click', () => turn(item));
  part(item, '[data-do=save]').addEventListener('click', () => item.url && say(`it’s yours. ${haveAGood()}`));
  part(item, '[data-do=remove]').addEventListener('click', () => remove(item));
  letMove(item);
  return item;
}

function remove(item: Item) {
  item.abort.abort();
  if (item.url) URL.revokeObjectURL(item.url);
  item.tile.remove();
  items = items.filter((i) => i !== item);
  if (items.length === 0) say('hello again, strange visitor');
  refresh();
}

/* ------------------------------------------------------------- Working */

/** Goes through every photo that needs a new print, one at a time. */
async function work() {
  if (working) return;
  working = true;
  for (let item; (item = items.find((i) => !isDone(i))); ) {
    const { version } = item;
    part(item, '.tile-state').textContent = item.printed ? 'Updating…' : 'Trimming…';
    try {
      await process(item, version);
    } catch (e) {
      if (item.abort.signal.aborted) continue;
      if (!(e instanceof PhotoError)) console.error(e);
      item.failed = true;
      item.tile.classList.add('failed');
      part(item, '.tile-state').textContent = e instanceof PhotoError ? e.message : 'This photo couldn’t be saved.';
    }
    refresh();
  }
  working = false;
  if (items.some((i) => i.print)) say('looking sharp!');
  else if (items.length) say('hmm, none of those worked');
}

async function process(item: Item, version: number) {
  let photo: Photo = await openPhoto(item.file, item.abort.signal);
  if (!item.original) {
    item.original = photo.original;
    item.shape = { width: photo.canvas.width, height: photo.canvas.height };
    item.crop = clampCrop(item.shape, { ...autoCrop(item.shape), zoom: Number(zoomInput.value) });
    // Decoding a HEIC takes seconds. A near-perfect JPEG copy makes every later change quick.
    if (photo.slow) item.file = await toJpeg(photo.canvas, 0.96);
  }
  // The JPEG copy may be smaller than the original, which matters for the percentages.
  photo = { ...photo, original: item.original };
  // Turns asked for while this was loading are handled by the next pass.
  for (let i = 0; i < item.quarterTurns; i++) photo = turnPhoto(photo);
  if (version !== item.version && item.printed) return;

  const shape = { width: photo.canvas.width, height: photo.canvas.height };
  if (shape.width !== item.shape!.width) item.crop = autoCrop(shape);
  item.shape = shape;
  drawPreview(item.canvas, photo.canvas, PREVIEW_SIDE);
  item.tile.classList.add('has-photo');
  place(item);

  const print = await makePrint(photo, item.crop, wantedScale);
  if (version !== item.version || item.abort.signal.aborted) return;

  if (item.url) URL.revokeObjectURL(item.url);
  item.print = print.blob;
  item.url = URL.createObjectURL(print.blob);
  item.printed = version;
  const save = part<HTMLAnchorElement>(item, '[data-do=save]');
  save.href = item.url;
  save.download = printName(item.name);
  save.removeAttribute('aria-disabled');
  part(item, '.tile-state').textContent = '';
  part(item, '.tile-meta').textContent = `${formatBytes(print.blob.size)}, ${print.width} × ${print.height}${print.percent < 100 ? ` (${print.percent}%)` : ''}`;
}

/** Marks photos as needing a new print. Waits a moment, so dragging doesn't start dozens of them. */
let timer = 0;
function changed(some: Item[]) {
  for (const item of some) {
    if (item.failed) continue;
    item.version++;
    part(item, '[data-do=save]').ariaDisabled = 'true';
  }
  refresh();
  clearTimeout(timer);
  timer = window.setTimeout(() => void work(), 300);
}

/* ------------------------------------------------------------ Changing */

function place(item: Item) {
  if (!item.shape) return;
  const { height } = placeLayer(item.canvas, item.shape, item.crop);
  // If the photo can move up and down, a swipe moves it. Otherwise the swipe scrolls the page.
  part(item, '.frame').classList.toggle('free', height > 100.5);
}

function recrop(item: Item, change: Partial<CropState>) {
  if (!item.shape) return;
  item.crop = clampCrop(item.shape, { ...item.crop, ...change });
  place(item);
}

function turn(item: Item) {
  item.quarterTurns = (item.quarterTurns + 1) % 4;
  if (item.shape) {
    // Turn the preview straight away; the print follows.
    const upright = turnPhoto({ canvas: item.canvas, original: item.shape, format: 'unknown', turn: 0, slow: false });
    item.shape = { width: item.shape.height, height: item.shape.width };
    item.crop = autoCrop(item.shape);
    drawPreview(item.canvas, upright.canvas, PREVIEW_SIDE);
    place(item);
  }
  changed([item]);
}

function letMove(item: Item) {
  const frame = part(item, '.frame');
  let last: { id: number; x: number; y: number } | undefined;

  const move = (dx: number, dy: number) => {
    const { width, height } = item.canvas.getBoundingClientRect();
    recrop(item, { cx: item.crop.cx - dx / width, cy: item.crop.cy - dy / height });
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== last?.id) return;
    last = undefined;
    frame.classList.remove('moving');
    changed([item]);
  };

  frame.addEventListener('dragstart', (e) => e.preventDefault());
  frame.addEventListener('pointerdown', (e) => {
    if (!item.shape || item.failed || last || (e.pointerType === 'mouse' && e.button !== 0)) return;
    frame.setPointerCapture(e.pointerId);
    last = { id: e.pointerId, x: e.clientX, y: e.clientY };
    frame.classList.add('moving');
  });
  frame.addEventListener('pointermove', (e) => {
    if (e.pointerId !== last?.id) return;
    if (e.buttons === 0) return end(e);
    move(e.clientX - last.x, e.clientY - last.y);
    last = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) frame.addEventListener(type, end);

  frame.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
    if (!step || !item.shape) return;
    e.preventDefault();
    move(step[0]!, step[1]!);
    changed([item]);
  });
}

zoomInput.addEventListener('input', () => {
  for (const item of items) recrop(item, { zoom: Number(zoomInput.value) });
  changed(items);
});

scaleInput.addEventListener('input', () => {
  wantedScale = Number(scaleInput.value) / 100;
  $('scale-value').textContent = `${scaleInput.value}%`;
  changed(items);
});

$('turn').addEventListener('click', () => items.filter((i) => !i.failed).forEach(turn));

$('reset').addEventListener('click', () => {
  zoomInput.value = '1';
  scaleInput.value = '100';
  $('scale-value').textContent = '100%';
  wantedScale = 1;
  for (const item of items) {
    while (item.quarterTurns) turn(item);
    if (item.shape) recrop(item, autoCrop(item.shape));
  }
  changed(items);
});

$('clear').addEventListener('click', () => [...items].forEach(remove));

/* -------------------------------------------------------------- Saving */

function refresh() {
  body.dataset.state = items.length ? 'ready' : 'empty';
  const usable = items.filter((i) => !i.failed);
  const ready = usable.filter(isDone);
  const failed = items.length - usable.length;
  const allReady = ready.length === usable.length;

  $('count').textContent =
    usable.length === 0
      ? 'Nothing to download'
      : allReady
        ? `${ready.length} ${ready.length === 1 ? 'photo' : 'photos'} ready`
        : `${ready.length} of ${usable.length} ready`;
  const total = formatBytes(ready.reduce((sum, i) => sum + i.print!.size, 0));
  $('total').textContent = failed ? `${total} in total, ${failed} couldn’t be opened` : `${total} in total`;
  $('bar').style.transform = `scaleX(${usable.length ? ready.length / usable.length : 0})`;
  // With one photo left, "all" and a ZIP make no sense.
  const single = usable.length === 1;
  $('change').textContent = single ? 'Change this photo' : 'Change all photos';
  $('turn').textContent = single ? 'Rotate' : 'Rotate all';
  $('reset').textContent = single ? 'Reset' : 'Reset all';
  if (!zipping) zipButton.textContent = single ? 'Download' : 'Download all (ZIP)';
  zipButton.disabled = zipping || !allReady || ready.length === 0;
}

zipButton.addEventListener('click', async () => {
  const ready = items.filter((i) => i.print && isDone(i) && !i.failed);
  if (ready.length === 1) {
    part(ready[0]!, '[data-do=save]').click();
    return;
  }
  const names = uniqueNames(ready.map((i) => printName(i.name)));
  zipping = true;
  zipButton.textContent = 'Zipping…';
  refresh();
  try {
    const zip = await downloadZip(ready.map((i, n) => ({ input: i.print!, name: names[n]!, lastModified: new Date() }))).blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(zip);
    link.download = 'photos-4x6.zip';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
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

picker.addEventListener('change', () => {
  add([...(picker.files ?? [])]);
  picker.value = '';
});
const goHome = () => location.replace('./');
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
