// Quake .dem player: parses the recorded player path and plays it back,
// optionally on top of the demo's own map (if the sibling .bsp is available).

import { parseDem, parseBsp, DemInfo, BspInfo } from './wasm';
import { loadPalette, palToRgba } from './palette';
import {
  OrbitCamera, compileProgram, makeTextureFromRgba, runScene,
  mat4Perspective, mat4Multiply, mat4LookAt, Mat4,
} from './glcore';

export class DemViewer {
  private stop?: () => void;

  async render(
    container: HTMLElement,
    data: Uint8Array,
    name: string,
    mapData: Uint8Array | null,
  ) {
    this.dispose();
    const pal = await loadPalette();
    const { json, bin } = await parseDem(data);
    if (json.error) {
      container.innerHTML = `<div class="errbox">DEM error: ${json.error}</div>`;
      return;
    }
    if (json.numSamples < 2) {
      container.innerHTML = `<div class="viewer-title">${name}</div>
        <div class="errbox">Could not decode any player samples from this demo
        (unsupported protocol or corrupt file).</div>`;
      return;
    }
    const samples = new Float32Array(bin.buffer, bin.byteOffset, json.numSamples * 7);
    const sampleAt = (t: number): { pos: [number, number, number]; ang: [number, number, number] } => {
      const n = json.numSamples;
      let lo = 0;
      while (lo + 1 < n && samples[(lo + 1) * 7] <= t) lo++;
      const hi = Math.min(lo + 1, n - 1);
      const t0 = samples[lo * 7];
      const t1 = samples[hi * 7];
      const f = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
      const lerp = (a: number, b: number) => a + (b - a) * f;
      const wrap = (a: number, b: number) => {
        let d = b - a;
        if (d > 180) d -= 360;
        if (d < -180) d += 360;
        return a + d * f;
      };
      return {
        pos: [lerp(samples[lo * 7 + 1], samples[hi * 7 + 1]),
              lerp(samples[lo * 7 + 2], samples[hi * 7 + 2]),
              lerp(samples[lo * 7 + 3], samples[hi * 7 + 3])],
        ang: [wrap(samples[lo * 7 + 4], samples[hi * 7 + 4]),
              wrap(samples[lo * 7 + 5], samples[hi * 7 + 5]),
              lerp(samples[lo * 7 + 6], samples[hi * 7 + 6])],
      };
    };

    // optional world
    let world: { json: BspInfo; bin: Uint8Array } | null = null;
    if (mapData) {
      const r = await parseBsp(mapData);
      if (!r.json.error) world = r;
    }

    container.innerHTML = `
      <div class="viewer-title">${name}</div>
      <div class="viewer-sub">Quake demo — map <b>${json.mapPath || '?'}</b>${json.levelname ? ` “${json.levelname}”` : ''},
        ${json.duration.toFixed(1)}s, ${json.numBlocks} messages, ${json.numSamples} path samples
        ${world ? '· world loaded' : '· <i>map file not found in this archive — showing the path only</i>'}</div>
      <div class="glwrap"><canvas class="gl"></canvas><div class="glhud"></div></div>
      <div class="glopts">
        <button id="dem-play" style="padding:4px 12px">⏸ pause</button>
        <input type="range" id="dem-scrub" min="0" max="${json.duration.toFixed(2)}" step="0.01" value="0" style="width:320px" />
        <label>speed
          <select id="dem-speed">
            <option value="0.25">0.25×</option>
            <option value="0.5">0.5×</option>
            <option value="1" selected>1×</option>
            <option value="2">2×</option>
            <option value="4">4×</option>
          </select>
        </label>
        <label><input type="checkbox" id="dem-follow" checked /> follow player</label>
        <label><input type="checkbox" id="dem-path" checked /> show path</label>
        <span class="hint">free camera: drag/wheel/WASD</span>
      </div>`;

    const canvas = container.querySelector('canvas') as HTMLCanvasElement;
    const hud = container.querySelector('.glhud') as HTMLElement;
    const gl = canvas.getContext('webgl', { antialias: true });
    if (!gl) {
      container.innerHTML = '<div class="errbox">WebGL is not available in this browser.</div>';
      return;
    }
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    // needed for u32 indices (large BSP2 maps) in WebGL1
    gl.getExtension('OES_element_index_uint');

    // ---- shaders ----
    const texProg = compileProgram(gl, `
      attribute vec3 aPos;
      attribute vec2 aUV;
      attribute vec3 aLight;
      uniform mat4 uMVP;
      varying vec2 vUV;
      varying vec3 vLight;
      void main() {
        gl_Position = uMVP * vec4(aPos, 1.0);
        vUV = aUV;
        vLight = aLight;
      }`, `
      precision mediump float;
      varying vec2 vUV;
      varying vec3 vLight;
      uniform sampler2D uTex;
      void main() { gl_FragColor = vec4(texture2D(uTex, vUV).rgb * vLight, 1.0); }`);
    const lineProg = compileProgram(gl, `
      attribute vec3 aPos;
      attribute vec3 aColor;
      uniform mat4 uMVP;
      varying vec3 vColor;
      void main() {
        gl_Position = uMVP * vec4(aPos, 1.0);
        vColor = aColor;
      }`, `
      precision mediump float;
      varying vec3 vColor;
      void main() { gl_FragColor = vec4(vColor, 1.0); }`);
    gl.useProgram(lineProg);
    const lineMVP = gl.getUniformLocation(lineProg, 'uMVP');
    const linePos = gl.getAttribLocation(lineProg, 'aPos');
    const lineColor = gl.getAttribLocation(lineProg, 'aColor');

    // ---- path geometry (color gradient by time) ----
    const n = json.numSamples;
    const pathPos = new Float32Array(n * 3);
    const pathCol = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pathPos[i * 3] = samples[i * 7 + 1];
      pathPos[i * 3 + 1] = samples[i * 7 + 2];
      pathPos[i * 3 + 2] = samples[i * 7 + 3];
      const t = i / (n - 1);
      pathCol[i * 3] = 0.25 + 0.75 * t;
      pathCol[i * 3 + 1] = 0.6;
      pathCol[i * 3 + 2] = 1.0 - 0.75 * t;
    }
    const pathPosBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pathPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pathPos, gl.STATIC_DRAW);
    const pathColBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pathColBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pathCol, gl.STATIC_DRAW);
    // playhead marker (a small 3-axis cross)
    const markerBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, markerBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(6 * 3 * 2), gl.DYNAMIC_DRAW);

    // ---- world geometry ----
    let texU: WebGLUniformLocation | null = null;
    let mvpU: WebGLUniformLocation | null = null;
    let posA = 0, uvA = 0, lightA = 0;
    let wIdxBuf: WebGLBuffer | null = null;
    let wPosBuf: WebGLBuffer | null = null;
    let wUvBuf: WebGLBuffer | null = null;
    let wLightBuf: WebGLBuffer | null = null;
    const worldTextures = new Map<number, WebGLTexture>();
    let wDraw: BspInfo | null = null;
    let wBin: Uint8Array | null = null;
    if (world) {
      wDraw = world.json;
      wBin = world.bin;
      gl.useProgram(texProg);
      texU = gl.getUniformLocation(texProg, 'uTex');
      mvpU = gl.getUniformLocation(texProg, 'uMVP');
      posA = gl.getAttribLocation(texProg, 'aPos');
      uvA = gl.getAttribLocation(texProg, 'aUV');
      lightA = gl.getAttribLocation(texProg, 'aLight');
      gl.uniform1i(texU, 0);
      const pos = new Float32Array(wBin.buffer, world.json.geo.posOffset, world.json.geo.posCount * 3);
      const uv = new Float32Array(wBin.buffer, world.json.geo.uvOffset, world.json.geo.posCount * 2);
      const light = new Float32Array(wBin.buffer, world.json.geo.lightOffset, world.json.geo.posCount * 3);
      const idx = new Uint32Array(wBin.buffer, world.json.geo.idxOffset, world.json.geo.idxCount);
      wPosBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, wPosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
      wUvBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, wUvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
      wLightBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, wLightBuf);
      gl.bufferData(gl.ARRAY_BUFFER, light, gl.STATIC_DRAW);
      wIdxBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wIdxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      for (const t of wDraw!.textures) {
        if (!t.valid || t.indexCount === 0) continue;
        const px = wBin!.subarray(t.pixelOffset, t.pixelOffset + t.width * t.height);
        worldTextures.set(wDraw!.textures.indexOf(t), makeTextureFromRgba(gl, palToRgba(px, pal), t.width, t.height));
      }
    }

    // camera: fit path bounds
    let minb: [number, number, number] = [1e9, 1e9, 1e9];
    let maxb: [number, number, number] = [-1e9, -1e9, -1e9];
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) {
        const v = samples[i * 7 + 1 + c];
        if (v < minb[c]) minb[c] = v;
        if (v > maxb[c]) maxb[c] = v;
      }
    }
    const cam = new OrbitCamera(canvas, { min: minb, max: maxb });

    // ---- controls ----
    let playing = true;
    let speed = 1;
    let follow = true;
    let showPath = true;
    let time = 0;
    let lastTs = 0;
    const playBtn = container.querySelector('#dem-play') as HTMLButtonElement;
    const scrub = container.querySelector('#dem-scrub') as HTMLInputElement;
    const speedSel = container.querySelector('#dem-speed') as HTMLSelectElement;
    const followEl = container.querySelector('#dem-follow') as HTMLInputElement;
    const pathEl = container.querySelector('#dem-path') as HTMLInputElement;
    playBtn.addEventListener('click', () => {
      playing = !playing;
      playBtn.textContent = playing ? '⏸ pause' : '▶ play';
    });
    scrub.addEventListener('input', () => { time = +scrub.value; });
    speedSel.addEventListener('change', () => { speed = +speedSel.value; });
    followEl.addEventListener('change', () => { follow = followEl.checked; });
    pathEl.addEventListener('change', () => { showPath = pathEl.checked; });

    const draw = (ts: number) => {
      if (lastTs === 0) lastTs = ts;
      const dt = (ts - lastTs) / 1000;
      lastTs = ts;
      if (playing) {
        time += dt * speed;
        if (time > json.duration) time = 0;
        scrub.value = String(time.toFixed(2));
      }
      cam.applyWasd(ts);

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.02, 0.03, 0.05, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      const aspect = canvas.width / Math.max(1, canvas.height);
      let view: Mat4;
      const s = sampleAt(time);
      if (follow && !cam.wasdActive()) {
        // first-person follow: eye at player origin, look along viewangles (z-up world)
        const [pitch, yaw, roll] = s.ang;
        void roll;
        const rad = Math.PI / 180;
        const dir: [number, number, number] = [
          Math.cos(pitch * rad) * Math.cos(yaw * rad) * -1,
          Math.cos(pitch * rad) * Math.sin(yaw * rad) * -1,
          Math.sin(pitch * rad),
        ];
        const eye = s.pos;
        view = mat4LookAt(eye[0], eye[1], eye[2], eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2], 0, 0, 1);
      } else {
        view = cam.viewMatrix();
      }
      const proj = mat4Perspective(Math.PI / 3, aspect, 1, 65536);
      const mvp = mat4Multiply(proj, view);

      // world
      if (wDraw && wBin && wIdxBuf) {
        gl.useProgram(texProg);
        gl.uniformMatrix4fv(mvpU, false, mvp);
        gl.bindBuffer(gl.ARRAY_BUFFER, wPosBuf);
        gl.vertexAttribPointer(posA, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, wUvBuf);
        gl.vertexAttribPointer(uvA, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, wLightBuf);
        gl.vertexAttribPointer(lightA, 3, gl.FLOAT, false, 0, 0);
        gl.enableVertexAttribArray(posA);
        gl.enableVertexAttribArray(uvA);
        gl.enableVertexAttribArray(lightA);
        for (const t of wDraw.textures) {
          if (!t.valid || t.indexCount === 0) continue;
          const tex = worldTextures.get(wDraw.textures.indexOf(t));
          if (!tex) continue;
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wIdxBuf);
          gl.drawElements(gl.TRIANGLES, t.indexCount, gl.UNSIGNED_INT, t.firstIndex * 4);
        }
      }

      // path + marker
      gl.useProgram(lineProg);
      gl.uniformMatrix4fv(lineMVP, false, mvp);
      if (showPath) {
        gl.bindBuffer(gl.ARRAY_BUFFER, pathPosBuf);
        gl.vertexAttribPointer(linePos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, pathColBuf);
        gl.vertexAttribPointer(lineColor, 3, gl.FLOAT, false, 0, 0);
        gl.enableVertexAttribArray(linePos);
        gl.enableVertexAttribArray(lineColor);
        gl.drawArrays(gl.LINE_STRIP, 0, n);
      }
      // playhead cross
      const marker = new Float32Array([
        s.pos[0] - 12, s.pos[1], s.pos[2], 1, 0.2, 0.2,
        s.pos[0] + 12, s.pos[1], s.pos[2], 1, 0.2, 0.2,
        s.pos[0], s.pos[1] - 12, s.pos[2], 0.2, 1, 0.2,
        s.pos[0], s.pos[1] + 12, s.pos[2], 0.2, 1, 0.2,
        s.pos[0], s.pos[1], s.pos[2] - 12, 0.2, 0.2, 1,
        s.pos[0], s.pos[1], s.pos[2] + 12, 0.2, 0.2, 1,
      ]);
      gl.bindBuffer(gl.ARRAY_BUFFER, markerBuf);
      gl.bufferData(gl.ARRAY_BUFFER, marker, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(linePos, 3, gl.FLOAT, false, 24, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, markerBuf);
      gl.vertexAttribPointer(lineColor, 3, gl.FLOAT, false, 24, 12);
      gl.enableVertexAttribArray(linePos);
      gl.enableVertexAttribArray(lineColor);
      gl.drawArrays(gl.LINES, 0, 6);

      hud.textContent = `${time.toFixed(1)}s / ${json.duration.toFixed(1)}s · ${follow ? 'follow' : 'free'} camera · xyz ${s.pos.map(v => v.toFixed(0)).join(', ')}`;
    };
    this.stop = runScene({ gl, canvas, program: lineProg, drawFrame: draw, dispose: () => {} } as never);
  }

  dispose() {
    if (this.stop) {
      this.stop();
      this.stop = undefined;
    }
  }
}
