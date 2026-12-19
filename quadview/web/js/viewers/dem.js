import * as THREE from 'three';
import * as qp from '../../pkg/quadparse.js';
import { Scene3D, toolbar, body, warningsBar, buildRow } from '../scene.js';
import { buildBspMeshes } from './bsp.js';

const TAU = Math.PI * 2;
function angMod(a) { return ((a % TAU) + TAU) % TAU; }

export class DemViewer {
  constructor(content, node) {
    this.node = node;
    const dem = qp.parse_dem(node.buf);
    this.dem = dem;
    this.info = JSON.parse(dem.info_json());
    this.players = JSON.parse(dem.players_json());
    this.events = JSON.parse(dem.events_json());

    const bar = toolbar(content, `${node.label} — ${this.info.levelname || 'Quake demo'}`);
    this.bodyEl = body(content);
    warningsBar(content, dem.warnings());

    this.playing = false;
    this.speed = 1;
    this.demoTime = 0;
    this.cameraMode = 'free';
    this.showStatics = !this.mapFound;

    // tabs
    const tabs = document.createElement('div');
    tabs.className = 'tabs';
    bar.appendChild(tabs);
    const mk = (id, label) => {
      const btn = document.createElement('button');
      btn.className = 'tab-btn';
      btn.textContent = label;
      btn.addEventListener('click', () => this.showTab(id));
      tabs.appendChild(btn);
      return btn;
    };
    this.tabBtns = {
      replay: mk('replay', this.dem.entity_replay() ? 'Replay' : 'Info'),
      log: mk('log', `Log (${this.events.length})`),
      players: mk('players', `Players (${this.players.length})`),
    };
    this.tabBtns.replay.classList.add('active');

    this.panes = {};
    for (const id of ['replay', 'log', 'players']) {
      const pane = document.createElement('div');
      pane.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;';
      pane.hidden = true;
      this.bodyEl.appendChild(pane);
      this.panes[id] = pane;
    }

    this.buildReplay();
    this.buildLog();
    this.buildPlayers();
    this.showTab(this.dem.entity_replay() ? 'replay' : 'log');
  }

  findMapBuffer() {
    const arc = this.node.archive;
    const want = (this.info.models || [])[0];
    if (!arc || !want) return null;
    const entry = (arc.entries || []).find(
      (e) => e.name.toLowerCase() === want.toLowerCase() || e.name.toLowerCase().endsWith('/' + want.toLowerCase())
    );
    if (!entry) return null;
    try {
      return { buf: qp.archive_extract(arc.buf, arc.entries.indexOf(entry)), name: entry.name };
    } catch {
      return null;
    }
  }

  buildReplay() {
    const pane = this.panes.replay;
    const info = this.info;

    // control strip
    const controls = document.createElement('div');
    controls.className = 'demo-controls';
    pane.appendChild(controls);

    const playBtn = document.createElement('button');
    playBtn.className = 'tab-btn';
    playBtn.textContent = '▶ Play';
    playBtn.addEventListener('click', () => {
      this.playing = !this.playing;
      playBtn.textContent = this.playing ? '⏸ Pause' : '▶ Play';
    });
    controls.appendChild(playBtn);

    const scrub = document.createElement('input');
    scrub.type = 'range';
    scrub.min = 0;
    scrub.max = Math.max(info.duration, 0.01);
    scrub.step = 0.01;
    scrub.value = 0;
    scrub.style.flex = '1';
    scrub.addEventListener('input', () => {
      this.demoTime = parseFloat(scrub.value);
      this.renderAt(this.demoTime);
    });
    controls.appendChild(scrub);
    this.scrub = scrub;

    const timeLabel = document.createElement('span');
    timeLabel.style.cssText = 'min-width:90px;text-align:right;font-size:12px;';
    controls.appendChild(timeLabel);
    this.timeLabel = timeLabel;

    const speedSel = document.createElement('select');
    for (const s of [0.25, 0.5, 1, 2, 4, 8]) {
      const o = document.createElement('option');
      o.value = s;
      o.textContent = `${s}×`;
      if (s === 1) o.selected = true;
      speedSel.appendChild(o);
    }
    speedSel.addEventListener('change', () => { this.speed = parseFloat(speedSel.value); });
    controls.appendChild(speedSel);

    const camSel = document.createElement('select');
    for (const [id, label] of [['free', 'Free camera'], ['pov', 'First person (POV)']]) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = label;
      camSel.appendChild(o);
    }
    camSel.addEventListener('change', () => {
      this.cameraMode = camSel.value;
      if (this.cameraMode === 'free' && this.scene) {
        this.scene.controls.enabled = !this.scene.flyEnabled();
      }
    });
    controls.appendChild(camSel);

    const stChk = document.createElement('label');
    stChk.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;';
    const stBox = document.createElement('input');
    stBox.type = 'checkbox';
    stBox.addEventListener('change', () => {
      this.showStatics = stBox.checked;
      this.renderAt(this.demoTime);
    });
    stChk.appendChild(stBox);
    stChk.appendChild(document.createTextNode('statics'));
    controls.appendChild(stChk);

    // 3D scene
    this.scene = new Scene3D(pane);
    this.mapFound = null;
    this.scene.onFrame = (dt) => {
      if (!this.playing) return;
      this.demoTime += dt * this.speed;
      if (this.demoTime > this.info.duration) {
        this.demoTime = this.info.duration;
        this.playing = false;
        const btn = pane.querySelector('.demo-controls button');
        if (btn) btn.textContent = '▶ Play';
      }
      this.scrub.value = this.demoTime;
      this.renderAt(this.demoTime);
    };

    if (this.dem.entity_replay()) {
      const mapBuf = this.findMapBuffer();
      if (mapBuf) {
        try {
          const bsp = qp.parse_bsp(mapBuf.buf);
          const { group, glTextures } = buildBspMeshes(bsp, 'hybrid');
          this.scene.scene.add(group);
          this.glTextures = glTextures;
          this.mapFound = mapBuf.name;
          const box = new THREE.Box3().setFromObject(group);
          this.scene.fitToBox(box);
          const size = box.getSize(new THREE.Vector3());
          this.scene.setFlySpeed(Math.max(size.length() / 8, 32));
          this.mapBounds = box;
          if (mapBuf) stBox.checked = false; // less clutter with a real map
        } catch (e) {
          this.scene.setInfo(`map ${mapBuf.name} failed to parse: ${e.message}`);
        }
      } else {
        this.scene.setInfo(`map ${info.models?.[0] || '?'} not found in this archive — showing entities only`);
        stBox.checked = true;
      }
      this.showStatics = stBox.checked;
      this.buildEntityBoxes();
      controls.appendChild(this.scene.flyToggleButton());
    } else {
      this.scene.dispose?.();
      this.scene = null;
      // metadata-only pane
      const meta = document.createElement('div');
      meta.className = 'img-view';
      meta.innerHTML = `
        <table class="texture-table"><tbody>
        ${buildRow('Map', `${info.levelname || '?'} (${info.models?.[0] || '?'})`)}
        ${buildRow('Protocol', info.protocol)}
        ${buildRow('Players', info.maxclients)}
        ${buildRow('Duration', `${info.duration.toFixed(1)} s`)}
        ${buildRow('Blocks', info.numBlocks)}
        ${buildRow('Model precaches', info.models.length)}
        ${buildRow('Sound precaches', info.sounds.length)}
        </tbody></table>`;
      pane.appendChild(meta);
    }
  }

  buildEntityBoxes() {
    const entGroup = new THREE.Group();
    this.entGroup = entGroup;
    this.scene.scene.add(entGroup);
    const boxGeo = new THREE.BoxGeometry(16, 16, 32);
    const staticGeo = new THREE.BoxGeometry(6, 6, 6);
    const matFor = (color) =>
      new THREE.MeshBasicMaterial({ color, wireframe: false, transparent: true, opacity: 0.75 });
    this.dynMats = {
      pov: matFor(0x35ff5a), // the viewed player
      player: matFor(0xffd234), // other players
      ent: matFor(0xff5a3c), // monsters/items etc
    };
    this.staticMat = new THREE.MeshBasicMaterial({ color: 0x8899bb, transparent: true, opacity: 0.5 });
    this.boxGeo = boxGeo;
    this.staticGeo = staticGeo;
    this.dynPool = [];
    this.staticBoxes = [];
    // static entities: constant for the whole demo
    const snums = this.dem.static_nums();
    const smeta = this.dem.static_meta();
    const sdata = this.dem.static_data();
    for (let i = 0; i < snums.length; i++) {
      const m = new THREE.Mesh(staticGeo, this.staticMat);
      m.position.set(sdata[i * 6], sdata[i * 6 + 1], sdata[i * 6 + 2] + 3);
      m.visible = false;
      entGroup.add(m);
      this.staticBoxes.push(m);
    }
  }

  frameAt(t) {
    const times = this.dem.frame_times();
    // binary search: last frame with time <= t
    let lo = 0;
    let hi = times.length - 1;
    if (hi < 0) return { idx: -1, frac: 0 };
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    let frac = 0;
    if (lo < times.length - 1) {
      const span = times[lo + 1] - times[lo];
      if (span > 0) frac = Math.min((t - times[lo]) / span, 1);
    }
    return { idx: lo, frac };
  }

  renderAt(t) {
    if (!this.dem.entity_replay() || !this.scene) return;
    const counts = this.dem.frame_counts();
    const nums = this.dem.ent_nums();
    const meta = this.dem.ent_meta();
    const data = this.dem.ent_data();
    const { idx, frac } = this.frameAt(t);
    const view = this.dem.view_entity();
    const maxclients = this.info.maxclients || 0;

    // per-frame offsets
    let base = 0;
    for (let i = 0; i < idx; i++) base += counts[i];
    const count = idx >= 0 ? counts[idx] : 0;

    const nextBase = base + count;
    const nextCount = idx >= 0 && idx + 1 < counts.length ? counts[idx + 1] : 0;

    const posOf = (i) => [data[i * 6], data[i * 6 + 1], data[i * 6 + 2]];
    const lerp3 = (a, b, f) => a + (b - a) * f;

    // hide extra pooled boxes
    let used = 0;
    const pool = this.dynPool;
    const ensureBox = (mat) => {
      if (used < pool.length) {
        const m = pool[used];
        m.material = mat;
        m.visible = true;
        return pool[used++];
      }
      const m = new THREE.Mesh(this.boxGeo, mat);
      pool.push(m);
      used++;
      this.entGroup.add(m);
      m.visible = true;
      return m;
    };

    if (idx >= 0) {
      for (let i = 0; i < count; i++) {
        const num = nums[base + i];
        const mat =
          num === view ? this.dynMats.pov : num <= maxclients ? this.dynMats.player : this.dynMats.ent;
        const m = ensureBox(mat);
        const p = posOf(base + i);
        // interpolate against same entity in the next frame
        let x = p[0], y = p[1], z = p[2];
        if (frac > 0 && i < nextCount) {
          // find matching entity num in next frame (entities stay sorted by num,
          // but be safe and scan)
          for (let j = 0; j < nextCount; j++) {
            if (nums[nextBase + j] === num) {
              const q = posOf(nextBase + j);
              x = lerp3(p[0], q[0], frac);
              y = lerp3(p[1], q[1], frac);
              z = lerp3(p[2], q[2], frac);
              break;
            }
          }
        }
        m.position.set(x, y, z + 16);
      }
    }
    for (let i = used; i < pool.length; i++) pool[i].visible = false;

    for (const b of this.staticBoxes) b.visible = this.showStatics;

    // POV camera
    if (this.cameraMode === 'pov' && idx >= 0) {
      const va = this.dem.frame_viewangles();
      const yaw = angMod(((va[idx * 3 + 1] || 0) * Math.PI) / 180);
      const pitch = ((va[idx * 3] || 0) * Math.PI) / 180;
      // find the view entity's position
      let eye = null;
      for (let i = 0; i < count; i++) {
        if (nums[base + i] === view) { eye = posOf(base + i); break; }
      }
      if (eye) {
        const cp = Math.cos(pitch);
        const dir = new THREE.Vector3(cp * Math.cos(yaw), cp * Math.sin(yaw), -Math.sin(pitch));
        this.scene.camera.up.set(0, 0, 1);
        this.scene.camera.position.set(eye[0], eye[1], eye[2] + 22);
        this.scene.camera.lookAt(
          new THREE.Vector3(eye[0] + dir.x * 100, eye[1] + dir.y * 100, eye[2] + 22 + dir.z * 100)
        );
        this.scene.controls.enabled = false;
      }
    } else if (this.cameraMode === 'free' && this.scene) {
      this.scene.camera.up.set(0, 1, 0);
      if (!this.scene.flyEnabled()) this.scene.controls.enabled = true;
    }

    if (this.timeLabel) {
      const health = this.dem.frame_health();
      const hp = idx >= 0 && idx < health.length ? health[idx] : '—';
      this.timeLabel.textContent = `${t.toFixed(1)}s / ${this.info.duration.toFixed(1)}s · ${hp} hp`;
    }
  }

  buildLog() {
    const pane = this.panes.log;
    const list = document.createElement('div');
    list.className = 'log-list';
    for (const ev of this.events) {
      const row = document.createElement('div');
      row.className = 'log-row';
      const kind = { print: '💬', centerprint: '🖥️', cmd: '⚙️', map: '🗺️', finale: '🏁', intermission: '🏁', disconnect: '❌' }[ev.kind] || '·';
      row.innerHTML = `<span class="log-time">${ev.time.toFixed(1)}s</span> <span>${kind}</span> <span class="log-text"></span>`;
      row.querySelector('.log-text').textContent = ev.text || ev.kind;
      if (ev.kind === 'centerprint') row.classList.add('center');
      list.appendChild(row);
    }
    pane.style.overflow = 'auto';
    pane.appendChild(list);
  }

  buildPlayers() {
    const pane = this.panes.players;
    const table = document.createElement('table');
    table.className = 'texture-table';
    table.innerHTML = '<thead><tr><th>Player</th><th class="num">Frags</th><th>Colors</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const p of this.players) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td></td>
        <td class="num">${p.frags}</td>
        <td><span class="chip" style="background:#${shirt(p.shirt)}88"></span><span class="chip" style="background:#${shirt(p.pants)}88"></span> ${p.shirt}/${p.pants}</td>`;
      tr.querySelector('td').textContent = p.name || '(unnamed)';
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    pane.style.overflow = 'auto';
    pane.appendChild(table);
  }

  showTab(id) {
    for (const k of Object.keys(this.panes)) this.panes[k].hidden = k !== id;
    for (const k of Object.keys(this.tabBtns)) this.tabBtns[k].classList.toggle('active', k === id);
    if (id === 'replay' && this.scene) this.scene.resize();
  }

  dispose() {
    this.playing = false;
    this.scene?.dispose();
  }
}

function shirt(c) {
  // Quake shirt/pants colors 0-13 -> approximate HTML color
  const cols = [
    '7f7f7f', '9b9b9b', 'b7b7b7', 'd3d3d3', '4c4c4c', 'efefef', '7f2020', 'a33c3c',
    'c75858', 'eb7474', '207f20', '3ca33c', '58c758', '74eb74',
  ];
  return cols[c] || '888888';
}
