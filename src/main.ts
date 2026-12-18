import { $, acceptDrops, formatBytes, haveAGood, reducedMotion, say, touchScreen } from './shared';
import { autoCrop, maxZoom, type CropState } from './crop';
import { openPhoto, PhotoError, turnPhoto, type Photo } from './decode';
import { createEditor } from './editor';
import { makePrint, MAX_BYTES } from './encode';
import { clearHandoff, sendToMultiple } from './handoff';
import { printName } from './names';

const body = document.body;
const fileInput = $<HTMLInputElement>('file');
const zoomInput = $<HTMLInputElement>('zoom');
const scaleInput = $<HTMLInputElement>('scale');
const download = $<HTMLAnchorElement>('download');

const SAMPLE_URL = './sample-sideways.heic';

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
    if (!reducedMotion.matches) editor.playTrim();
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

  editor.show(next.canvas, next.canvas, crop);
  zoomInput.value = String(crop.zoom);

  $('filename').textContent = source.name;
  $('from-pixels').textContent = `${next.original.width} × ${next.original.height}`;
  $('from-format').textContent = `${next.format === 'unknown' ? 'Image' : next.format}, ${formatBytes(source.size)}`;
  $('from-turn').textContent = next.turn === 0 ? 'Upright' : next.turn === 180 ? 'Upside down' : 'Sideways';
  schedulePrint(0);
}

/* ------------------------------------------------------------ Cropping */

const editor = createEditor((next) => {
  crop = next;
  zoomInput.value = String(crop.zoom);
  schedulePrint(180);
});

zoomInput.addEventListener('input', () => {
  editor.set({ zoom: Number(zoomInput.value) });
  editor.flashAdjusting();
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
  editor.set(autoCrop(photo.canvas));
});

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

if (location.hash === '#again') {
  say('hello again, strange visitor');
  history.replaceState(null, '', location.pathname);
}

// Photos left behind by an interrupted move should not stay in storage.
void clearHandoff();
// The browser may show this page again from memory, still saying "on it".
window.addEventListener('pageshow', (e) => e.persisted && body.dataset.state === 'empty' && say('hello, strange visitor'));
