// Quake palette handling and texture canvas helpers

export let PALETTE: Uint8Array | null = null;

export async function loadPalette(): Promise<Uint8Array> {
  if (PALETTE) return PALETTE;
  const res = await fetch('quake_palette.lmp');
  if (!res.ok) throw new Error('failed to load quake_palette.lmp');
  const p = new Uint8Array(await res.arrayBuffer());
  if (p.length !== 768) throw new Error('bad palette file');
  PALETTE = p;
  return p;
}

/** Convert an 8-bit palette-indexed image to RGBA bytes.
 * transparentIndex (e.g. 255 for sprites) renders fully transparent. */
export function palToRgba(px: Uint8Array, pal: Uint8Array, transparentIndex = -1): Uint8Array {
  const out = new Uint8Array(px.length * 4);
  for (let i = 0; i < px.length; i++) {
    if (px[i] === transparentIndex) continue;
    const pi = px[i] * 3;
    out[i * 4] = pal[pi];
    out[i * 4 + 1] = pal[pi + 1];
    out[i * 4 + 2] = pal[pi + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Draw a palette-indexed image onto a canvas (scaled, pixelated). */
export function drawPalImage(
  canvas: HTMLCanvasElement, px: Uint8Array, pal: Uint8Array, w: number, h: number, maxDim = 128,
  transparentIndex = -1
): void {
  const scale = Math.max(1, Math.floor(maxDim / Math.max(w, h)));
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d')!;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext('2d')!;
  const img = tctx.createImageData(w, h);
  img.data.set(palToRgba(px, pal, transparentIndex));
  tctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, w * scale, h * scale);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
