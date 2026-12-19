/// Minimal TGA decoder (enough for Quake-era .tga files):
/// types 1 (colormapped), 2 (truecolor) and 10 (RLE truecolor),
/// 16/24/32 bpp, top-left or bottom-left origin. Returns {width, height, rgba}.
export function decodeTGA(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 18) throw new Error('file too small for a TGA header');

  const idLength = dv.getUint8(0);
  const colorMapType = dv.getUint8(1);
  const imageType = dv.getUint8(2);
  const mapStart = dv.getUint16(3, true);
  const mapCount = dv.getUint16(5, true);
  const mapBpp = dv.getUint8(7) >> 3;
  const x0 = dv.getUint16(8, true);
  const y0 = dv.getUint16(10, true);
  const width = dv.getUint16(12, true);
  const height = dv.getUint16(14, true);
  const bpp = dv.getUint8(16) >> 3;
  const descriptor = dv.getUint8(17);
  const flipY = (descriptor & 0x20) === 0; // bit 5 set = top-left origin

  if (width === 0 || height === 0 || width > 16384 || height > 16384) {
    throw new Error(`bad TGA dimensions ${width}x${height}`);
  }
  let rle = false;
  let colorMap = null;
  if (imageType === 1) {
    if (colorMapType !== 1) throw new Error('colormapped TGA without color map');
    colorMap = readColorMap(dv, 18 + idLength, mapStart, mapCount, mapBpp);
  } else if (imageType === 2) {
    // truecolor
  } else if (imageType === 10) {
    rle = true;
  } else if (imageType === 9 || imageType === 11) {
    throw new Error(`colormapped/RLE-gray TGA (type ${imageType}) not supported`);
  } else {
    throw new Error(`unsupported TGA image type ${imageType}`);
  }
  if (bpp !== 1 && bpp !== 2 && bpp !== 3 && bpp !== 4) {
    throw new Error(`unsupported TGA bit depth ${bpp * 8}`);
  }

  let pos = 18 + idLength;
  if (colorMapType === 1) pos += mapStart * mapBpp + mapCount * mapBpp;

  const n = width * height;
  const rgba = new Uint8Array(n * 4);
  const readPixel = (p) => {
    if (pos + bpp > data.length) throw new Error('TGA pixel data out of bounds');
    let r = 0, g = 0, b = 0, a = 255;
    if (colorMap) {
      const idx = data[pos];
      const base = Math.min(Math.max(idx, 0), mapCount - 1) * 4;
      r = colorMap[base]; g = colorMap[base + 1]; b = colorMap[base + 2]; a = colorMap[base + 3];
      pos += 1;
    } else if (bpp === 1) {
      // grayscale
      r = g = b = data[pos];
      pos += 1;
    } else if (bpp === 2) {
      const v = dv.getUint16(pos, true);
      r = ((v >> 10) & 0x1f) << 3;
      g = ((v >> 5) & 0x1f) << 3;
      b = (v & 0x1f) << 3;
      pos += 2;
    } else {
      b = data[pos];
      g = data[pos + 1];
      r = data[pos + 2];
      if (bpp === 4) a = data[pos + 3];
      pos += bpp;
    }
    rgba[p * 4] = r;
    rgba[p * 4 + 1] = g;
    rgba[p * 4 + 2] = b;
    rgba[p * 4 + 3] = a;
  };

  if (!rle) {
    for (let i = 0; i < n; i++) readPixel(i);
  } else {
    let p = 0;
    while (p < n) {
      if (pos >= data.length) throw new Error('TGA RLE data out of bounds');
      const packet = data[pos++];
      const count = (packet & 0x7f) + 1;
      if (packet & 0x80) {
        // run-length packet: one pixel repeated
        const savePos = pos;
        readPixel(p);
        pos = savePos + (colorMap ? 1 : bpp);
        const [r, g, b, a] = [rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2], rgba[p * 4 + 3]];
        for (let k = 1; k < count && p + k < n; k++) {
          rgba[(p + k) * 4] = r;
          rgba[(p + k) * 4 + 1] = g;
          rgba[(p + k) * 4 + 2] = b;
          rgba[(p + k) * 4 + 3] = a;
        }
        p += count;
      } else {
        for (let k = 0; k < count && p < n; k++) readPixel(p++);
      }
    }
  }

  if (flipY) {
    const row = new Uint8Array(width * 4);
    for (let y = 0; y < height >> 1; y++) {
      const top = y * width * 4;
      const bot = (height - 1 - y) * width * 4;
      row.set(rgba.subarray(top, top + width * 4));
      rgba.copyWithin(top, bot, bot + width * 4);
      rgba.set(row, bot);
    }
  }

  return { width, height, x0, y0, rgba };
}

function readColorMap(dv, base, start, count, entryBpp) {
  const out = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const o = base + i * entryBpp;
    let r = 0, g = 0, b = 0, a = 255;
    if (entryBpp === 3 || entryBpp === 4) {
      b = dv.getUint8(o);
      g = dv.getUint8(o + 1);
      r = dv.getUint8(o + 2);
      if (entryBpp === 4) a = dv.getUint8(o + 3);
    } else if (entryBpp === 2) {
      const v = dv.getUint16(o, true);
      r = ((v >> 10) & 0x1f) << 3;
      g = ((v >> 5) & 0x1f) << 3;
      b = (v & 0x1f) << 3;
      a = v & 0x8000 ? 255 : 255;
    }
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return out;
}
