// Minimal WebGL helpers: mat4 + shader utils + orbit camera

export type Mat4 = Float32Array;

export function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function mat4Perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function mat4Translate(x: number, y: number, z: number): Mat4 {
  const m = mat4Identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

export function mat4LookAt(
  ex: number, ey: number, ez: number,
  tx: number, ty: number, tz: number,
  ux: number, uy: number, uz: number
): Mat4 {
  let fx = tx - ex, fy = ty - ey, fz = tz - ez;
  let l = Math.hypot(fx, fy, fz) || 1;
  fx /= l; fy /= l; fz /= l;
  let rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
  l = Math.hypot(rx, ry, rz) || 1;
  rx /= l; ry /= l; rz /= l;
  const upx = ry * fz - rz * fy, upy = rz * fx - rx * fz, upz = rx * fy - ry * fx;
  const m = new Float32Array(16);
  m[0] = rx; m[4] = ry; m[8] = rz;
  m[1] = upx; m[5] = upy; m[9] = upz;
  m[2] = -fx; m[6] = -fy; m[10] = -fz;
  m[12] = -(rx * ex + ry * ey + rz * ez);
  m[13] = -(upx * ex + upy * ey + upz * ez);
  m[14] = fx * ex + fy * ey + fz * ez;
  m[15] = 1;
  return m;
}

export interface Bounds { min: [number, number, number]; max: [number, number, number] }

/** Orbit camera (z-up): drag rotates, wheel zooms, right/shift-drag pans. */
export class OrbitCamera {
  az = Math.PI * 0.25;
  el = 0.45;
  dist = 400;
  target: [number, number, number] = [0, 0, 0];
  private keys = new Set<string>();
  private lastMoveTs = 0;
  constructor(public canvas: HTMLCanvasElement, bounds?: Bounds) {
    if (bounds) this.fit(bounds);
    this.wasdInit();
    let mode = 0;
    let lx = 0, ly = 0;
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      mode = (e.button === 0 && !e.shiftKey) ? 1 : 2;
      lx = e.clientX; ly = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointerup', e => {
      mode = 0;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    canvas.addEventListener('pointermove', e => {
      if (!mode) return;
      const dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      if (mode === 1) {
        this.az -= dx * 0.008;
        this.el = Math.max(-1.55, Math.min(1.55, this.el + dy * 0.008));
      } else {
        const s = this.dist * 0.0016;
        const ce = Math.cos(this.el), se = Math.sin(this.el);
        const ca = Math.cos(this.az), sa = Math.sin(this.az);
        // forward = direction from eye to target
        const fwd = [-ce * ca, -ce * sa, -se];
        // camera right = fwd x up(z) normalized
        let rx = fwd[1] * 1 - 0, ry = -fwd[0] * 1, rz = 0;
        const rl = Math.hypot(rx, ry) || 1;
        rx /= rl; ry /= rl;
        // camera up = right x fwd
        const ux = ry * fwd[2] - 0, uy = 0 - rx * fwd[2], uz = rx * fwd[1] - ry * fwd[0];
        this.target[0] += (-rx * dx - ux * dy) * s;
        this.target[1] += (-ry * dx - uy * dy) * s;
        this.target[2] += (-rz * dx - uz * dy) * s;
      }
    });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.dist *= Math.exp(e.deltaY * 0.0012);
      this.dist = Math.max(this.dist * 0.5, 1);
    }, { passive: false });
  }
  fit(b: Bounds) {
    this.target = [
      (b.min[0] + b.max[0]) / 2,
      (b.min[1] + b.max[1]) / 2,
      (b.min[2] + b.max[2]) / 2,
    ];
    const d = Math.max(
      b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2], 32
    );
    this.dist = d * 1.6;
  }
  // WASD fly navigation: W/S forward/back, A/D strafe, R/F or Q/E up/down,
  // Shift boosts. Applied from the render loop via applyWasd(timeMs).
  private wasdInit() {
    window.addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }
  wasdActive(): boolean {
    return ['w', 'a', 's', 'd', 'r', 'f', 'q', 'e'].some(k => this.keys.has(k));
  }
  applyWasd(timeMs: number) {
    if (this.lastMoveTs === 0) this.lastMoveTs = timeMs;
    const dt = Math.min(0.1, (timeMs - this.lastMoveTs) / 1000);
    this.lastMoveTs = timeMs;
    if (!this.wasdActive()) return;
    const ce = Math.cos(this.el), se = Math.sin(this.el);
    const ca = Math.cos(this.az), sa = Math.sin(this.az);
    // camera basis: forward (from eye toward target), right, up(z)
    const fwd: [number, number, number] = [-ce * ca, -ce * sa, -se];
    let rx = fwd[1], ry = -fwd[0];
    const rl = Math.hypot(rx, ry) || 1;
    rx /= rl; ry /= rl;
    const ux = ry * fwd[2], uy = -rx * fwd[2], uz = rx * fwd[1] - ry * fwd[0];
    const speed = (this.keys.has('shift') ? 4 : 1) * Math.max(this.dist * 0.6, 20) * dt;
    const move = (v: [number, number, number], k: number) => {
      this.target[0] += v[0] * k;
      this.target[1] += v[1] * k;
      this.target[2] += v[2] * k;
    };
    if (this.keys.has('w')) move(fwd, speed);
    if (this.keys.has('s')) move(fwd, -speed);
    if (this.keys.has('d')) move([rx, ry, 0], speed);
    if (this.keys.has('a')) move([rx, ry, 0], -speed);
    if (this.keys.has('e') || this.keys.has('r')) move([ux, uy, uz], speed);
    if (this.keys.has('q') || this.keys.has('f')) move([ux, uy, uz], -speed);
  }
  viewMatrix(): Mat4 {
    const ce = Math.cos(this.el), se = Math.sin(this.el);
    const ca = Math.cos(this.az), sa = Math.sin(this.az);
    const ex = this.target[0] + this.dist * ce * ca;
    const ey = this.target[1] + this.dist * ce * sa;
    const ez = this.target[2] + this.dist * se;
    return mat4LookAt(ex, ey, ez, this.target[0], this.target[1], this.target[2], 0, 0, 1);
  }
}

export interface GlScene {
  gl: WebGLRenderingContext;
  canvas: HTMLCanvasElement;
  program: WebGLProgram;
  drawFrame(ts: number): void;
  dispose(): void;
}

export function compileProgram(gl: WebGLRenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const mk = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error('shader: ' + gl.getShaderInfoLog(sh));
    }
    return sh;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('link: ' + gl.getProgramInfoLog(p));
  }
  return p;
}

export function makeTextureFromRgba(gl: WebGLRenderingContext, rgba: Uint8Array, w: number, h: number): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  // WebGL1: non-power-of-two textures must clamp, or the texture is incomplete (renders black)
  const isWebgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const pot = (n: number) => (n & (n - 1)) === 0;
  const wrap = isWebgl2 || (pot(w) && pot(h)) ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return tex;
}

/** Wire render loop with resize handling; returns a stop() function. */
export function runScene(scene: GlScene): () => void {
  const { canvas } = scene;
  const loop = (ts: number) => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.floor(w * dpr)), ph = Math.max(1, Math.floor(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    scene.drawFrame(ts);
    raf = requestAnimationFrame(loop);
  };
  let raf = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(raf);
}
