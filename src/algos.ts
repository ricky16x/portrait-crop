import katex from 'katex';
import 'katex/dist/katex.min.css';
import { quantise, SAMPLE_BLOCK, transform } from './dct';

const README = 'https://github.com/ricky16x/portrait-crop#compression';

/* ------------------------------------------------------------ Formulas */

const formula = (tex: string) => `<div class="formula">${katex.renderToString(tex, { displayMode: true })}</div>`;

/** The rounding step, as in quantise() in dct.ts. */
const ROUNDING_MATH = String.raw`\text{kept} = \operatorname{round}\!\left( \frac{F}{Q} \right)`;

/** The next size to try, as in compressUnder() in encode.ts. */
const SEARCH_MATH = String.raw`\text{new width} = \text{width} \times \sqrt{\frac{2\,\text{MB}}{\text{file size}}}`;

const symbol = (tex: string) => katex.renderToString(tex);

/* ------------------------------------------------------------ Drawings */

const svg = (height: number, label: string, content: string) =>
  `<svg viewBox="0 0 340 ${height}" role="img" aria-label="${label}">${content}</svg>`;

const text = (x: number, y: number, value: string, kind = '') => `<text x="${x}" y="${y}" class="${kind}">${value}</text>`;

const arrow = (x: number, y: number) => `<path class="arrow" d="M${x} ${y}h16m-5-5 5 5-5 5" />`;

/** One 8 × 8 block going through JPEG. The squares come from the real calculation, not a sketch. */
function blockDrawing(): string {
  const frequencies = transform(SAMPLE_BLOCK);
  const rounded = quantise(frequencies, 85);
  const kept = rounded.filter(Boolean).length;
  const strength = (n: number) => Math.min(1, Math.log2(1 + Math.abs(n)) / 8);

  const grid = (left: number, cell: (i: number) => string) =>
    SAMPLE_BLOCK.map((_, i) => `<rect x="${left + (i % 8) * 11}" y="${8 + Math.floor(i / 8) * 11}" width="10" height="10" ${cell(i)} />`).join('');
  const glow = (value: number) =>
    Math.round(value) === 0 ? 'class="zero"' : `class="value" fill-opacity="${(0.2 + 0.8 * strength(value)).toFixed(2)}"`;

  return svg(
    132,
    `An 8 by 8 block of pixels becomes 64 frequencies. After rounding only ${kept} are left.`,
    grid(4, (i) => `fill="rgb(${Array(3).fill(SAMPLE_BLOCK[i]).join()})"`) +
      arrow(101, 52) +
      grid(126, (i) => glow(frequencies[i]!)) +
      arrow(223, 52) +
      grid(248, (i) => glow(rounded[i]!)) +
      text(48, 113, '64 pixels') +
      text(170, 113, 'frequencies') +
      text(292, 113, `${kept} of 64 left`, 'strong'),
  );
}

/** The search for the largest size that fits, with the same steps and sums as encode.ts. */
function searchDrawing(): string {
  const tries = [
    { mb: 3.1, quality: '92%' },
    { mb: 2.4, quality: '85%' },
    { mb: 2.5, quality: '92%' },
    { mb: 1.9, quality: '85%' },
  ];
  const y = (mb: number) => 124 - mb * 32;
  const bars = tries
    .map(({ mb, quality }, i) => {
      const x = 54 + i * 68 + (i > 1 ? 14 : 0);
      const fits = mb < 2;
      return (
        `<rect x="${x}" y="${y(mb)}" width="44" height="${124 - y(mb)}" class="${fits ? 'value' : 'over'}" />` +
        text(x + 22, fits ? y(mb) + 18 : y(mb) - 5, `${mb} MB`, fits ? 'inside' : '') +
        text(x + 22, 139, quality)
      );
    })
    .join('');
  return svg(
    166,
    'Example: at full size the file is 3.1 MB at 92% quality and 2.4 MB at 85%. Scaled to 90%, it is 2.5 MB, then 1.9 MB, which fits.',
    bars +
      `<path class="limit" d="M8 ${y(2)}H332" />` +
      text(26, y(2) - 6, '2 MB', 'strong') +
      text(110, 158, 'full size') +
      text(260, 158, '90% size'),
  );
}

/** Halving, then one last smooth step. */
function halvingDrawing(): string {
  const print = (x: number, h: number, kind: string) =>
    `<rect x="${x}" y="${116 - h}" width="${(h * 2) / 3}" height="${h}" class="${kind}" />` +
    Array.from({ length: 3 }, (_, i) => `<path class="weave" d="M${x} ${116 - (h * (i + 1)) / 4}h${(h * 2) / 3}M${x + (h * (i + 1)) / 6} ${116 - h}v${h}" />`).join('');
  return svg(
    140,
    'A photo is halved, halved again, then resized smoothly to its final size.',
    print(14, 108, 'paper') + arrow(99, 76) + print(134, 54, 'paper') + arrow(183, 88) + print(218, 27, 'paper') + arrow(249, 102) +
      print(284, 20, 'value') +
      text(50, 133, 'original') + text(152, 133, 'half') + text(227, 133, 'half') + text(291, 133, 'final', 'strong'),
  );
}

/* --------------------------------------------------------------- Popup */

function build(): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.className = 'algos-popup';
  dialog.setAttribute('aria-labelledby', 'algos-title');
  dialog.innerHTML = `
    <header>
      <h2 id="algos-title">How a photo gets under 2 MB</h2>
      <button class="icon" type="button" data-close aria-label="Close" title="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
    </header>
    <div class="algos-body" tabindex="0" role="group" aria-label="Explanation">
      <section>
        ${blockDrawing()}
        <div><h3>JPEG drops what you can’t see</h3>
        <p>Each 8 × 8 block is split into broad shapes and fine detail (DCT). Then each part is rounded:</p>
        ${formula(ROUNDING_MATH)}
        <ul class="symbols">
          <li>${symbol('F')} is how strong that detail is</li>
          <li>${symbol('Q')} is how roughly it’s rounded; lower quality means a bigger ${symbol('Q')}</li>
        </ul>
        <p>Faint detail becomes 0, and zeros pack into almost nothing (Huffman coding).</p></div>
      </section>
      <section>
        ${searchDrawing()}
        <div><h3>Then it looks for the biggest fit</h3>
        <p>Quality goes from 92% to 85%, never lower. Still over 2 MB? The photo is made smaller, and it tries again:</p>
        ${formula(SEARCH_MATH)}
        <p>The square root is there because width and height both shrink. It goes slightly smaller than this, to be safe.</p></div>
      </section>
      <section>
        ${halvingDrawing()}
        <div><h3>Big photos shrink in halves</h3>
        <p>When a photo has to lose more than half its width, it’s halved step by step. One big jump can skip pixels and make patterns shimmer.</p></div>
      </section>
      <p class="algos-zip">ZIP files are stored without extra compression: JPEGs are already packed, so it would save almost nothing.</p>
    </div>
    <footer>
      <a class="button primary" href="${README}" target="_blank" rel="noreferrer">Read the README</a>
      <button class="button" type="button" data-close>Close</button>
    </footer>`;
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => dialog.close());
  // A click on the dialog itself, not its contents, is a click on the backdrop.
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  document.body.append(dialog);
  return dialog;
}

let dialog: HTMLDialogElement | undefined;

export function openAlgos() {
  dialog ??= build();
  dialog.showModal();
}
