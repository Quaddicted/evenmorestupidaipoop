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
      this._updateFly(dt);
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

  /// --- WASD fly mode ---
  /// Click the canvas to lock the pointer, then fly with WASD + mouse look.
  /// Space/C or Q/E move up/down, Shift boosts, Esc returns to orbit mode.
  enableFlyMode() {
    if (this._fly) return;
    this._fly = { keys: new Set(), yaw: 0, pitch: 0 };
    const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this._fly.yaw = e.y;
    this._fly.pitch = e.x;
    this.controls.enabled = false;
    const canvas = this.renderer.domElement;
    canvas.style.cursor = 'crosshair';
    this._flyLock = () => canvas.requestPointerLock();
    canvas.addEventListener('click', this._flyLock);
    this._flyKey = (ev) => {
      if (ev.repeat) return;
      const k = ev.code;
      if (document.pointerLockElement === canvas) {
        if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyC', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(k)) {
          this._fly.keys.add(k);
          if (k === 'Space') ev.preventDefault();
        }
      }
    };
    this._flyKeyUp = (ev) => this._fly.keys.delete(ev.code);
    this._flyLook = (ev) => {
      if (document.pointerLockElement !== canvas) return;
      this._fly.yaw -= ev.movementX * 0.0022;
      this._fly.pitch -= ev.movementY * 0.0022;
      const lim = Math.PI / 2 - 0.01;
      this._fly.pitch = Math.max(-lim, Math.min(lim, this._fly.pitch));
    };
    this._flyLockChange = () => {
      if (document.pointerLockElement === canvas) {
        this.setInfo('WASD move · Space/C up · Q/E down · Shift fast · Esc exit fly mode');
      } else {
        this.setInfo(this._infoText || '');
      }
    };
    window.addEventListener('keydown', this._flyKey);
    window.addEventListener('keyup', this._flyKeyUp);
    document.addEventListener('mousemove', this._flyLook);
    document.addEventListener('pointerlockchange', this._flyLockChange);
  }

  disableFlyMode() {
    if (!this._fly) return;
    const canvas = this.renderer.domElement;
    canvas.style.cursor = '';
    canvas.removeEventListener('click', this._flyLock);
    window.removeEventListener('keydown', this._flyKey);
    window.removeEventListener('keyup', this._flyKeyUp);
    document.removeEventListener('mousemove', this._flyLook);
    document.removeEventListener('pointerlockchange', this._flyLockChange);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    this._fly = null;
    this.controls.enabled = true;
    this.setInfo(this._infoText || '');
  }

  flyEnabled() {
    return !!this._fly;
  }

  /// Fly speed (world units per second); defaults to something scene-sized.
  setFlySpeed(v) { this._flySpeed = v; }

  _updateFly(dt) {
    if (!this._fly || document.pointerLockElement !== this.renderer.domElement) return;
    const f = this._fly;
    this.camera.quaternion.setFromEuler(new THREE.Euler(f.pitch, f.yaw, 0, 'YXZ'));
    const speed = (this._flySpeed || 320) * (f.keys.has('ShiftLeft') || f.keys.has('ShiftRight') ? 4 : 1);
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const right = new THREE.Vector3().crossVectors(dir, this.camera.up).normalize();
    const up = this.camera.up.clone();
    const move = new THREE.Vector3();
    if (f.keys.has('KeyW')) move.add(dir);
    if (f.keys.has('KeyS')) move.sub(dir);
    if (f.keys.has('KeyD')) move.add(right);
    if (f.keys.has('KeyA')) move.sub(right);
    if (f.keys.has('Space') || f.keys.has('KeyC')) move.add(up);
    if (f.keys.has('KeyQ') || f.keys.has('KeyE')) move.sub(up);
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(speed * dt);
      this.camera.position.add(move);
    }
  }

  setInfo(text) {
    this._infoText = text;
    this.info.textContent = text;
  }

  /// A small toolbar button that toggles fly mode.
  flyToggleButton() {
    const btn = document.createElement('button');
    btn.className = 'tab-btn';
    btn.textContent = 'Fly (WASD)';
    btn.title = 'Click the 3D view, then fly with WASD';
    btn.addEventListener('click', () => {
      if (this.flyEnabled()) {
        this.disableFlyMode();
        btn.classList.remove('active');
      } else {
        this.enableFlyMode();
        btn.classList.add('active');
      }
    });
    return btn;
  }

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

/// One <tr> with a label and value cell, for small info tables.
export function buildRow(label, value) {
  return `<tr><td class="num" style="text-align:left;padding-right:24px"><strong>${label}</strong></td><td>${value}</td></tr>`;
}

export function warningsBar(content, text) {
  if (!text) return;
  const w = document.createElement('div');
  w.className = 'warnings';
  w.textContent = text;
  content.appendChild(w);
}
