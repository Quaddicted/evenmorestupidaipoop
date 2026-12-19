import * as THREE from 'three';
import * as qp from '../../pkg/quadparse.js';
import { Scene3D, toolbar, body, rgbaToCanvas, warningsBar, applyFilterMode, filterModeSelect } from '../scene.js';

export class MdlViewer {
  constructor(content, node) {
    const mdl = qp.parse_mdl(node.buf);
    this.mdl = mdl;

    const bar = toolbar(content, `${node.label} — Quake MDL`);
    this.body = body(content);
    warningsBar(content, mdl.warnings());

    const sw = mdl.skin_width();
    const sh = mdl.skin_height();
    const skinBytes = sw * sh * 4;
    this.skins = [];
    for (let i = 0; i < mdl.num_skins(); i++) {
      this.skins.push(mdl.skin_pixels().subarray(i * skinBytes, (i + 1) * skinBytes));
    }
    this.frames = mdl.num_frames();
    this.names = mdl.frame_names();
    this.times = mdl.frame_times();
    this.allPositions = mdl.positions();
    this.indices = mdl.indices();
    this.nv = mdl.num_verts();
    this.cornerCount = this.indices.length;
    this.frameSize = this.nv * 3;

    // scene
    this.scene = new Scene3D(this.body);
    const scene = this.scene.scene;
    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const sun = new THREE.DirectionalLight(0xffffff, 0.9);
    sun.position.set(0.6, 1, 0.8);
    scene.add(sun);

    // geometry: non-indexed, per-corner uvs
    const uvs = mdl.uvs();
    this.glTextures = [];
    this.filterMode = 'hybrid';
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(this.cornerCount * 3), 3);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs.slice(), 2));
    const tex = this.makeSkinTexture(0);
    this.material = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    scene.add(this.mesh);
    this.setFrame(0);
    this.geo.computeVertexNormals();
    const box = new THREE.Box3().setFromObject(this.mesh);
    this.scene.fitToBox(box);
    const size = box.getSize(new THREE.Vector3());
    this.scene.setInfo(`${this.frames} frames · ${mdl.num_skins()} skins · skin ${sw}×${sh} · size ${size.x.toFixed(1)}×${size.y.toFixed(1)}×${size.z.toFixed(1)} units`);

    this.buildControls(bar);
    this.playing = true;
    this.frameTimer = 0;
    this.scene.onFrame = (dt) => {
      if (!this.playing) return;
      this.frameTimer += dt;
      const dur = this.times[this.frame] || 0.1;
      if (this.frameTimer >= dur) {
        this.frameTimer = 0;
        this.setFrame((this.frame + 1) % this.frames);
      }
    };
  }

  makeSkinTexture(i) {
    const sw = this.mdl.skin_width();
    const sh = this.mdl.skin_height();
    const canvas = rgbaToCanvas(this.skins[i], sw, sh);
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.glTextures.push(tex);
    return tex;
  }

  setFrame(i) {
    this.frame = i;
    const base = i * this.frameSize;
    const src = this.allPositions;
    const dst = this.posAttr.array;
    const idx = this.indices;
    for (let c = 0; c < this.cornerCount; c++) {
      const v = idx[c] * 3;
      dst[c * 3] = src[base + v];
      dst[c * 3 + 1] = src[base + v + 1];
      dst[c * 3 + 2] = src[base + v + 2];
    }
    this.posAttr.needsUpdate = true;
    this.geo.computeVertexNormals();
    if (this.frameLabel) this.frameLabel.textContent = `${this.names[i] || i} (${i + 1}/${this.frames})`;
    if (this.frameSlider && +this.frameSlider.value !== i) this.frameSlider.value = i;
  }

  buildControls(bar) {
    const wrap = document.createElement('span');
    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.gap = '8px';

    if (this.skins.length > 1) {
      const sel = document.createElement('select');
      this.skins.forEach((_, i) => {
        const o = document.createElement('option');
        o.value = i; o.textContent = `skin ${i + 1}`;
        sel.appendChild(o);
      });
      sel.addEventListener('change', () => {
        const old = this.material.map;
        this.material.map = this.makeSkinTexture(+sel.value);
        applyFilterMode([this.material.map], this.filterMode);
        this.material.needsUpdate = true;
        if (old) {
          this.glTextures = this.glTextures.filter((t) => t !== old);
          old.dispose();
        }
      });
      wrap.appendChild(sel);
    }

    wrap.appendChild(
      filterModeSelect(this.filterMode, (mode) => {
        this.filterMode = mode;
        applyFilterMode(this.glTextures, mode);
      })
    );
    wrap.appendChild(this.scene.flyToggleButton());

    const play = document.createElement('button');
    play.textContent = '❚❚';
    play.addEventListener('click', () => {
      this.playing = !this.playing;
      play.textContent = this.playing ? '❚❚' : '▶';
    });
    wrap.appendChild(play);

    this.frameSlider = document.createElement('input');
    this.frameSlider.type = 'range';
    this.frameSlider.min = 0;
    this.frameSlider.max = this.frames - 1;
    this.frameSlider.value = 0;
    this.frameSlider.addEventListener('input', () => {
      this.playing = false;
      play.textContent = '▶';
      this.setFrame(+this.frameSlider.value);
    });
    wrap.appendChild(this.frameSlider);

    this.frameLabel = document.createElement('span');
    this.frameLabel.style.fontFamily = 'monospace';
    this.frameLabel.style.fontSize = '12px';
    wrap.appendChild(this.frameLabel);

    const wire = document.createElement('label');
    wire.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;';
    const wc = document.createElement('input');
    wc.type = 'checkbox';
    wc.addEventListener('change', () => { this.material.wireframe = wc.checked; });
    wire.appendChild(wc);
    wire.appendChild(document.createTextNode('wireframe'));
    wrap.appendChild(wire);

    bar.appendChild(wrap);
    this.frameLabel.textContent = `${this.names[0] || 0} (1/${this.frames})`;
  }

  dispose() {
    this.scene?.dispose();
  }
}
