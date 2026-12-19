// Quake SPR (sprite) viewer: 2D frame player

import { parseSpr, SprInfo } from './wasm';
import { loadPalette, drawPalImage } from './palette';

export class SprViewer {
  private rafId?: number;

  async render(container: HTMLElement, data: Uint8Array, name: string) {
    this.dispose();
    const pal = await loadPalette();
    const { json, bin } = await parseSpr(data);
    if (json.error) {
      container.innerHTML = `<div class="errbox">SPR error: ${json.error}</div>`;
      return;
    }
    const typeNames = ['VP_PARALLEL_UPRIGHT', 'FACING_UPRIGHT', 'VP_PARALLEL', 'ORIENTED', 'VP_PARALLEL_ORIENTED'];
    container.innerHTML = `
      <div class="viewer-title">${name}</div>
      <div class="viewer-sub">Quake sprite (SPR v1) — type ${json.sprType} (${typeNames[json.sprType] ?? '?'}),
        ${json.numframes} frame group${json.numframes !== 1 ? 's' : ''}, ${json.frames.length} total frames</div>
      <div class="glopts">
        <button id="spr-play" class="ghost" style="padding:4px 10px">⏸ pause</button>
        <label>frame <select id="spr-frame"></select></label>
        <span class="hint">palette index 255 is transparent</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:center;
        background:#05070c;border:1px solid var(--border);border-radius:6px;padding:24px;min-height:320px">
        <canvas id="spr-canvas" style="image-rendering:pixelated;max-width:100%;background:transparent"></canvas>
      </div>`;

    const canvas = container.querySelector('#spr-canvas') as HTMLCanvasElement;
    const frameSel = container.querySelector('#spr-frame') as HTMLSelectElement;
    const playBtn = container.querySelector('#spr-play') as HTMLButtonElement;
    json.frames.forEach((f, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `frame ${i + 1} (${f.width}×${f.height}${f.group > 1 ? `, group of ${f.group}` : ''})`;
      frameSel.appendChild(o);
    });

    let frame = 0;
    let playing = true;
    let acc = 0;
    let lastTs = 0;
    const drawFrame = (i: number) => {
      const f = json.frames[i];
      drawPalImage(canvas, bin.subarray(f.pixelOffset, f.pixelOffset + f.width * f.height), pal, f.width, f.height, 512, 255);
    };
    drawFrame(0);
    frameSel.addEventListener('change', () => {
      frame = +frameSel.value;
      playing = false;
      playBtn.textContent = '▶ play';
      drawFrame(frame);
    });
    playBtn.addEventListener('click', () => {
      playing = !playing;
      playBtn.textContent = playing ? '⏸ pause' : '▶ play';
    });

    const loop = (ts: number) => {
      if (playing && json.frames.length > 1) {
        if (lastTs === 0) lastTs = ts;
        acc += (ts - lastTs) / 1000;
        lastTs = ts;
        const interval = Math.max(0.01, json.frames[frame].interval || 0.1);
        if (acc >= interval) {
          acc = 0;
          frame = (frame + 1) % json.frames.length;
          frameSel.value = String(frame);
          drawFrame(frame);
        }
      } else {
        lastTs = ts;
      }
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  dispose() {
    if (this.rafId !== undefined) {
      cancelAnimationFrame(this.rafId);
      this.rafId = undefined;
    }
  }
}
