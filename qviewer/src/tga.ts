// TGA image decoding (Quake skies/textures use 24/32-bit, uncompressed or RLE)

export interface TgaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  error?: string;
}

export function decodeTga(buf: Uint8Array): TgaImage {
  if (buf.length < 18) return { width: 0, height: 0, rgba: new Uint8Array(0), error: 'file too small' };
  const idLen = buf[0];
  const cmapType = buf[1];
  const imageType = buf[2];
  const cmapStart = (buf[4] | (buf[5] << 8)) + (buf[3] | 0);
  const cmapCount = (buf[5] << 8) | buf[4];
  const cmapEntrySize = buf[7];
  const x = (buf[9] << 8) | buf[8];
  const y = (buf[11] << 8) | buf[10];
  const width = (buf[13] << 8) | buf[12];
  const height = (buf[15] << 8) | buf[14];
  const bpp = buf[16];
  const descriptor = buf[17];
  const rle = imageType >= 9;
  const cmap = cmapType === 1;
  const rawType = imageType === 2 || imageType === 3 || imageType === 10 || imageType === 11;
  if (!rawType) return { width, height, rgba: new Uint8Array(0), error: `unsupported TGA type ${imageType}` };
  if (!cmap && bpp !== 24 && bpp !== 32 && bpp !== 8) {
    return { width, height, rgba: new Uint8Array(0), error: `unsupported ${bpp} bpp` };
  }
  if (width <= 0 || height <= 0 || width > 8192 || height > 8192) {
    return { width, height, rgba: new Uint8Array(0), error: 'bad dimensions' };
  }
  let p = 18 + idLen;
  // color map
  let cmapRgba: Uint8Array | null = null;
  if (cmap) {
    const entryBytes = Math.ceil(cmapEntrySize / 8);
    const n = cmapStart + cmapCount;
    if (p + n * entryBytes > buf.length) return { width, height, rgba: new Uint8Array(0), error: 'truncated color map' };
    cmapRgba = new Uint8Array(cmapCount * 4);
    for (let i = 0; i < cmapCount; i++) {
      const o = p + (cmapStart + i) * entryBytes;
      if (entryBytes >= 3) {
        cmapRgba[i * 4] = buf[o + 2];
        cmapRgba[i * 4 + 1] = buf[o + 1];
        cmapRgba[i * 4 + 2] = buf[o];
        cmapRgba[i * 4 + 3] = entryBytes >= 4 ? buf[o + 3] : 255;
      } else {
        const v = buf[o];
        cmapRgba[i * 4] = cmapRgba[i * 4 + 1] = cmapRgba[i * 4 + 2] = v;
        cmapRgba[i * 4 + 3] = 255;
      }
    }
    p += n * entryBytes;
  }
  const pxBytes = cmap ? 1 : bpp / 8;
  const out = new Uint8Array(width * height * 4);
  let written = 0;
  let guard = 0;
  const readPx = (): number | null => {
    if (p + pxBytes > buf.length) return null;
    const o = p;
    p += pxBytes;
    const i = written++ * 4;
    if (cmap && cmapRgba) {
      const idx = buf[o];
      if (idx < cmapCount) {
        out[i] = cmapRgba[idx * 4];
        out[i + 1] = cmapRgba[idx * 4 + 1];
        out[i + 2] = cmapRgba[idx * 4 + 2];
        out[i + 3] = cmapRgba[idx * 4 + 3];
      }
      return 1;
    }
    if (bpp === 8) {
      out[i] = out[i + 1] = out[i + 2] = buf[o];
      out[i + 3] = 255;
    } else {
      out[i] = buf[o + 2];
      out[i + 1] = buf[o + 1];
      out[i + 2] = buf[o];
      out[i + 3] = bpp === 32 ? buf[o + 3] : 255;
    }
    return 1;
  };
  if (!rle) {
    while (written < width * height && readPx() !== null) { /* loop */ }
  } else {
    while (written < width * height) {
      if (p >= buf.length) break;
      const hdr = buf[p++];
      const count = (hdr & 0x7f) + 1;
      if (hdr & 0x80) {
        // RLE packet: repeat one pixel
        const before = p;
        if (readPx() === null) break;
        const pxStart = (written - 1) * 4;
        for (let k = 1; k < count && written < width * height; k++) {
          const i = written++ * 4;
          out[i] = out[pxStart];
          out[i + 1] = out[pxStart + 1];
          out[i + 2] = out[pxStart + 2];
          out[i + 3] = out[pxStart + 3];
        }
        void before;
      } else {
        for (let k = 0; k < count && written < width * height; k++) {
          if (readPx() === null) { p = buf.length; break; }
        }
      }
      if (++guard > 4_000_000) break;
    }
  }
  // origin: bit 5 of descriptor = top-to-bottom
  if (!(descriptor & 0x20)) {
    // flip vertically
    const row = width * 4;
    const tmp = new Uint8Array(row);
    for (let yy = 0; yy < height / 2; yy++) {
      const a = yy * row;
      const b = (height - 1 - yy) * row;
      tmp.set(out.subarray(a, a + row));
      out.copyWithin(a, b, b + row);
      out.set(tmp.subarray(0, row), b);
    }
  }
  void x; void y;
  return { width, height, rgba: out };
}

export function drawTga(canvas: HTMLCanvasElement, img: TgaImage, maxDim = 512): void {
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d')!;
  const imageData = ctx.createImageData(img.width, img.height);
  imageData.data.set(img.rgba);
  ctx.putImageData(imageData, 0, 0);
  if (Math.max(img.width, img.height) > maxDim) {
    const scale = maxDim / Math.max(img.width, img.height);
    const small = document.createElement('canvas');
    small.width = Math.round(img.width * scale);
    small.height = Math.round(img.height * scale);
    small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
    canvas.width = small.width;
    canvas.height = small.height;
    canvas.getContext('2d')!.drawImage(small, 0, 0);
  }
}
