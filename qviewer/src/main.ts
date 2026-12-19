// QViewer main app: archive browsing + viewer dispatch

import { unzipSync, inflateSync } from 'fflate';
import {
  wasmModule, parsePak, parseZip, parseWad, parseDem,
  PakEntry, ZipEntry, WadEntry,
} from './wasm';
import { loadPalette, drawPalImage, PALETTE, formatBytes } from './palette';
import { BspViewer } from './bspviewer';
import { SprViewer } from './sprviewer';
import { DemViewer } from './demviewer';
import { ProgsViewer } from './progsviewer';
import { decodeTga, drawTga } from './tga';
import { MdlViewer } from './mdlviewer';

export interface FileEntry {
  name: string;          // full path within archive
  size: number;
  getData: () => Promise<Uint8Array>;
}

export interface Archive {
  kind: 'root' | 'pak' | 'zip' | 'wad';
  label: string;
  entries: FileEntry[];
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const viewerEl = $('#viewer');
const listEl = $('#filelist');
const crumbEl = $('#crumbs');
const statusEl = $('#statusline');
const bspViewer = new BspViewer();
const mdlViewer = new MdlViewer();
const sprViewer = new SprViewer();
const demViewer = new DemViewer();
const progsViewer = new ProgsViewer();

function setStatus(msg: string, err = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('err', err);
}

const extOf = (n: string) => {
  const i = n.lastIndexOf('.');
  return i < 0 ? '' : n.slice(i + 1).toLowerCase();
};

const iconOf = (n: string) => {
  switch (extOf(n)) {
    case 'zip': return 'zip';
    case 'pak': case 'wad': return 'pak';
    case 'bsp': return 'bsp';
    case 'mdl': case 'spr': return 'mdl';
    case 'lmp': case 'pcx': case 'png': case 'jpg': return 'img';
    case 'wav': case 'ogg': case 'oga': case 'mp3': case 'opus': case 'flac': return 'snd';
    case 'tga': return 'img';
    case 'spr': return 'mdl';
    case 'dem': return 'bsp';
    case 'dat': return 'qc';
    case 'txt': case 'qc': case 'ent': case 'dat': case 'cfg': return 'txt';
    default: return 'bin';
  }
};

// ---------------- archive parsing ----------------

async function pakArchive(data: Uint8Array, label: string): Promise<Archive> {
  const info = await parsePak(data);
  if (info.error) throw new Error(info.error);
  return {
    kind: 'pak',
    label,
    entries: info.entries.map((e: PakEntry) => ({
      name: e.name,
      size: e.size,
      getData: () => Promise.resolve(data.slice(e.offset, e.offset + e.size)),
    })),
  };
}

async function zipArchive(data: Uint8Array, label: string): Promise<Archive> {
  const info = await parseZip(data);
  if (info.error) throw new Error(info.error);
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder();
  return {
    kind: 'zip',
    label,
    entries: info.entries
      .filter(e => !e.name.endsWith('/'))
      .map((e: ZipEntry) => {
        // local file header: 30 bytes + name + extra, then the data
        const nameLen = dv.getUint16(e.offset + 26, true);
        const extraLen = dv.getUint16(e.offset + 28, true);
        const dataStart = e.offset + 30 + nameLen + extraLen;
        const getData = async (): Promise<Uint8Array> => {
          const raw = data.subarray(dataStart, dataStart + e.compressedSize);
          if (e.method === 0) return raw.slice();
          if (e.method === 8) return inflateSync(raw);
          throw new Error(`unsupported zip method ${e.method} for ${e.name}`);
        };
        return {
          name: decoder.decode(new Uint8Array(data.buffer, data.byteOffset + e.offset + 30, nameLen)) || e.name,
          size: e.size,
          getData,
        };
      }),
  };
}

async function wadArchive(data: Uint8Array, label: string): Promise<Archive> {
  const info = await parseWad(data);
  if (info.error) throw new Error(info.error);
  return {
    kind: 'wad',
    label,
    entries: info.entries.map((e: WadEntry) => ({
      name: e.name,
      size: e.size,
      getData: () => Promise.resolve(data.slice(e.offset, e.offset + e.size)),
    })),
  };
}

async function openArchiveFile(data: Uint8Array, name: string): Promise<Archive | null> {
  const ext = extOf(name);
  if (ext === 'zip') return zipArchive(data, name);
  if (ext === 'pak') return pakArchive(data, name);
  if (ext === 'wad') return wadArchive(data, name);
  return null;
}

// ---------------- archive stack / UI ----------------

const stack: Archive[] = [];
let activeEntry: string | null = null;

function refreshCrumbs() {
  crumbEl.innerHTML = '';
  stack.forEach((a, i) => {
    if (i > 0) {
      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = ' ▸ ';
      crumbEl.appendChild(sep);
    }
    const c = document.createElement('span');
    c.className = 'crumb';
    c.textContent = a.label;
    c.addEventListener('click', () => {
      stack.length = i + 1;
      activeEntry = null;
      renderList();
    });
    crumbEl.appendChild(c);
  });
}

function renderList() {
  refreshCrumbs();
  listEl.innerHTML = '';
  const arch = stack[stack.length - 1];
  const groups = new Map<string, FileEntry[]>();
  for (const e of arch.entries) {
    const dir = e.name.includes('/') ? e.name.slice(0, e.name.lastIndexOf('/')) : '';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir)!.push(e);
  }
  const dirs = [...groups.keys()].sort();
  for (const dir of dirs) {
    if (dir) {
      const h = document.createElement('div');
      h.className = 'fgroup';
      h.textContent = dir + '/';
      listEl.appendChild(h);
    }
    const entries = groups.get(dir)!.slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const row = document.createElement('div');
      row.className = 'fentry' + (e.name === activeEntry ? ' active' : '');
      let base = e.name.includes('/') ? e.name.slice(e.name.lastIndexOf('/') + 1) : e.name;
      row.innerHTML = `<span class="icon ${iconOf(e.name)}">●</span><span class="name">${base}</span><span class="size">${formatBytes(e.size)}</span>`;
      row.title = e.name;
      row.addEventListener('click', () => openEntry(e, row));
      listEl.appendChild(row);
    }
  }
}

async function openEntry(e: FileEntry, row: HTMLElement) {
  activeEntry = e.name;
  listEl.querySelectorAll('.fentry.active').forEach(el => el.classList.remove('active'));
  row.classList.add('active');
  await dispatch(e, stack[stack.length - 1]);
}

// ---------------- viewing dispatch ----------------

async function pushArchive(data: Uint8Array, name: string) {
  try {
    const arch = await openArchiveFile(data, name);
    if (!arch) return false;
    stack.push(arch);
    activeEntry = null;
    renderList();
    return true;
  } catch (err) {
    setStatus(`${name}: ${(err as Error).message}`, true);
    return false;
  }
}

/** find a sibling entry in the same archive by full or matching-relative path */
function findSibling(parent: Archive, e: FileEntry, siblingName: string): FileEntry | null {
  const dir = e.name.includes('/') ? e.name.slice(0, e.name.lastIndexOf('/') + 1) : '';
  const candidates = [dir + siblingName, siblingName];
  for (const c of candidates) {
    const found = parent.entries.find(x => x.name === c || x.name.endsWith('/' + siblingName));
    if (found) return found;
  }
  return null;
}

async function dispatch(e: FileEntry, parent: Archive) {
  bspViewer.dispose();
  mdlViewer.dispose();
  sprViewer.dispose();
  demViewer.dispose();
  stopAudio();
  viewerEl.innerHTML = '<div class="hint">loading…</div>';
  setStatus(`Opening ${e.name} (${formatBytes(e.size)})…`);
  let data: Uint8Array;
  try {
    data = await e.getData();
  } catch (err) {
    viewerEl.innerHTML = `<div class="errbox">Failed to extract ${e.name}: ${(err as Error).message}</div>`;
    setStatus(`extract failed: ${(err as Error).message}`, true);
    return;
  }
  const ext = extOf(e.name);
  let base = e.name.includes('/') ? e.name.slice(e.name.lastIndexOf('/') + 1) : e.name;

  if (ext === 'pak' || ext === 'zip' || ext === 'wad') {
    if (await pushArchive(data, base)) setStatus(`Opened ${base}: ${stack[stack.length - 1].entries.length} entries`);
    return;
  }
  if (ext === 'bsp') {
    // sibling .lit colored lighting, if present in the same archive
    let litData: Uint8Array | undefined;
    const litEntry = findSibling(parent, e, base.replace(/\.bsp$/i, '.lit'));
    if (litEntry) {
      try {
        litData = await litEntry.getData();
        base += ' + .lit';
      } catch { /* ignore */ }
    }
    await bspViewer.render(viewerEl, data, base, litData);
    setStatus(`Viewing ${base} as Quake BSP${litData ? ' (colored lighting)' : ''}`);
    return;
  }
  if (ext === 'spr') {
    await sprViewer.render(viewerEl, data, base);
    setStatus(`Viewing ${base} as Quake sprite`);
    return;
  }
  if (ext === 'dem') {
    // try to find the demo's own map in the same archive
    let mapData: Uint8Array | null = null;
    let mapName = '';
    try {
      const { json: dj } = await parseDem(data);
      if (!dj.error && dj.mapPath) {
        const mapEntry = findSibling(parent, e, dj.mapPath.split('/').pop() || '');
        if (mapEntry) {
          mapData = await mapEntry.getData();
          mapName = mapEntry.name;
        }
      }
    } catch { /* ignore */ }
    await demViewer.render(viewerEl, data, base, mapData);
    setStatus(`Viewing ${base} as Quake demo${mapData ? ` on ${mapName}` : ' (path only)'}`);
    return;
  }
  if (ext === 'dat') {
    await progsViewer.render(viewerEl, data, base);
    setStatus(`Viewing ${base} as QuakeC bytecode`);
    return;
  }
  if (ext === 'tga') {
    const img = decodeTga(data);
    if (!img.error) {
      viewerEl.innerHTML = `
        <div class="viewer-title">${base}</div>
        <div class="viewer-sub">TGA image — ${img.width}×${img.height}, ${formatBytes(data.length)}</div>
        <canvas class="imgview"></canvas>`;
      drawTga(viewerEl.querySelector('canvas') as HTMLCanvasElement, img, 512);
      setStatus(`Viewing ${base} as TGA image`);
      return;
    }
    // fall through to hex on decode errors
  }
  if (ext === 'mdl') {
    await mdlViewer.render(viewerEl, data, base);
    setStatus(`Viewing ${base} as Quake MDL`);
    return;
  }
  if (ext === 'lmp' || (parent.kind === 'wad')) {
    if (await tryImage(viewerEl, data, base, parent)) {
      setStatus(`Viewing ${base} as image`);
      return;
    }
  }
  if (['wav', 'ogg', 'oga', 'mp3', 'opus', 'flac'].includes(ext)) {
    await tryAudio(viewerEl, data, base);
    return;
  }
  if (['txt', 'qc', 'ent', 'cfg', 'bat', 'log', 'md', 'html', 'js', 'c', 'h'].includes(ext)) {
    await tryText(viewerEl, data, base);
    return;
  }
  fallback(viewerEl, data, base);
  setStatus(`Viewing ${base} (${formatBytes(data.length)}, unknown type)`);
}

// simple viewers -----------------------------------------------------

let activeAudio: { el: HTMLAudioElement; url: string } | null = null;

function stopAudio() {
  if (activeAudio) {
    activeAudio.el.pause();
    URL.revokeObjectURL(activeAudio.url);
    activeAudio = null;
  }
}

async function tryAudio(el: HTMLElement, data: Uint8Array, name: string) {
  stopAudio();
  const ext = extOf(name);
  const mimes: Record<string, string> = {
    wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', mp3: 'audio/mpeg',
    opus: 'audio/ogg', flac: 'audio/flac',
  };
  const mime = mimes[ext] || 'audio/mpeg';
  const url = URL.createObjectURL(new Blob([data.slice().buffer as ArrayBuffer], { type: mime }));
  el.innerHTML = `
    <div class="viewer-title">${name}</div>
    <div class="viewer-sub">${formatBytes(data.length)} of audio (${ext.toUpperCase()}) — played by your browser</div>
    <audio controls autoplay src="${url}" style="width:100%;max-width:640px"></audio>`;
  const audio = el.querySelector('audio') as HTMLAudioElement;
  activeAudio = { el: audio, url };
  audio.addEventListener('error', () => {
    audio.insertAdjacentHTML('afterend',
      '<div class="errbox">Your browser cannot decode this audio format.</div>');
  });
}

async function tryImage(el: HTMLElement, data: Uint8Array, name: string, parent: Archive) {
  const pal = await loadPalette();
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 40) return false;

  // WAD2 miptex: name[16], w, h, 4 mip offsets
  if (parent.kind === 'wad') {
    const w = dv.getInt32(16, true);
    const h = dv.getInt32(20, true);
    const mip0 = dv.getInt32(24, true);
    if (w > 0 && h > 0 && w <= 1024 && h <= 1024 && mip0 >= 40 && mip0 + w * h <= data.length) {
      const px = data.subarray(mip0, mip0 + w * h);
      const texName = new TextDecoder().decode(data.subarray(0, 16)).replace(/\0.*$/, '');
      el.innerHTML = `
        <div class="viewer-title">${texName || name}</div>
        <div class="viewer-sub">WAD miptexture — ${w}×${h}, ${formatBytes(data.length)}</div>
        <canvas class="imgview"></canvas>
        <div class="imgmeta">mip 0 of 4 (the skin/texture as the game sees it)</div>`;
      const c = el.querySelector('canvas') as HTMLCanvasElement;
      drawPalImage(c, px, pal, w, h, 256);
      return true;
    }
  }

  // Quake .lmp picture: int32 width, height, then w*h palette indices
  const w = dv.getInt32(0, true);
  const h = dv.getInt32(4, true);
  if (w > 0 && h > 0 && w <= 2048 && h <= 2048 && 8 + w * h <= data.length) {
    const px = data.subarray(8, 8 + w * h);
    el.innerHTML = `
      <div class="viewer-title">${name}</div>
      <div class="viewer-sub">Quake lump image — ${w}×${h}</div>
      <canvas class="imgview"></canvas>`;
    const c = el.querySelector('canvas') as HTMLCanvasElement;
    drawPalImage(c, px, pal, w, h, 256);
    return true;
  }
  // conchars.lmp: 128×256, no header
  if (data.length === 128 * 256) {
    const el2 = el;
    el2.innerHTML = `
      <div class="viewer-title">${name}</div>
      <div class="viewer-sub">Quake character set — 128×256 (headerless)</div>
      <canvas class="imgview"></canvas>`;
    const c = el2.querySelector('canvas') as HTMLCanvasElement;
    drawPalImage(c, data, pal, 128, 256, 512);
    return true;
  }
  return false;
}

async function tryText(el: HTMLElement, data: Uint8Array, name: string) {
  // binary check: NUL bytes in first 4KB
  const head = data.subarray(0, 4096);
  let binary = false;
  for (const b of head) {
    if (b === 0) { binary = true; break; }
  }
  if (binary) return false;
  const text = new TextDecoder().decode(data);
  el.innerHTML = `
    <div class="viewer-title">${name}</div>
    <div class="viewer-sub">${formatBytes(data.length)} of text</div>
    <pre class="txtviewer"></pre>`;
  (el.querySelector('pre') as HTMLElement).textContent = text;
  return true;
}

function fallback(el: HTMLElement, data: Uint8Array, name: string) {
  const lines: string[] = [];
  const n = Math.min(data.length, 512);
  for (let i = 0; i < n; i += 16) {
    const row = data.subarray(i, Math.min(i + 16, n));
    const hex = [...row].map(b => b.toString(16).padStart(2, '0')).join(' ');
    const ascii = [...row].map(b => (b >= 32 && b < 127) ? String.fromCharCode(b) : '.').join('');
    lines.push(`${i.toString(16).padStart(8, '0')}  ${hex.padEnd(47, ' ')}  ${ascii}`);
  }
  el.innerHTML = `
    <div class="viewer-title">${name}</div>
    <div class="viewer-sub">${formatBytes(data.length)} — unknown type, hex preview of first ${n} bytes</div>
    <pre class="txtviewer"></pre>`;
  (el.querySelector('pre') as HTMLElement).textContent = lines.join('\n');
}

// ---------------- top-level loading ----------------

async function loadTopLevel(data: Uint8Array, name: string) {
  const arch = await openArchiveFile(data, name);
  if (arch) {
    stack.length = 0;
    stack.push(arch);
    activeEntry = null;
    renderList();
    viewerEl.innerHTML = '<div class="hint">Select a file from the list.</div>';
    setStatus(`Opened ${name}: ${arch.entries.length} entries`);
    return;
  }
  // single file: put in a root archive
  stack.length = 0;
  stack.push({
    kind: 'root',
    label: name,
    entries: [{ name, size: data.length, getData: () => Promise.resolve(data) }],
  });
  renderList();
  viewerEl.innerHTML = '';
  const row = listEl.querySelector('.fentry') as HTMLElement | null;
  const entry = stack[0].entries[0];
  await openEntry(entry, row ?? document.createElement('div'));
}

async function loadUrl(url: string) {
  if (!url) return;
  setStatus(`Fetching ${url}…`);
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    const name = url.split('/').pop() || 'download.bin';
    await loadTopLevel(buf, name);
  } catch (err) {
    const msg = (err as Error).message;
    viewerEl.innerHTML = `<div class="errbox">Failed to load ${url}<br/><br/>${msg}
      <br/><br/>If this is a CORS error, the file's server (e.g. quaddicted.com) must send
      <code>Access-Control-Allow-Origin</code> headers for the domain this app is hosted on,
      or the app must be hosted on a domain quaddicted.com allows.</div>`;
    setStatus(`failed: ${msg}`, true);
  }
}

async function loadFiles(files: FileList | File[]) {
  const list = [...files];
  if (list.length === 1) {
    const data = new Uint8Array(await list[0].arrayBuffer());
    await loadTopLevel(data, list[0].name);
    return;
  }
  // multiple files -> root archive
  const entries: FileEntry[] = [];
  for (const f of list) {
    entries.push({
      name: f.name,
      size: f.size,
      getData: async () => new Uint8Array(await f.arrayBuffer()),
    });
  }
  stack.length = 0;
  stack.push({ kind: 'root', label: `${list.length} local files`, entries });
  activeEntry = null;
  renderList();
  viewerEl.innerHTML = '<div class="hint">Select a file from the list.</div>';
  setStatus(`Loaded ${list.length} local files`);
}

// ---------------- wire up ----------------

$('#urlform').addEventListener('submit', ev => {
  ev.preventDefault();
  loadUrl(($('#urlinput') as HTMLInputElement).value.trim());
});
$('#fileinput').addEventListener('change', ev => {
  const input = ev.target as HTMLInputElement;
  if (input.files?.length) loadFiles(input.files);
});

document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => {
  e.preventDefault();
  if (e.dataTransfer?.files?.length) loadFiles(e.dataTransfer.files);
});

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    bspViewer.dispose();
    mdlViewer.dispose();
    viewerEl.innerHTML = '<div class="hint">Viewer closed.</div>';
  }
});

(async () => {
  try {
    await wasmModule();
    await loadPalette();
    setStatus('Ready. Load a .zip, .pak, .bsp or .mdl from quaddicted.com or your hard disk — everything is parsed client-side in WebAssembly.');
  } catch (err) {
    setStatus(`init failed: ${(err as Error).message}`, true);
  }
})();
