// Node test harness for the quakeview wasm module
import fs from 'fs';
import { fileURLToPath } from 'url';

const wasmBytes = fs.readFileSync(fileURLToPath(new URL('../wasm/target/wasm32-unknown-unknown/release/quakeview.wasm', import.meta.url)));
const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const E = instance.exports;
const memory = E.memory;
const decoder = new TextDecoder();

function intoWasm(buf) {
  const ptr = E.qview_alloc(buf.length);
  new Uint8Array(memory.buffer, ptr, buf.length).set(buf);
  return ptr;
}
function readCString(ptr) {
  const buf = new Uint8Array(memory.buffer);
  let end = ptr;
  while (buf[end] !== 0) end++;
  return decoder.decode(buf.subarray(ptr, end));
}
function callJson(fn, buf) {
  const ptr = intoWasm(buf);
  const res = fn(ptr, buf.length);
  return JSON.parse(readCString(res));
}
function callBin(fn, buf) {
  const ptr = intoWasm(buf);
  const res = fn(ptr, buf.length);
  const json = JSON.parse(readCString(res));
  if (json.error) return { json, bin: new Uint8Array(0) };
  const bin = new Uint8Array(memory.buffer).slice(E.qview_bin_ptr(), E.qview_bin_ptr() + E.qview_bin_len());
  return { json, bin };
}

const pakPath = fileURLToPath(new URL('../testdata/pak0.pak', import.meta.url));
if (!fs.existsSync(pakPath)) {
  console.log('testdata/pak0.pak not present — skipping archive tests (see README test data section).');
} else {
const pak = fs.readFileSync(pakPath);
const pakInfo = callJson(E.qview_parse_pak, pak);
if (pakInfo.error) { console.error('PAK FAIL', pakInfo.error); process.exit(1); }
console.log('PAK ok, entries:', pakInfo.count);
const entry = n => pakInfo.entries.find(e => e.name === n);

function getEntry(name) {
  const e = entry(name);
  if (!e) return null;
  return pak.slice(e.offset, e.offset + e.size);
}

// BSP test
const bspNames = pakInfo.entries.filter(e => e.name.endsWith('.bsp')).map(e => e.name);
console.log('BSPs:', bspNames.join(', '));
for (const name of ["maps/start.bsp","maps/e1m1.bsp","maps/b_bh10.bsp"]) {
  const data = getEntry(name);
  const { json, bin } = callBin(E.qview_parse_bsp, data);
  if (json.error) { console.error('BSP FAIL', name, json.error); continue; }
  const sum = json.textures.reduce((a, t) => a + (t.pct || 0), 0);
  const sorted = json.textures.filter(t => t.valid).sort((a, b) => b.pct - a.pct);
  console.log(`BSP ok: ${name} faces=${json.numFaces} textures=${json.numTextures} totalArea=${json.totalArea} idx=${json.geo.idxCount} pctSum=${sum.toFixed(2)}`);
  console.log('  top: ' + sorted.slice(0, 5).map(t => `${t.name}=${t.pct.toFixed(2)}% (${t.width}x${t.height})`).join(', '));
  // validate pixel extraction
  const t0 = sorted[0];
  const px = bin.subarray(t0.pixelOffset, t0.pixelOffset + t0.width * t0.height);
  console.log('  tex0 px bytes:', px.length, 'first:', px[0], px[1], px[2], 'avg:', (px.reduce((a, b) => a + b, 0) / px.length).toFixed(1));
  // validate geometry
  const pos = new Float32Array(bin.buffer, json.geo.posOffset, json.geo.posCount * 3);
  const idx = new Uint16Array(bin.buffer, json.geo.idxOffset, json.geo.idxCount);
  const maxIdx = idx.length ? Math.max(...idx) : -1;
  console.log('  verts:', pos.length / 3, 'maxIdx:', maxIdx, 'maxPos:', Math.max(...pos.filter(v => !isNaN(v))).toFixed(1));
}

// MDL test
const mdlNames = pakInfo.entries.filter(e => e.name.endsWith('.mdl')).map(e => e.name);
console.log('MDLs:', mdlNames.slice(0, 12).join(', '), `(${mdlNames.length} total)`);
for (const name of mdlNames.slice(0, 3)) {
  const data = getEntry(name);
  const { json, bin } = callBin(E.qview_parse_mdl, data);
  if (json.error) { console.error('MDL FAIL', name, json.error); continue; }
  console.log(`MDL ok: ${name} skins=${json.skins.length} frames=${json.frames.length} verts=${json.numverts} tris=${json.numtris} skin=${json.skinwidth}x${json.skinheight}`);
  const f = json.frames[0];
  const vbytes = bin.subarray(f.vertOffset, f.vertOffset + 4 + json.numverts * 4);
  console.log('  frame0:', f.name, 'bboxmin:', vbytes[0], vbytes[1], vbytes[2], 'first vert:', vbytes[4], vbytes[5], vbytes[6], 'normal idx:', vbytes[7]);
  const sk = bin.subarray(json.skins[0].pixelOffset, json.skins[0].pixelOffset + json.skinwidth * json.skinheight);
  console.log('  skin px:', sk.length, 'avg:', (sk.reduce((a, b) => a + b, 0) / sk.length).toFixed(1));
}

// WAD test
const wadNames = pakInfo.entries.filter(e => e.name.endsWith('.wad')).map(e => e.name);
console.log('WADs:', wadNames.join(', '));
for (const name of wadNames.slice(0, 1)) {
  const data = getEntry(name);
  const { json } = callBin(E.qview_parse_wad, data);
  console.log('WAD ok:', json.count, 'entries');
}

}

// BSP2 + BSP2-RMQ ("2PSB" magic, same little-endian data) tests
import { fileURLToPath as __f } from 'url';
import fs2 from 'fs';
const a = callJson(E.qview_parse_bsp, fs2.readFileSync(fileURLToPath(new URL('../testdata/ad_candles.bsp', import.meta.url))));
{
  const p2 = fileURLToPath(new URL('../testdata/ad_candles_2psb.bsp', import.meta.url));
  if (fs2.existsSync(p2)) {
    const { json: b } = callBin(E.qview_parse_bsp, fs2.readFileSync(p2));
    if (b.error) { console.error('2PSB FAIL', b.error); process.exitCode = 1; }
    else {
      const same = b.numFaces === a.numFaces && b.geo.idxCount === a.geo.idxCount && Math.abs(b.totalArea - a.totalArea) < 0.01;
      console.log(`BSP2-RMQ ok: format=${b.format} faces=${b.numFaces} idx=${b.geo.idxCount} matches-bsp2=${same}`);
      if (!same) process.exitCode = 1;
    }
  }
}
console.log(`BSP2 ok: format=${a.format} faces=${a.numFaces} pctSum=${a.textures.reduce((x,t)=>x+(t.pct||0),0).toFixed(2)}`);
// BSP + .lit
if (fs2.existsSync(fileURLToPath(new URL('../testdata/ad_candles.lit', import.meta.url)))) {
  const bsp = fs2.readFileSync(fileURLToPath(new URL('../testdata/ad_candles.bsp', import.meta.url)));
  const lit = fs2.readFileSync(fileURLToPath(new URL('../testdata/ad_candles.lit', import.meta.url)));
  const bp = E.qview_alloc(bsp.length); new Uint8Array(E.memory.buffer, bp, bsp.length).set(bsp);
  const lp = E.qview_alloc(lit.length); new Uint8Array(E.memory.buffer, lp, lit.length).set(lit);
  const r = E.qview_parse_bsp_lit(bp, bsp.length, lp, lit.length);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(E.memory.buffer, r)).split('\0')[0]);
  if (j.error) { console.error('LIT FAIL', j.error); process.exitCode = 1; }
  else console.log(`LIT ok: hasLit=${j.geo.hasLit} lightOffset=${j.geo.lightOffset}`);
}
// SPR
let __pak = null, __pakInfo = null;
const getEntry2 = name => {
  if (!__pak) {
    __pak = fs.readFileSync(pakPath);
    __pakInfo = callJson(E.qview_parse_pak, __pak);
    if (__pakInfo.error) throw new Error(__pakInfo.error);
  }
  const e = __pakInfo.entries.find(x => x.name === name);
  return __pak.slice(e.offset, e.offset + e.size);
};
for (const name of ['progs/s_bubble.spr', 'progs/s_explod.spr']) {
  const { json: sj } = callBin(E.qview_parse_spr, getEntry2(name));
  if (sj.error) { console.error('SPR FAIL', name, sj.error); process.exitCode = 1; }
  else console.log(`SPR ok: ${name} frames=${sj.numframes} (${sj.frames.length} total) ${sj.frames[0].width}x${sj.frames[0].height}`);
}
// DEM
{
  const { json: dj, bin: dbin } = callBin(E.qview_parse_dem, getEntry2('demo1.dem'));
  if (dj.error) { console.error('DEM FAIL', dj.error); process.exitCode = 1; }
  else console.log(`DEM ok: map=${dj.mapPath} level="${dj.levelname}" samples=${dj.numSamples} duration=${dj.duration}s bin=${dbin.length}`);
}
// PROGS
{
  const { json: pj, bin: pbin } = callBin(E.qview_parse_progs, getEntry2('progs.dat'));
  if (pj.error) { console.error('PROGS FAIL', pj.error); process.exitCode = 1; }
  else {
    const named = pj.functions.filter(f => f.firstStatement >= 0 && f.name).length;
    console.log(`PROGS ok: functions=${pj.numFunctions} statements=${pj.numStatements} named=${named} builtins=${pj.builtinFunctions.length} stmtbin=${pbin.length}`);
    if (named < 1000) process.exitCode = 1;
  }
}

// ZIP test (fixture.zip from the e2e fixtures)
const zipPath = fileURLToPath(new URL('../dist/fixture.zip', import.meta.url));
if (fs.existsSync(zipPath)) {
  const zipInfo = callJson(E.qview_parse_zip, fs.readFileSync(zipPath));
  if (zipInfo.error) { console.error('ZIP FAIL', zipInfo.error); process.exitCode = 1; }
  else console.log('ZIP ok, entries:', zipInfo.entries.map(e => e.name).join(', '));
} else {
  console.log('ZIP test skipped (run node test/e2e/make-fixtures.mjs first)');
}
