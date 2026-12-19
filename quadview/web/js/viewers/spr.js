import * as qp from '../../pkg/quadparse.js';
import { toolbar, body, rgbaToCanvas, warningsBar } from '../scene.js';

export class SprViewer {
  constructor(content, node) {
    this.node = node;
    const spr = qp.parse_spr(node.buf);
    this.spr = spr;
    this.frames = JSON.parse(spr.frames_json());
    this.pixels = spr.pixels();

    toolbar(content, `${node.label} — Quake sprite (${spr.type_label()})`);
    const b = body(content);
    warningsBar(content, spr.warnings());

    // animated preview
    const previewWrap = document.createElement('div');
    previewWrap.className = 'img-view';
    const canvas = document.createElement('canvas');
    canvas.className = 'spr-preview';
    canvas.style.cssText = 'image-rendering:pixelated;max-width:100%;background:repeating-conic-gradient(#222 0 25%, #2a2a2a 0 50%) 0 0/16px 16px;';
    previewWrap.appendChild(canvas);
    b.appendChild(previewWrap);

    const controls = document.createElement('div');
    controls.style.cssText = 'display:flex;gap:8px;align-items:center;padding:6px 10px;';
    const playBtn = document.createElement('button');
    playBtn.className = 'tab-btn';
    playBtn.textContent = '⏸ Pause';
    this.playing = true;
    playBtn.addEventListener('click', () => {
      this.playing = !this.playing;
      playBtn.textContent = this.playing ? '⏸ Pause' : '▶ Play';
    });
    controls.appendChild(playBtn);
    const scaleSel = document.createElement('select');
    for (const s of [1, 2, 4, 8]) {
      const o = document.createElement('option');
      o.value = s;
      o.textContent = `${s}× zoom`;
      if (s === 2) o.selected = true;
      scaleSel.appendChild(o);
    }
    this.scale = 2;
    scaleSel.addEventListener('change', () => { this.scale = parseInt(scaleSel.value, 10); });
    controls.appendChild(scaleSel);
    const frameLabel = document.createElement('span');
    frameLabel.style.cssText = 'font-size:12px;color:var(--text-dim)';
    controls.appendChild(frameLabel);
    b.appendChild(controls);

    // frame strip
    const strip = document.createElement('div');
    strip.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;padding:10px;overflow:auto;';
    b.appendChild(strip);

    let ofs = 0;
    this.frameCanvases = [];
    for (let i = 0; i < this.frames.length; i++) {
      const f = this.frames[i];
      const c = rgbaToCanvas(this.pixels.subarray(ofs, ofs + f.width * f.height * 4), f.width, f.height);
      ofs += f.width * f.height * 4;
      this.frameCanvases.push(c);
      const cell = document.createElement('div');
      cell.style.cssText = 'text-align:center;font-size:11px;color:var(--text-dim);';
      const img = document.createElement('img');
      img.src = c.toDataURL();
      img.style.cssText = 'image-rendering:pixelated;width:64px;height:64px;object-fit:contain;background:#000;';
      img.title = `frame ${i} · origin ${f.originX},${f.originY} · ${f.interval.toFixed(3)}s`;
      cell.appendChild(img);
      cell.appendChild(document.createTextNode(` ${i} (${f.width}×${f.height})`));
      strip.appendChild(cell);
    }

    // animation loop honoring per-frame intervals
    this.frameIdx = 0;
    this.frameAccum = 0;
    this._raf = (t) => {
      this._id = requestAnimationFrame(this._raf);
      const dt = this._last == null ? 0 : (t - this._last) / 1000;
      this._last = t;
      if (this.playing && this.frameCanvases.length > 0) {
        this.frameAccum += dt;
        const interval = this.frames[this.frameIdx]?.interval || 0.1;
        if (this.frameAccum >= interval) {
          this.frameAccum = 0;
          this.frameIdx = (this.frameIdx + 1) % this.frameCanvases.length;
        }
      }
      const src = this.frameCanvases[this.frameIdx];
      if (src) {
        const f = this.frames[this.frameIdx];
        const s = this.scale;
        canvas.width = f.width * s;
        canvas.height = f.height * s;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(src, 0, 0, f.width * s, f.height * s);
        frameLabel.textContent = `frame ${this.frameIdx}/${this.frames.length} · ${f.width}×${f.height} · origin (${f.originX}, ${f.originY})`;
      }
    };
    this._raf(performance.now());
  }

  dispose() {
    cancelAnimationFrame(this._id);
  }
}
