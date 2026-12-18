# Four by Six

Upload any photo, get a 4:6 portrait JPEG under 2 MB. It runs entirely in the browser, so photos are never uploaded.

Live at: https://ricky16x.github.io/portrait-crop/

## How a photo moves through it

1. **Identify** (`src/format.ts`): the format comes from the file's first bytes, because names and MIME types are often wrong for HEIC.
2. **Decode** (`src/decode.ts`): the browser's own decoder goes first. If it can't open a HEIC, a Web Worker loads libheif (WebAssembly, about 0.5 MB compressed). Other photos never download it.
3. **Crop** (`src/crop.ts`): the largest 4:6 area, centred. Tall photos keep more of the top, where heads usually are. Drag the photo, pull a corner, pinch, zoom or use the arrow keys to change it.
4. **Compress** (`src/encode.ts`): keeps as many pixels as fit under 2 MB. See [Compression](#compression).

## Compression

The output is a **baseline JPEG**, written by the browser's own encoder. JPEG splits the photo into 8 × 8 blocks, turns each into frequencies (a discrete cosine transform), rounds off the fine detail that eyes barely notice (quantisation), then packs the result with Huffman coding. The "quality" setting controls how much is rounded off.

$$\text{kept} = \mathrm{round}\left(\frac{F}{Q}\right)$$

- $F$ is how strong one frequency is in the block: large for broad shapes, small for faint detail.
- $Q$ is how roughly that frequency is rounded. Lower quality means a bigger $Q$.

When $F$ is small next to $Q$, the result is 0. Most fine detail ends up as zeros, which pack into almost nothing.

To land under 2 MB (2,000,000 bytes, the stricter meaning) while losing as little as possible:

1. Encode the crop at full size and 92% quality. If it fits, stop.
2. Try 85%. Below that, JPEG marks start to show, so quality never goes lower.
3. Still too big? Shrink the photo. File size roughly follows the number of pixels, so each side is scaled by the square root of how far over it was, with 1% to spare and always by at least 3%. Then repeat from 92%.

$$\text{new width} = \text{width} \times \sqrt{\frac{2\ \text{MB}}{\text{file size}}}$$

It's a square root because width and height both shrink: halving the file means scaling each side by about 0.71, not 0.5.

This normally takes a few tries and uses most of the 2 MB, instead of forcing every photo to one small size.

**Resizing** halves the photo repeatedly, then does one last smooth resize. Jumping straight to a much smaller size can skip pixels and make fine patterns shimmer.

**The ZIP isn't compressed.** JPEGs are already packed, so compressing them again would cost time and save almost nothing.

## Multiple pics

`multiple.html` does the same for up to 100 photos. It shows one at a time: arrows or arrow keys on a computer, a swipe on a phone, or the strip of thumbnails. Zoom, size and rotation can change one photo or all of them, and everything downloads one by one or as a ZIP. Both pages share the same crop editor (`src/editor.ts`). Photos are opened one at a time (`src/multiple.ts`), because a full-size photo takes about 50 MB of memory. A HEIC is kept as a 96% quality JPEG after its first decode, so later changes don't take seconds each.

## A 10 MB sideways HEIC

- **Rotation is applied once.** A HEIC stores its rotation in an `irot` property, which decoders apply. iPhones also write an EXIF orientation tag, and applying that too would turn the photo twice. The app reads the rotation only to show it.
- **Memory is the real limit, not file size.** A 48 MP photo takes about 190 MB once decoded. The worker shrinks it to 4096 px before handing it over, then is shut down, which frees the decoder's memory.
- **The page stays responsive**, because decoding happens off the main thread.

## Limits

- A very old or low-memory phone may still fail on a 48 MP HEIC. A production version would fall back to a server, with private storage, short-lived signed URLs and automatic deletion.
- The automatic crop doesn't look for faces.
- Photos that lost their rotation tag can't be detected as sideways, so there is a Rotate button.

## Run it

```bash
npm install
npm run dev
npm test
```

TypeScript and Vite, with no UI framework.

## Credits

Sample photo: [East facade of the Hawa Mahal, Jaipur](https://commons.wikimedia.org/wiki/File:East_facade_of_the_Hawa_Mahal,_Jaipur.jpg) by Dudva, CC0, converted to a sideways HEIC. ZIP: [client-zip](https://github.com/Touffy/client-zip), MIT. Handwriting: [Borel](https://fonts.google.com/specimen/Borel), OFL. Formulas: [KaTeX](https://katex.org/), MIT. HEIC decoding: [libheif-js](https://github.com/catdad-experiments/libheif-js), LGPL-3.0. App code: MIT.
