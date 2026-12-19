import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export class Scene3D {
  constructor(container) {
    this.container = container;
    const wrap = document.createElement('div');
    wrap.className = 'canvas-wrap';
    container.appendChild(wrap);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    wrap.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x101218);

    this.camera = new THREE.PerspectiveCamera(70, 1, 1, 1e7);
    this.camera.position.set(256, 192, 256);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    this.info = document.createElement('div');
    this.info.className = 'render-info';
    wrap.appendChild(this.info);

    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(wrap);
    }
    this.resize();

    this._clock = new THREE.Clock();
    this._raf = () => {
      this._id = requestAnimationFrame(this._raf);
      const dt = this._clock.getDelta();
      this.controls.update();
      if (this.onFrame) this.onFrame(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this._raf();
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  fitToBox(box) {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() || 256;
    const dist = size * 0.9;
    this.controls.target.copy(center);
    this.camera.position.set(center.x + dist * 0.6, center.y + dist * 0.5, center.z + dist * 0.6);
    this.camera.near = Math.max(size / 1000, 0.1);
    this.camera.far = size * 100;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  setInfo(text) { this.info.textContent = text; }

  dispose() {
    cancelAnimationFrame(this._id);
    window.removeEventListener('resize', this._resize);
    this._ro?.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => { m.map?.dispose(); m.dispose(); });
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

export function rgbaToCanvas(rgba, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  img.data.set(rgba.subarray(0, w * h * 4));
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function toolbar(content, title) {
  const bar = document.createElement('div');
  bar.className = 'viewer-toolbar';
  bar.innerHTML = `<span class="title">${title}</span>`;
  content.appendChild(bar);
  return bar;
}

// Texture filtering modes for the 3D viewers.
export const FILTER_MODES = [
  { id: 'hybrid', label: 'Crisp (nearest + mipmaps)' },
  { id: 'nearest', label: 'Pixelated (nearest, no mipmaps)' },
  { id: 'linear', label: 'Smoothed (linear + mipmaps)' },
];

export function applyFilterMode(textures, mode) {
  const mag = mode === 'linear' ? THREE.LinearFilter : THREE.NearestFilter;
  const min =
    mode === 'nearest'
      ? THREE.NearestFilter
      : mode === 'linear'
        ? THREE.LinearMipmapLinearFilter
        : THREE.LinearMipmapLinearFilter; // hybrid: smooth far, crisp near
  for (const tex of textures) {
    tex.magFilter = mag;
    tex.minFilter = min;
    tex.needsUpdate = true;
  }
}

export function filterModeSelect(current, onChange) {
  const wrap = document.createElement('label');
  wrap.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;';
  const span = document.createElement('span');
  span.textContent = 'Filtering:';
  const sel = document.createElement('select');
  for (const m of FILTER_MODES) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.label;
    if (m.id === current) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.appendChild(span);
  wrap.appendChild(sel);
  return wrap;
}

export function body(content) {
  const b = document.createElement('div');
  b.className = 'viewer-body';
  content.appendChild(b);
  return b;
}

export function warningsBar(content, text) {
  if (!text) return;
  const w = document.createElement('div');
  w.className = 'warnings';
  w.textContent = text;
  content.appendChild(w);
}
