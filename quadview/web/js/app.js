import init, * as qp from '../pkg/quadparse.js';
import { TextViewer } from './viewers/text.js';
import { ImageViewer } from './viewers/image.js';
import { BspViewer } from './viewers/bsp.js';
import { MdlViewer } from './viewers/mdl.js';
import { AudioViewer } from './viewers/audio.js';
import { SprViewer } from './viewers/spr.js';
import { DemViewer } from './viewers/dem.js';
import { ProgsViewer } from './viewers/progs.js';

const $ = (sel) => document.querySelector(sel);

const els = {
  urlForm: $('#url-form'),
  urlInput: $('#url-input'),
  fileInput: $('#file-input'),
  status: $('#load-status'),
  archiveName: $('#archive-name'),
  closeArchive: $('#close-archive'),
  tree: $('#tree'),
  placeholder: $('#placeholder'),
  viewerContent: $('#viewer-content'),
};

let currentViewer = null;

function setStatus(msg, isError = false) {
  els.status.textContent = msg;
  els.status.classList.toggle('error', isError);
}

async function boot() {
  setStatus('loading wasm…');
  await init();
  setStatus(`wasm ready (${qp.version()})`);
  els.urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    loadFromUrl(els.urlInput.value.trim());
  });
  els.fileInput.addEventListener('change', async () => {
    const f = els.fileInput.files[0];
    if (!f) return;
    setStatus(`reading ${f.name}…`);
    const buf = new Uint8Array(await f.arrayBuffer());
    await openRoot(f.name, buf);
    els.fileInput.value = '';
  });
  els.closeArchive.addEventListener('click', closeRoot);
}

async function loadFromUrl(url) {
  if (!url) return;
  setStatus(`fetching ${url}…`);
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const total = res.headers.get('content-length');
    if (res.body && total) {
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        setStatus(`downloading… ${(got / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`);
      }
      const buf = new Uint8Array(got);
      let off = 0;
      for (const c of chunks) { buf.set(c, off); off += c.length; }
      const name = url.split('/').pop() || 'remote';
      await openRoot(name, buf);
    } else {
      const buf = new Uint8Array(await res.arrayBuffer());
      const name = url.split('/').pop() || 'remote';
      await openRoot(name, buf);
    }
  } catch (e) {
    setStatus(`fetch failed: ${e.message}`, true);
  }
}

// ---------------- root opening ----------------

async function openRoot(name, buf) {
  try {
    if (qp.is_archive(buf)) {
      await openArchiveNode(null, { label: name, size: buf.length, buf });
      els.archiveName.textContent = name;
      els.closeArchive.hidden = false;
      setStatus(`${name} — ${fmtBytes(buf.length)}`);
    } else {
      // single asset file
      els.tree.innerHTML = '';
      els.archiveName.textContent = 'single file';
      els.closeArchive.hidden = true;
      viewFile({ label: name, size: buf.length, buf });
    }
  } catch (e) {
    setStatus(`open failed: ${e.message}`, true);
  }
}

function closeRoot() {
  els.tree.innerHTML = '';
  els.archiveName.textContent = 'No file loaded';
  els.closeArchive.hidden = true;
  els.viewerContent.hidden = true;
  els.viewerContent.innerHTML = '';
  els.placeholder.hidden = false;
  if (currentViewer) { currentViewer.dispose?.(); currentViewer = null; }
}

// ---------------- archive tree ----------------

async function openArchiveNode(parentNode, fileNode) {
  const listing = JSON.parse(qp.archive_list(fileNode.buf));
  const entries = listing.entries;
  fileNode.kind = listing.kind;
  fileNode.entries = entries;

  // find a palette for .lmp decoding
  const palEntry = entries.find(
    (e) => e.name === 'gfx/palette.lmp' || e.name.endsWith('/palette.lmp')
  );
  if (palEntry && !fileNode.palette) {
    try { fileNode.palette = qp.archive_extract(fileNode.buf, entries.indexOf(palEntry)); } catch { /* keep default palette */ }
  }

  buildTree(parentNode, fileNode);
}

// Build the folder tree for an archive node.
function buildTree(container, archiveNode) {
  const root = { dirs: new Map(), files: [] };
  archiveNode.entries.forEach((e, i) => {
    const parts = e.name.split('/');
    let node = root;
    for (let j = 0; j < parts.length - 1; j++) {
      if (!node.dirs.has(parts[j])) node.dirs.set(parts[j], { dirs: new Map(), files: [] });
      node = node.dirs.get(parts[j]);
    }
    const base = parts[parts.length - 1];
    if (!base) return;
    node.files.push({ ...e, index: i });
  });

  const treeEl = document.createElement('div');
  treeEl.className = 'tree-node';
  renderDir(treeEl, root, archiveNode, []);
  if (container) {
    container.innerHTML = '';
    container.appendChild(treeEl);
  } else {
    els.tree.innerHTML = '';
    els.tree.appendChild(treeEl);
  }
}

function renderDir(container, dir, archiveNode, pathPrefix) {
  for (const [name, sub] of dir.dirs) {
    container.appendChild(renderDirNode(name, sub, archiveNode, [...pathPrefix, name]));
  }
  for (const f of dir.files) {
    container.appendChild(renderFileRow(f, archiveNode));
  }
}

function renderDirNode(name, sub, archiveNode, path) {
  const wrap = document.createElement('div');
  wrap.className = 'tree-node';
  const row = document.createElement('div');
  row.className = 'tree-row';
  row.innerHTML = `<span class="caret">▸</span> <span>📁 ${esc(name)}</span>`;
  const children = document.createElement('div');
  children.className = 'tree-children';
  children.hidden = true;
  row.addEventListener('click', () => {
    children.hidden = !children.hidden;
    row.querySelector('.caret').textContent = children.hidden ? '▸' : '▾';
  });
  renderDir(children, sub, archiveNode, path);
  wrap.appendChild(row);
  wrap.appendChild(children);
  return wrap;
}

function renderFileRow(f, archiveNode) {
  const row = document.createElement('div');
  row.className = 'tree-row';
  const ext = extOf(f.name);
  const icon = { bsp: '🗺️', mdl: '🗿', lmp: '🖼️', wal: '🖼️', tga: '🖼️', pak: '📦', zip: '📦', pk3: '📦', txt: '📄', wav: '🎵', ogg: '🎵', oga: '🎵', opus: '🎵', mp3: '🎵', aiff: '🎵', spr: '✨', dem: '🎬', dat: '📜', lit: '💡' }[ext] || '📄';
  row.innerHTML =
    `<span class="caret"></span> <span>${icon} ${esc(baseName(f.name))}</span>` +
    (['pak', 'zip', 'pk3', 'bsp', 'mdl'].includes(ext) ? '<span class="badge">view</span>' : '') +
    `<span class="size">${fmtBytes(f.size)}</span>`;
  row.addEventListener('click', async () => {
    document.querySelectorAll('.tree-row.selected').forEach((r) => r.classList.remove('selected'));
    row.classList.add('selected');
    setStatus(`extracting ${baseName(f.name)}…`);
    try {
      const buf = qp.archive_extract(archiveNode.buf, f.index);
      const node = { label: baseName(f.name), fullName: f.name, size: buf.length, buf, palette: archiveNode.palette, archive: archiveNode };
      if (ext === 'bsp') {
        // companion .lit (colored lighting) next to the map
        const litName = f.name.replace(/\.bsp$/i, '.lit');
        const litEntry = archiveNode.entries.find((e) => e.name.toLowerCase() === litName.toLowerCase());
        if (litEntry) {
          try { node.lit = qp.archive_extract(archiveNode.buf, archiveNode.entries.indexOf(litEntry)); } catch { /* ignore */ }
        }
      }
      if (qp.is_archive(buf)) {
        // nested archive: expand inline as a sub-tree replacing the row's subtree
        const wrap = document.createElement('div');
        wrap.className = 'tree-node';
        wrap.style.marginLeft = '14px';
        row.after(wrap);
        wrap.dataset.for = f.name;
        if (row.dataset.expanded) {
          wrap.remove();
          row.dataset.expanded = '';
          return;
        }
        row.dataset.expanded = '1';
        await openArchiveNode(wrap, node);
      } else {
        viewFile(node);
      }
      setStatus(`${node.label} — ${fmtBytes(node.size)}`);
    } catch (e) {
      setStatus(`extract failed: ${e.message}`, true);
    }
  });
  return row;
}

// ---------------- viewer dispatch ----------------

function viewFile(node) {
  if (currentViewer) { currentViewer.dispose?.(); currentViewer = null; }
  els.placeholder.hidden = true;
  const content = els.viewerContent;
  content.hidden = false;
  content.innerHTML = '';
  const ext = extOf(node.label);
  switch (ext) {
    case 'bsp':
      currentViewer = new BspViewer(content, node, node.lit || null);
      break;
    case 'spr':
      currentViewer = new SprViewer(content, node);
      break;
    case 'dem':
      currentViewer = new DemViewer(content, node);
      break;
    case 'dat':
      currentViewer = new ProgsViewer(content, node);
      break;
    case 'tga':
      currentViewer = new ImageViewer(content, node, 'tga');
      break;
    case 'lit':
      currentViewer = new TextViewer(content, { ...node, label: node.label + ' — pairs with the same-named .bsp' }, true);
      break;
    case 'mdl':
      currentViewer = new MdlViewer(content, node);
      break;
    case 'lmp':
      currentViewer = new ImageViewer(content, node, 'lmp');
      break;
    case 'wal':
      currentViewer = new ImageViewer(content, node, 'wal');
      break;
    case 'wav': case 'ogg': case 'oga': case 'opus': case 'mp3': case 'aiff':
      currentViewer = new AudioViewer(content, node);
      break;
    case 'txt': case 'qc': case 'ent': case 'cfg': case 'rc': case 'scr': case 'readme':
      currentViewer = new TextViewer(content, node);
      break;
    default:
      currentViewer = new TextViewer(content, node, true);
  }
}

// ---------------- helpers ----------------

function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : '';
}
function baseName(name) { return name.split('/').pop(); }
function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

export { setStatus };

boot();
