import * as qp from '../../pkg/quadparse.js';
import { toolbar, body, rgbaToCanvas } from '../scene.js';
import { decodeTGA } from '../tga.js';

export class ImageViewer {
  constructor(content, node, kind) {
    toolbar(content, `${node.label} (${kind})`);
    const b = body(content);
    let width = 0, height = 0, rgba, meta = '';

    if (kind === 'lmp') {
      // Known headerless lmp dimensions
      const known = { 'conchars.lmp': [128, 128], 'conback.lmp': [320, 200], 'palette.lmp': [16, 16], 'colormap.lmp': [256, 64] };
      const k = known[node.label.toLowerCase()];
      const [w, h] = k || [0, 0];
      rgba = qp.parse_lmp(node.buf, w, h, node.palette || undefined);
      const header = !k && node.buf.length >= 8;
      meta = k
        ? `known format ${w}×${h}`
        : header
          ? 'dimensions read from lmp header (or guessed)'
          : 'dimensions guessed (headerless lmp)';
    } else if (kind === 'tga') {
      const t = decodeTGA(node.buf);
      width = t.width;
      height = t.height;
      rgba = t.rgba;
      meta = `tga ${width}×${height}${t.x0 || t.y0 ? `, origin ${t.x0},${t.y0}` : ''}`;
    } else if (kind === 'wal') {
      const wal = qp.parse_wal(node.buf, node.palette || undefined);
      width = wal.width();
      height = wal.height();
      rgba = wal.pixels();
      meta = `wal ${width}×${height} — flags 0x${wal.flags().toString(16)}, contents 0x${wal.contents().toString(16)}`;
    } else {
      throw new Error('unknown image kind ' + kind);
    }

    // parse_lmp does not return dimensions; recover them from pixel count heuristics
    if (kind === 'lmp') {
      const n = rgba.length / 4;
      const header = node.buf.length >= 8;
      const w32 = new DataView(node.buf.buffer, node.buf.byteOffset).getInt32(0, true);
      const h32 = new DataView(node.buf.buffer, node.buf.byteOffset).getInt32(4, true);
      if (header && w32 > 0 && h32 > 0 && w32 * h32 === node.buf.length - 8) {
        width = w32; height = h32;
      } else if (n === 128 * 128) { width = 128; height = 128; }
      else if (n === 320 * 200) { width = 320; height = 200; }
      else {
        width = Math.round(Math.sqrt(n));
        height = Math.round(n / width);
      }
    }

    const wrap = document.createElement('div');
    wrap.className = 'img-view';
    const canvas = rgbaToCanvas(rgba, width, height);
    const img = document.createElement('img');
    img.src = canvas.toDataURL();
    img.width = Math.min(width * 2, 1024);
    wrap.appendChild(img);
    const m = document.createElement('div');
    m.className = 'img-meta';
    m.textContent = `${node.label} — ${width}×${height}, ${meta}`;
    wrap.appendChild(m);
    b.appendChild(wrap);
  }
  dispose() {}
}
