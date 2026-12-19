import * as THREE from 'three';
import * as qp from '../../pkg/quadparse.js';
import { Scene3D, toolbar, body, rgbaToCanvas, warningsBar, applyFilterMode, filterModeSelect } from '../scene.js';

export class BspViewer {
  constructor(content, node, lit) {
    this.node = node;
    const bsp = lit ? qp.parse_bsp_with_lit(node.buf, lit) : qp.parse_bsp(node.buf);
    this.bsp = bsp;
    this.textures = JSON.parse(bsp.textures_json());
    this.pixels = bsp.tex_pixels();
    this.groups = bsp.groups();

    const bar = toolbar(content, `${node.label} — ${bsp.format()}`);
    this.body = body(content);
    warningsBar(content, bsp.warnings());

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
      view3d: mk('view3d', '3D View'),
      textures: mk('textures', `Textures (${this.textures.length})`),
      entities: mk('entities', 'Entities'),
    };
    this.tabBtns.view3d.classList.add('active');

    // texture filtering mode selector
    this.glTextures = [];
    this.filterMode = 'hybrid';
    bar.appendChild(
      filterModeSelect(this.filterMode, (mode) => {
        this.filterMode = mode;
        applyFilterMode(this.glTextures, mode);
      })
    );

    // panes
    this.panes = {};
    for (const id of ['view3d', 'textures', 'entities']) {
      const pane = document.createElement('div');
      pane.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;';
      pane.hidden = true;
      this.body.appendChild(pane);
      this.panes[id] = pane;
    }

    this.build3D();
    bar.appendChild(this.scene.flyToggleButton());
    this.buildTextureTable();
    this.buildEntities();
    this.showTab('view3d');
  }

  showTab(id) {
    for (const k of Object.keys(this.panes)) this.panes[k].hidden = k !== id;
    for (const k of Object.keys(this.tabBtns)) this.tabBtns[k].classList.toggle('active', k === id);
    if (id === 'view3d' && this.scene) this.scene.resize();
  }

  build3D() {
    const pane = this.panes.view3d;

    this.scene = new Scene3D(pane);
    const scene = this.scene.scene;

    // with lightmaps we render unlit (vertex colors); without, fake it
    if (!this.bsp.has_lighting()) {
      scene.add(new THREE.AmbientLight(0xffffff, 0.55));
      const sun = new THREE.DirectionalLight(0xffffff, 0.85);
      sun.position.set(0.4, 0.9, 0.3);
      scene.add(sun);
    }

    const { group, glTextures } = buildBspMeshes(this.bsp, this.filterMode);
    this.glTextures.push(...glTextures);
    scene.add(group);

    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    this.scene.fitToBox(box);
    const size = box.getSize(new THREE.Vector3());
    this.scene.setFlySpeed(Math.max(size.length() / 6, 32));
    this.scene.setInfo(
      `${this.bsp.num_triangles()} triangles · ${this.textures.length} textures · bounds ${size.x.toFixed(0)}×${size.y.toFixed(0)}×${size.z.toFixed(0)} units` +
        this.bsp.lighting_label()
    );
  }

  buildTextureTable() {
    const pane = this.panes.textures;
    const stats = [...this.textures].sort((a, b) => b.coveragePct - a.coveragePct);
    const table = document.createElement('table');
    table.className = 'texture-table';
    table.innerHTML = `
      <thead><tr>
        <th>Texture</th><th>Size</th><th class="num">Faces</th>
        <th class="num">Area (units²)</th><th>Surface coverage</th><th class="num">Coverage %</th>
      </tr></thead>`;
    const tbody = document.createElement('tbody');
    let ofs = 0;
    for (const t of stats) {
      const canvas = rgbaToCanvas(this.pixels.subarray(ofs, ofs + t.width * t.height * 4), t.width, t.height);
      ofs += t.width * t.height * 4;
      const tr = document.createElement('tr');
      const cov = t.coveragePct;
      tr.innerHTML = `
        <td><img class="thumb" src="${canvas.toDataURL()}" alt="${t.name}"></td>
        <td class="num">${t.width}×${t.height}<br><span style="color:var(--text-dim)">${t.name}</span></td>
        <td class="num">${t.faces}</td>
        <td class="num">${Math.round(t.area).toLocaleString()}</td>
        <td><div class="covbar ${cov < 5 ? 'low' : ''}"><div style="width:${Math.min(cov, 100)}%"></div></div></td>
        <td class="num"><strong>${cov.toFixed(2)}%</strong></td>`;
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    pane.style.overflow = 'auto';
    pane.appendChild(table);
    const note = document.createElement('p');
    note.className = 'hint';
    note.style.padding = '10px 16px';
    note.textContent = 'Coverage % = share of the map model\u2019s total surface area that uses this texture (sums to 100%).';
    pane.appendChild(note);
  }

  buildEntities() {
    const pane = this.panes.entities;
    const ents = this.bsp.entities();
    const list = document.createElement('div');
    list.className = 'entity-list';
    let count = 0;
    for (const m of ents.matchAll(/\{([^}]*)\}/g)) {
      count++;
      const block = m[1];
      const cls = /"classname"\s+"([^"]+)"/.exec(block)?.[1] || '?';
      const row = document.createElement('div');
      const kv = [...block.matchAll(/"([^"]+)"\s+"([^"]*)"/g)]
        .filter((x) => x[1] !== 'classname')
        .map((x) => `${x[1]}: ${x[2]}`)
        .join(', ');
      row.innerHTML = `<span class="cls">${cls}</span> <span class="kv">${kv.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`;
      list.appendChild(row);
    }
    pane.style.overflow = 'auto';
    const h = document.createElement('p');
    h.className = 'hint';
    h.style.padding = '10px 16px 0';
    h.textContent = count ? `${count} entities` : 'No entities found.';
    pane.appendChild(h);
    pane.appendChild(list);
  }

  dispose() {
    this.scene?.dispose();
  }
}

/// Build one textured mesh per texture group from a parsed BSP.
/// Shared by the BSP viewer and the demo player. Returns { group, glTextures }.
export function buildBspMeshes(bsp, filterMode = 'hybrid') {
  const positions = bsp.positions();
  const uvs = bsp.uvs();
  const groups = bsp.groups();
  const stats = JSON.parse(bsp.textures_json());
  const pixels = bsp.tex_pixels();
  const hasLight = bsp.has_lighting();
  const colors = hasLight ? bsp.colors() : null;

  const groupCount = groups.length / 3;
  const group = new THREE.Group();
  const glTextures = [];
  let texPixOfs = 0;
  const triVerts = 3;

  const offsets = [];
  for (const t of stats) { offsets.push(texPixOfs); texPixOfs += t.width * t.height * 4; }

  for (let g = 0; g < groupCount; g++) {
    const texIdx = groups[g * 3];
    const firstTri = groups[g * 3 + 1];
    const triCount = groups[g * 3 + 2];
    const t = stats[texIdx];
    if (!t) continue;

    const vStart = firstTri * triVerts;
    const vCount = triCount * triVerts;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions.slice(vStart * 3, (vStart + vCount) * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs.slice(vStart * 2, (vStart + vCount) * 2), 2));
    const uvAttr = geo.getAttribute('uv');
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvAttr.getX(i) / t.width, uvAttr.getY(i) / t.height);
    }
    geo.computeVertexNormals();
    if (hasLight) {
      geo.setAttribute('color', new THREE.BufferAttribute(colors.slice(vStart * 3, (vStart + vCount) * 3), 3));
    }

    const canvas = rgbaToCanvas(pixels.subarray(offsets[texIdx], offsets[texIdx] + t.width * t.height * 4), t.width, t.height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    glTextures.push(tex);
    const mat = hasLight
      ? new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, side: THREE.DoubleSide })
      : new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    group.add(mesh);
  }
  applyFilterMode(glTextures, filterMode);
  return { group, glTextures };
}
