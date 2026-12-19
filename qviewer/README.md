# QViewer — Quake archive & map explorer (client-side WASM)

A browser application for browsing Quake archives (`.zip`, `.pak`, `.wad`) and viewing their
contents in rich viewers — entirely client-side. The heavy file-format parsing (PAK, ZIP
central directory, BSP v29, MDL v6, WAD2/WAD3) runs in a Rust core compiled to WebAssembly;
the UI is a TypeScript + Vite app with WebGL renderers.

Point it at a file hosted on [Quaddicted.com](https://www.quaddicted.com) (or any URL, or a
file from your hard disk) and explore it — nothing is uploaded anywhere.

## Features

- **Archive browsing** — list and extract entries from `.zip` (stored + deflate via fflate),
  Quake `.pak` and `.wad` archives, including archives nested inside archives, with
  breadcrumbs for navigation.
- **BSP viewer (`.bsp`)** — supports classic **v29**, **BSP2** (32-bit) and **BSP2-RMQ**
  (`2PSB` magic — same little-endian data, only the magic differs) formats:

  - 3D WebGL viewer of the map geometry, textured with the map's miptextures,
    orbit/zoom/pan camera, **WASD fly navigation**, wireframe mode, and a **texture filter
    switch** (nearest / linear / nearest + mipmaps).
  - **Lighting**: per-vertex light sampled from the map's lightmaps, with **colored
    lighting from a sibling `.lit` file** (raw or QLIT-headered) applied automatically
    when one sits next to the `.bsp` in the same archive.
  - **Texture coverage analysis**: every texture of the map with a thumbnail, and the
    percentage of the map's total surface area covered by it (computed with per-face
    Newell polygon areas). Click a texture to isolate/highlight it in the 3D view.
- **MDL viewer (`.mdl`, alias model v6)** — textured WebGL model viewer with skin
  selection, frame selection, animation playback (using the model's group frame intervals),
  wireframe mode, and skin previews. Handles both frame-group header variants found in the
  wild (with/without group bboxes).
- **Demo player (`.dem`)** — parses NQ client demos (block stream, entity fast updates,
  clientdata incl. the fixed health/ammo trailer), reconstructs the recorded player's
  path/origin/viewangles over time, and plays it back first-person on its own map:
  if the demo's `maps/*.bsp` is present in the same archive it is loaded as the textured
  world; otherwise the path line is shown alone. Play/pause, scrubbing, speed, follow /
  free camera.
- **Sprite viewer (`.spr`)** — SPR v1 frames (incl. frame groups with intervals) played as
  a 2D animation, palette index 255 transparent.
- **progs.dat inspector** — QuakeC bytecode browser: function list (with source file,
  locals, builtins), search, and a statement-level **disassembler** for any function.
- **TGA images** — uncompressed + RLE, 8/24/32-bit, color-mapped, origin handling.
- **Audio playback** — `.wav`, `.ogg`, `.mp3` (+oga/opus/flac) entries play in a native
  browser audio player.
- **Misc viewers** — WAD miptextures, `.lmp` palette images (incl. headerless
  `conchars.lmp`), text files, and a hex fallback.

## Deployment in this repository

The committed `dist/` directory is the deployable static site (found by
`scripts/build-pages.sh`, deployed to `/qviewer/` on GitHub Pages). It uses
relative asset paths (`--base=./`). Rebuild it with `npm run build` after
changes. A build from scratch also requires Rust with the
`wasm32-unknown-unknown` target; the committed `dist/` means CI never needs it.

## Development

Requirements: Node 20+, Rust with the `wasm32-unknown-unknown` target.

```bash
npm install
rustup target add wasm32-unknown-unknown
npm run dev        # build wasm + vite dev server
npm run build      # wasm + typecheck + production build into dist/
npm test           # node tests: parse the real shareware pak (see below)
```

E2E tests (Playwright, headless Chromium):

```bash
node test/e2e/make-fixtures.mjs   # needs testdata/pak0.pak (see below)
node test/e2e/serve.mjs &         # serves dist/
node test/e2e/e2e.mjs
```

## Test data

`testdata/pak0.pak` (Quake shareware data, not committed) is used by the tests, plus
`testdata/ad_candles.bsp`/`.lit` (a BSP2 map from an Arcane Dimensions release) — the
BSP2-RMQ test variant (magic flip) is generated from it by `test/e2e/make-fixtures.mjs`.
Any real Quake PAK works; drop it at `testdata/pak0.pak` to run `npm test`.

## Quaddicted.com URLs

The app fetches remote files with `fetch(..., { mode: 'cors' })`. For this to work,
quaddicted.com must send `Access-Control-Allow-Origin` for the domain the app is hosted on
(the assumption per the project brief is that it will be hosted on an allowed domain).
Cross-origin failures are reported in the UI with an explanation.

## Architecture

```
wasm/                 Rust cdylib compiled to wasm32-unknown-unknown
  src/lib.rs          PAK, ZIP (central dir), BSP v29/BSP2/BSP2-RMQ (+coverage, lightmaps,
                      .lit), MDL v6, WAD2/3, SPR, DEM, progs.dat parsers.
                      Exports a flat C ABI: qview_alloc / qview_parse_* -> JSON string
                      (+ side binary buffer for pixel/geometry data).
public/quake_palette.lmp   authentic 768-byte Quake palette
src/
  main.ts             app shell: archive stack, file list, dispatch, simple viewers
  wasm.ts             wasm loader + typed glue for the C ABI
  bspviewer.ts        BSP WebGL renderer + texture coverage table
  mdlviewer.ts        MDL WebGL renderer + animation controls
  glcore.ts           mat4/lookAt, orbit camera (z-up), shader/texture helpers
  palette.ts          palette loading, 8-bit -> RGBA conversion, canvas drawing
test/                 node tests + Playwright e2e
```

Geometry/texture data flows from Rust as one flat binary blob (palette-indexed pixels,
f32 positions/UVs/shades, u32 indices) described by a JSON header — no giant JSON payloads.
