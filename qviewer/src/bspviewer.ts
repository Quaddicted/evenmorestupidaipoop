// Quake BSP v29 3D viewer + texture coverage panel

import { parseBsp, BspInfo } from './wasm';
import { loadPalette, palToRgba, drawPalImage, PALETTE } from './palette';
import {
  OrbitCamera, compileProgram, makeTextureFromRgba, runScene,
  mat4Perspective, mat4Multiply,
} from './glcore';

export class BspViewer {
  private stop?: () => void;

  async render(container: HTMLElement, data: Uint8Array, name: string, litData?: Uint8Array) {
    this.dispose();
    const pal = await loadPalette();
    const { json, bin } = await parseBsp(data, litData);
    if (json.error) {
      container.innerHTML = `<div class="errbox">BSP error: ${json.error}</div>`;
      return;
    }
    container.innerHTML = `
      <div class="viewer-title">${name}</div>
      <div class="viewer-sub">${json.format === 'bsp29' ? 'Quake BSP v29' : json.format === 'bsp2' ? 'BSP2 (32-bit)' : 'BSP2-RMQ (2PSB magic)'} — ${json.numFaces} faces, ${json.numTextures} textures,
        total surface area ${Math.round(json.totalArea).toLocaleString()} units²${json.geo.hasLit ? ' · colored lighting (.lit applied)' : ''}</div>
      <div class="glwrap"><canvas class="gl"></canvas><div class="glhud"></div></div>
      <div class="glopts">
        <label><input type="checkbox" id="bsp-wire" /> wireframe</label>
        <label><input type="checkbox" id="bsp-iso" /> isolate selected texture</label>
        <label>texture filter
          <select id="bsp-filter">
            <option value="nearest" selected>nearest (retro)</option>
            <option value="linear">linear</option>
            <option value="mipmap">nearest + mipmaps</option>
          </select>
        </label>
        <span class="hint">drag = rotate · wheel = zoom · shift/right-drag = pan · WASD = fly (Q/E up/down, shift = boost) · click a texture row to highlight</span>
      </div>
      <div class="viewer-sub" style="margin-top:14px">Texture coverage — share of the map's total surface area each texture covers:</div>
      <table class="covtable"><thead>
        <tr><th>Texture</th><th>Size</th><th>Faces</th><th>Coverage</th><th>Area (units²)</th></tr>
      </thead><tbody></tbody></table>
    `;

    const canvas = container.querySelector('canvas') as HTMLCanvasElement;
    const hud = container.querySelector('.glhud') as HTMLElement;
    const gl = canvas.getContext('webgl', { antialias: true });
    if (!gl) {
      container.innerHTML = '<div class="errbox">WebGL is not available in this browser.</div>';
      return;
    }

    const VS = `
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
      }`;
    const FS = `
      precision mediump float;
      varying vec2 vUV;
      varying vec3 vLight;
      uniform sampler2D uTex;
      uniform float uDim;
      void main() {
        vec4 c = texture2D(uTex, vUV);
        vec3 lit = c.rgb * vLight;
        lit = mix(vec3(dot(lit, vec3(0.33, 0.45, 0.22))), lit, uDim);
        gl_FragColor = vec4(mix(lit * 0.15, lit, uDim), 1.0);
      }`;
    const program = compileProgram(gl, VS, FS);
    gl.useProgram(program);
    const uMVP = gl.getUniformLocation(program, 'uMVP');
    const uTex = gl.getUniformLocation(program, 'uTex');
    const uDim = gl.getUniformLocation(program, 'uDim');
    gl.uniform1i(uTex, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // buffers
    const pos = new Float32Array(bin.buffer, json.geo.posOffset, json.geo.posCount * 3);
    const uv = new Float32Array(bin.buffer, json.geo.uvOffset, json.geo.posCount * 2);
    const light = new Float32Array(bin.buffer, json.geo.lightOffset, json.geo.posCount * 3);
    const idx = new Uint32Array(bin.buffer, json.geo.idxOffset, json.geo.idxCount);
    const oe = gl.getExtension('OES_element_index_uint');

    const mkBuf = (arr: Float32Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      return b;
    };
    const posBuf = mkBuf(pos);
    const uvBuf = mkBuf(uv);
    const lightBuf = mkBuf(light);
    const idxBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    // wireframe index buffer: each triangle -> 3 edges
    const lineIdx = new Uint32Array(json.geo.idxCount * 2);
    for (let t = 0; t < json.geo.idxCount / 3; t++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      const o = t * 6;
      lineIdx[o] = a; lineIdx[o + 1] = b;
      lineIdx[o + 2] = b; lineIdx[o + 3] = c;
      lineIdx[o + 4] = c; lineIdx[o + 5] = a;
    }
    const lineBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lineIdx, gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(program, 'aPos');
    const aUV = gl.getAttribLocation(program, 'aUV');
    const aLight = gl.getAttribLocation(program, 'aLight');
    const bindAttribs = () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, lightBuf);
      gl.vertexAttribPointer(aLight, 3, gl.FLOAT, false, 0, 0);
      gl.enableVertexAttribArray(aPos);
      gl.enableVertexAttribArray(aUV);
      gl.enableVertexAttribArray(aLight);
    };

    // textures
    const textures = json.textures.filter(t => t.valid);
    const glTextures = new Map<number, WebGLTexture>();
    for (const t of textures) {
      const px = bin.subarray(t.pixelOffset, t.pixelOffset + t.width * t.height);
      glTextures.set(json.textures.indexOf(t), makeTextureFromRgba(gl, palToRgba(px, pal), t.width, t.height));
    }

    const cam = new OrbitCamera(canvas, json.bounds);

    // texture filter switcher
    let mipmapped = false;
    const applyFilter = (mode: string) => {
      for (const tex of glTextures.values()) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        if (mode === 'mipmap') {
          if (!mipmapped) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.generateMipmap(gl.TEXTURE_2D);
          }
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        } else if (mode === 'linear') {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        } else {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        }
        mipmapped = mode === 'mipmap';
      }
    };

    // controls
    let wire = false;
    let isolate = false;
    let selected = -1;
    const wireEl = container.querySelector('#bsp-wire') as HTMLInputElement;
    const isoEl = container.querySelector('#bsp-iso') as HTMLInputElement;
    wireEl.addEventListener('change', () => { wire = wireEl.checked; });
    const filterEl = container.querySelector('#bsp-filter') as HTMLSelectElement;
    filterEl.addEventListener('change', () => applyFilter(filterEl.value));
    isoEl.addEventListener('change', () => { isolate = isoEl.checked; });

    // coverage table (sorted by coverage)
    const tbody = container.querySelector('.covtable tbody') as HTMLElement;
    const sorted = textures
      .map((t, i) => ({ t, ti: json.textures.indexOf(t) }))
      .sort((a, b) => b.t.pct - a.t.pct);
    for (const { t, ti } of sorted) {
      const tr = document.createElement('tr');
      tr.className = 'covrow';
      tr.innerHTML = `
        <td><canvas class="covthumb"></canvas></td>
        <td class="covname">${t.name}<br><span class="kv">${t.width}×${t.height}</span></td>
        <td>${t.faces}</td>
        <td><div style="display:flex;align-items:center;gap:8px">
            <span class="covpct">${t.pct.toFixed(2)}%</span>
            <div class="covbar"><div style="width:${Math.min(100, t.pct).toFixed(1)}%"></div></div>
          </div></td>
        <td>${Math.round(t.area).toLocaleString()}</td>`;
      const thumb = tr.querySelector('canvas') as HTMLCanvasElement;
      drawPalImage(thumb, bin.subarray(t.pixelOffset, t.pixelOffset + t.width * t.height), pal, t.width, t.height, 48);
      tr.addEventListener('click', () => {
        if (selected === ti) {
          selected = -1;
          tr.classList.remove('selected');
        } else {
          container.querySelectorAll('.covrow.selected').forEach(e => e.classList.remove('selected'));
          selected = ti;
          tr.classList.add('selected');
        }
      });
      tbody.appendChild(tr);
    }

    const drawTextures = textures.filter(t => t.indexCount > 0).map(t => ({ t, ti: json.textures.indexOf(t) }));
    const draw = (time: number) => {
      cam.applyWasd(time);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.02, 0.03, 0.05, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const proj = mat4Perspective(
        Math.PI / 3, canvas.width / Math.max(1, canvas.height), 1, 65536
      );
      const mvp = mat4Multiply(proj, cam.viewMatrix());
      gl.uniformMatrix4fv(uMVP, false, mvp);
      bindAttribs();
      for (const { t, ti } of drawTextures) {
        const dim = (isolate && selected >= 0 && ti !== selected) ? 0.0 : 1.0;
        gl.uniform1f(uDim, dim);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glTextures.get(ti)!);
        if (wire) {
          gl.uniform1f(uDim, 0.6);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineBuf);
          gl.drawElements(gl.LINES, t.indexCount * 2, gl.UNSIGNED_INT, t.firstIndex * 4);
        } else {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
          gl.drawElements(gl.TRIANGLES, t.indexCount, gl.UNSIGNED_INT, t.firstIndex * 4);
        }
      }
      const selName = selected >= 0 ? json.textures[selected].name : '—';
      hud.textContent =
        `${Math.round(json.bounds.max[0] - json.bounds.min[0])}×${Math.round(json.bounds.max[1] - json.bounds.min[1])}×${Math.round(json.bounds.max[2] - json.bounds.min[2])} units · ` +
        `${json.geo.posCount.toLocaleString()} verts · ${json.geo.idxCount.toLocaleString()} tris` +
        (selected >= 0 ? ` · selected: ${selName}` : '');
    };
    this.stop = runScene({ gl, canvas, program, drawFrame: draw, dispose: () => {} } as never);
  }

  dispose() {
    if (this.stop) {
      this.stop();
      this.stop = undefined;
    }
  }
}
