import { $, drawPreview, placeLayer } from './shared';
import { clampCrop, resizeFromCorner, type Corner, type CropState, type Size } from './crop';

/** The preview never needs more pixels than a large, sharp screen can show. */
const PREVIEW_SIDE = 2000;
/** How far a finger has to travel to change photos, in pixels. */
const SWIPE_DISTANCE = 45;

interface Swipe {
  /** Whether one finger changes photos right now, instead of moving the crop. */
  active: () => boolean;
  go: (direction: 1 | -1) => void;
}

/**
 * The print on the mat: drag to move, pull a corner or pinch to resize, arrow keys and + and - to nudge.
 * It only knows about the crop. The page decides what to do when it changes.
 */
export function createEditor(onChange: (crop: CropState) => void, swipe?: Swipe) {
  const body = document.body;
  const print = $('print');
  const handle = $('handle');
  const layers = [$<HTMLCanvasElement>('photo'), $<HTMLCanvasElement>('offcut')];

  let shape: Size | undefined;
  let crop: CropState = { cx: 0.5, cy: 0.5, zoom: 1 };

  const ready = () => shape !== undefined && body.dataset.state === 'ready';

  function place() {
    if (!shape) return;
    let height = 0;
    for (const layer of layers) height = placeLayer(layer, shape, crop).height;
    handle.classList.toggle('sideways-only', height < 100.5);
  }

  /** Changes the crop and tells the page. */
  function set(change: Partial<CropState>) {
    if (!shape) return;
    crop = clampCrop(shape, { ...crop, ...change });
    place();
    onChange(crop);
  }

  /** Moves by screen pixels: the photo follows the finger. */
  function moveBy(dx: number, dy: number) {
    const { width, height } = layers[0]!.getBoundingClientRect();
    set({ cx: crop.cx - dx / width, cy: crop.cy - dy / height });
  }

  const pointers = new Map<number, { x: number; y: number }>();
  let swiping: { x: number; dx: number } | undefined;

  /** Puts the print back and returns how far it was swiped. */
  function stopSwiping(): number {
    const dx = swiping?.dx ?? 0;
    swiping = undefined;
    print.style.translate = '';
    return dx;
  }

  const spread = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  handle.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // A photo that is damaged or still opening can't be cropped, but it can be swiped past.
    const swipes = e.pointerType === 'touch' && pointers.size === 0 && swipe?.active();
    if (!ready() && !swipes) return;
    handle.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (swipes) {
      swiping = { x: e.clientX, dx: 0 };
      return;
    }
    stopSwiping(); // a second finger means a pinch
    body.classList.add('adjusting');
  });

  handle.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    if (swiping) {
      swiping.dx = e.clientX - swiping.x;
      print.style.translate = `${swiping.dx}px`;
      return;
    }
    const before = spread();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const share = 1 / pointers.size;
    moveBy((e.clientX - last.x) * share, (e.clientY - last.y) * share);
    if (before > 0) set({ zoom: (crop.zoom * spread()) / before });
  });

  /** If the button is let go outside the window, the release can get lost. The next plain move ends the drag. */
  function onMissedRelease(finish: (e: PointerEvent) => void) {
    window.addEventListener('pointermove', (e) => e.buttons === 0 && finish(e), { capture: true });
  }

  const endMove = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    const moved = stopSwiping();
    if (e.type === 'pointerup' && Math.abs(moved) > SWIPE_DISTANCE) swipe?.go(moved < 0 ? 1 : -1);
    if (pointers.size === 0) body.classList.remove('adjusting');
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) handle.addEventListener(type, endMove);
  onMissedRelease(endMove);

  // The browser's own drag and drop would end ours halfway.
  $('mat').addEventListener('dragstart', (e) => e.preventDefault());

  /* Dragging a corner resizes the crop box over a still photo. Letting go zooms the box back to full size. */
  const SIDES = ['--top', '--right', '--bottom', '--left'] as const;

  const setBox = (top: number, right: number, bottom: number, left: number) =>
    [top, right, bottom, left].forEach((inset, i) => print.style.setProperty(SIDES[i]!, `${inset}px`));

  for (const mark of $('corners').querySelectorAll('b')) {
    const corner = { x: Number(mark.dataset.x), y: Number(mark.dataset.y) } as Corner;
    let start: { id: number; x: number; y: number } | undefined;
    let resized: ReturnType<typeof resizeFromCorner> | undefined;

    mark.addEventListener('pointerdown', (e) => {
      if (!ready() || pointers.size > 0 || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (body.classList.contains('resizing')) return;
      mark.setPointerCapture(e.pointerId);
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
      print.classList.remove('settling');
      body.classList.add('adjusting', 'resizing');
    });

    mark.addEventListener('pointermove', (e) => {
      if (e.pointerId !== start?.id || !shape) return;
      const { clientWidth: w, clientHeight: h } = print;
      // How far the pointer has gone along the box's diagonal, which keeps the shape at 4:6.
      const along = (corner.x * (e.clientX - start.x) * w + corner.y * (e.clientY - start.y) * h) / (w * w + h * h);
      resized = resizeFromCorner(shape, crop, corner, 1 + along);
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
      if (resized && e.type !== 'pointercancel') set(resized.crop);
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
      '+': () => set({ zoom: crop.zoom * 1.1 }),
      '=': () => set({ zoom: crop.zoom * 1.1 }),
      '-': () => set({ zoom: crop.zoom / 1.1 }),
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
      if (!e.ctrlKey || !shape) return;
      e.preventDefault();
      set({ zoom: crop.zoom * Math.exp(-e.deltaY / 100) });
      flashAdjusting();
    },
    { passive: false },
  );

  $('offcut').addEventListener('animationend', () => body.classList.remove('trimming'));

  return {
    /** Shows a photo. `of` is the full photo's shape, which the crop is measured against. */
    show(photo: HTMLCanvasElement, of: Size, at: CropState) {
      for (const layer of layers) drawPreview(layer, photo, PREVIEW_SIDE);
      shape = { width: of.width, height: of.height };
      crop = at;
      handle.tabIndex = 0;
      place();
    },
    hide() {
      shape = undefined;
      handle.tabIndex = -1;
    },
    set,
    /** Moves the preview to a crop the page already knows about. */
    sync(at: CropState) {
      crop = at;
      place();
    },
    flashAdjusting,
    /** The whole photo lands on the mat, then the part outside 4:6 is trimmed away. */
    playTrim() {
      body.classList.remove('trimming');
      void print.offsetWidth;
      body.classList.add('trimming');
    },
  };
}
