# Four by Six

Upload any photo, get a 4:6 portrait JPEG under 2 MB. It runs entirely in the browser, so photos are never uploaded.

Live at: https://ricky16x.github.io/portrait-crop/

## How a photo moves through it

1. **Identify** (`src/format.ts`): the format comes from the file's first bytes, because names and MIME types are often wrong for HEIC.
2. **Decode** (`src/decode.ts`): the browser's own decoder goes first. If it can't open a HEIC, a Web Worker loads libheif (WebAssembly, about 0.5 MB compressed). Other photos never download it.
3. **Crop** (`src/crop.ts`): the largest 4:6 area, centred. Tall photos keep more of the top, where heads usually are. Drag, pinch, zoom or use the arrow keys to change it.
4. **Compress** (`src/encode.ts`): at most 1200 × 1800 (4 × 6 inches at 300 DPI), never enlarged. Quality starts at 92% and only drops if the file is over the limit; pixels are reduced last.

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

Sample photo: [East facade of the Hawa Mahal, Jaipur](https://commons.wikimedia.org/wiki/File:East_facade_of_the_Hawa_Mahal,_Jaipur.jpg) by Dudva, CC0, converted to a sideways HEIC. HEIC decoding: [libheif-js](https://github.com/catdad-experiments/libheif-js), LGPL-3.0. App code: MIT.
