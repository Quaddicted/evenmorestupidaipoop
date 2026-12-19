// Quake MDL (alias model) viewer

import { parseMdl, MdlInfo } from './wasm';
import { loadPalette, palToRgba, drawPalImage } from './palette';
import {
  OrbitCamera, compileProgram, makeTextureFromRgba, runScene,
  mat4Perspective, mat4Multiply, Bounds,
} from './glcore';

export class MdlViewer {
  private stop?: () => void;

  async render(container: HTMLElement, data: Uint8Array, name: string) {
    this.dispose();
    const pal = await loadPalette();
    const { json, bin } = await parseMdl(data);
    if (json.error) {
      container.innerHTML = `<div class="errbox">MDL error: ${json.error}</div>`;
      return;
    }
    container.innerHTML = `
      <div class="viewer-title">${name}</div>
      <div class="viewer-sub">Quake alias model (MDL v6) — ${json.numverts} vertices, ${json.numtris} triangles,
        ${json.skins.length} skin${json.skins.length !== 1 ? 's' : ''}, ${json.frames.length} frame${json.frames.length !== 1 ? 's' : ''},
        skin ${json.skinwidth}×${json.skinheight}</div>
      <div class="glwrap"><canvas class="gl"></canvas><div class="glhud"></div></div>
      <div class="glopts">
        <label>skin <select id="mdl-skin"></select></label>
        <label>frame <select id="mdl-frame"></select></label>
        <button id="mdl-play" class="ghost" style="padding:4px 10px">▶ play</button>
        <label>speed <input type="range" id="mdl-speed" min="2" max="60" value="10" step="1" style="width:80px" /></label>
        <label><input type="checkbox" id="mdl-wire" /> wireframe</label>
        <label>skin filter
          <select id="mdl-filter">
            <option value="nearest" selected>nearest (retro)</option>
            <option value="linear">linear</option>
          </select>
        </label>
        <span class="hint">drag = rotate · wheel = zoom</span>
      </div>
      <div class="txgrid" id="mdl-skins"></div>`;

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
      attribute float aShade;
      uniform mat4 uMVP;
      varying vec2 vUV;
      varying float vShade;
      void main() {
        gl_Position = uMVP * vec4(aPos, 1.0);
        vUV = aUV;
        vShade = aShade;
      }`;
    const FS = `
      precision mediump float;
      varying vec2 vUV;
      varying float vShade;
      uniform sampler2D uTex;
      void main() {
        gl_FragColor = vec4(texture2D(uTex, vUV).rgb * vShade, 1.0);
      }`;
    const program = compileProgram(gl, VS, FS);
    gl.useProgram(program);
    const uMVP = gl.getUniformLocation(program, 'uMVP');
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE); // quake mdl winding differs; we render double-sided

    // ---- build static mesh (uv + index), per-frame positions ----
    const { numverts, numtris, skinwidth, skinheight, scale, origin, stverts, triOffset } = json;
    // triangles in bin: { int facesfront; int vertindex[3] } each 16 bytes
    const triData = new DataView(bin.buffer, bin.byteOffset + triOffset);
    const FRONT = 0x0010;
    // Emit both sides (front + back with shifted UVs) so all skin halves are used
    const triIdx: number[] = [];
    const triBack: boolean[] = [];
    const triVerts: number[][] = [];
    for (let i = 0; i < numtris; i++) {
      const facesfront = triData.getInt32(i * 16, true);
      const v = [
        triData.getInt32(i * 16 + 4, true),
        triData.getInt32(i * 16 + 8, true),
        triData.getInt32(i * 16 + 12, true),
      ];
      if (v.some(x => x < 0 || x >= numverts)) continue;
      const back = (facesfront & FRONT) === 0;
      // front face
      triVerts.push(v); triBack.push(false); triIdx.push(triVerts.length - 1);
      // back face (reverse winding, shifted UVs)
      triVerts.push([v[0], v[2], v[1]]); triBack.push(true); triIdx.push(triVerts.length - 1);
    }

    // UVs per corner of each emitted triangle
    const uvs: number[] = [];
    for (let i = 0; i < triVerts.length; i++) {
      const back = triBack[i];
      for (const vi of triVerts[i]) {
        const [onseam, s0, t] = stverts[vi];
        let s = s0;
        if (back && (onseam & 0x0020) !== 0) s += skinwidth / 2; // on back side
        uvs.push((s + 0.5) / skinwidth, (t + 0.5) / skinheight);
      }
    }

    const uvArr = new Float32Array(uvs);
    // placeholder; real shading is per-frame normal-based lighting
    const shadeArr = new Float32Array(triIdx.length * 3).fill(1.0);
    const idxArr = new Uint16Array(triIdx.length * 3);
    for (let i = 0; i < triIdx.length; i++) {
      idxArr[i * 3] = i * 3;
      idxArr[i * 3 + 1] = i * 3 + 1;
      idxArr[i * 3 + 2] = i * 3 + 2;
    }

    const posBuf = gl.createBuffer()!;
    const uvBuf = gl.createBuffer()!;
    const shadeBuf = gl.createBuffer()!;
    const idxBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, uvArr, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, shadeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, shadeArr, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxArr, gl.STATIC_DRAW);

    // skin textures
    const skinTextures = json.skins.map(s =>
      makeTextureFromRgba(
        gl,
        palToRgba(bin.subarray(s.pixelOffset, s.pixelOffset + skinwidth * skinheight), pal),
        skinwidth, skinheight
      )
    );

    // compute vertex positions for a frame
    const buildPositions = (frameIdx: number): Float32Array => {
      const f = json.frames[frameIdx];
      const vdata = bin.subarray(f.vertOffset, f.vertOffset + numverts * 4);
      const out = new Float32Array(triIdx.length * 3 * 3);
      const vx = (vi: number, c: number) => {
        const b = vdata[vi * 4 + c];
        return origin[c] + scale[c] * b;
      };
      for (let i = 0; i < triIdx.length; i++) {
        const t = triVerts[triIdx[i]];
        for (let c = 0; c < 3; c++) {
          const corner = t[c];
          out[i * 9 + c * 3] = vx(corner, 0);
          out[i * 9 + c * 3 + 1] = vx(corner, 1);
          out[i * 9 + c * 3 + 2] = vx(corner, 2);
        }
      }
      return out;
    };

    // bounds from all frames (approx: use first frame bbox via bytes)
    let minb: [number, number, number] = [1e9, 1e9, 1e9];
    let maxb: [number, number, number] = [-1e9, -1e9, -1e9];
    const f0 = json.frames[0];
    const fdata = bin.subarray(f0.vertOffset, f0.vertOffset + 4 + numverts * 4);
    for (let vi = 0; vi < numverts; vi++) {
      for (let c = 0; c < 3; c++) {
        const val = origin[c] + scale[c] * fdata[vi * 4 + c];
        if (val < minb[c]) minb[c] = val;
        if (val > maxb[c]) maxb[c] = val;
      }
    }
    const bounds: Bounds = { min: minb, max: maxb };
    const cam = new OrbitCamera(canvas, bounds);

    // wireframe buffer
    const lineIdx = new Uint16Array(idxArr.length * 2);
    for (let t = 0; t < idxArr.length / 3; t++) {
      const a = idxArr[t * 3], b = idxArr[t * 3 + 1], c = idxArr[t * 3 + 2];
      const o = t * 6;
      lineIdx[o] = a; lineIdx[o + 1] = b;
      lineIdx[o + 2] = b; lineIdx[o + 3] = c;
      lineIdx[o + 4] = c; lineIdx[o + 5] = a;
    }
    const lineBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lineIdx, gl.STATIC_DRAW);

    // ---- controls ----
    const skinSel = container.querySelector('#mdl-skin') as HTMLSelectElement;
    const frameSel = container.querySelector('#mdl-frame') as HTMLSelectElement;
    const playBtn = container.querySelector('#mdl-play') as HTMLButtonElement;
    const speedEl = container.querySelector('#mdl-speed') as HTMLInputElement;
    const wireEl = container.querySelector('#mdl-wire') as HTMLInputElement;
    json.skins.forEach((_, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `skin ${i + 1}`;
      skinSel.appendChild(o);
    });
    json.frames.forEach((f, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `${i}: ${f.name || '(unnamed)'}`;
      frameSel.appendChild(o);
    });
    let skin = 0;
    let frame = 0;
    let playing = json.frames.length > 1;
    let fps = 10;
    let lastT = 0;
    skinSel.addEventListener('change', () => { skin = +skinSel.value; });
    frameSel.addEventListener('change', () => { frame = +frameSel.value; });
    speedEl.addEventListener('input', () => { fps = +speedEl.value; });
    const filterEl = container.querySelector('#mdl-filter') as HTMLSelectElement;
    filterEl.addEventListener('change', () => {
      const lin = filterEl.value === 'linear';
      for (const tex of skinTextures) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, lin ? gl.LINEAR : gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, lin ? gl.LINEAR : gl.NEAREST);
      }
    });

    const setPlay = (p: boolean) => {
      playing = p;
      playBtn.textContent = p ? '⏸ pause' : '▶ play';
    };
    playBtn.addEventListener('click', () => setPlay(!playing));
    if (playing) setPlay(true);

    // skin cards
    const skinGrid = container.querySelector('#mdl-skins') as HTMLElement;
    json.skins.forEach((s, i) => {
      const card = document.createElement('div');
      card.className = 'txcard';
      const c = document.createElement('canvas');
      drawPalImage(c, bin.subarray(s.pixelOffset, s.pixelOffset + skinwidth * skinheight), pal, skinwidth, skinheight, 128);
      card.appendChild(c);
      const lbl = document.createElement('div');
      lbl.className = 'lbl';
      lbl.textContent = `skin ${i + 1}${s.group > 1 ? ` (group of ${s.group})` : ''}`;
      card.appendChild(lbl);
      card.addEventListener('click', () => { skin = i; skinSel.value = String(i); });
      skinGrid.appendChild(card);
    });

    const aPos = gl.getAttribLocation(program, 'aPos');
    const aUV = gl.getAttribLocation(program, 'aUV');
    const aShade = gl.getAttribLocation(program, 'aShade');

    const draw = (time: number) => {
      cam.applyWasd(time);
      if (playing && json.frames.length > 1) {
        if (lastT === 0) lastT = time;
        const elapsed = (time - lastT) / 1000;
        const advance = Math.floor(elapsed * fps);
        if (advance > 0) {
          frame = (frame + advance) % json.frames.length;
          frameSel.value = String(frame);
          lastT = time;
        }
      } else {
        lastT = time;
      }
      const positions = buildPositions(frame);
      // per-triangle directional lighting
      const light = [0.45, 0.5, 0.74];
      const shades = new Float32Array(triIdx.length * 3);
      for (let i = 0; i < triIdx.length; i++) {
        const o = i * 9;
        const ux = positions[o + 3] - positions[o], uy = positions[o + 4] - positions[o + 1], uz = positions[o + 5] - positions[o + 2];
        const vx = positions[o + 6] - positions[o], vy = positions[o + 7] - positions[o + 1], vz = positions[o + 8] - positions[o + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        let d = Math.abs(nx * light[0] + ny * light[1] + nz * light[2]);
        const shade = 0.45 + 0.75 * d;
        for (let c = 0; c < 3; c++) shades[i * 3 + c] = shade;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, shadeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, shades, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.02, 0.03, 0.05, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const proj = mat4Perspective(
        Math.PI / 3, canvas.width / Math.max(1, canvas.height), 0.1, 32768
      );
      gl.uniformMatrix4fv(uMVP, false, mat4Multiply(proj, cam.viewMatrix()));
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, shadeBuf);
      gl.vertexAttribPointer(aShade, 1, gl.FLOAT, false, 0, 0);
      gl.enableVertexAttribArray(aPos);
      gl.enableVertexAttribArray(aUV);
      gl.enableVertexAttribArray(aShade);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, skinTextures[skin] ?? skinTextures[0]);
      if (wireEl.checked) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineBuf);
        gl.drawElements(gl.LINES, lineIdx.length, gl.UNSIGNED_SHORT, 0);
      } else {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
        gl.drawElements(gl.TRIANGLES, idxArr.length, gl.UNSIGNED_SHORT, 0);
      }
      hud.textContent = `frame ${frame}/${json.frames.length}${json.frames[frame]?.name ? ` “${json.frames[frame].name}”` : ''}`;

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
