// Build test fixtures from the test PAK + test data:
//  - fixture.zip (bsp + mdl + txt + wav) for e2e tests
//  - mymap.bsp standalone
//  - 2psb (big-endian) variant of the BSP2 test map, to validate 2PSB parsing
import fs from 'fs';
import { fileURLToPath } from 'url';
import { zipSync } from 'fflate';

const wasmBytes = fs.readFileSync(fileURLToPath(new URL('../../wasm/target/wasm32-unknown-unknown/release/quakeview.wasm', import.meta.url)));
const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const E = instance.exports;
const pak = fs.readFileSync(fileURLToPath(new URL('../../testdata/pak0.pak', import.meta.url)));
const ptr = E.qview_alloc(pak.length);
new Uint8Array(E.memory.buffer, ptr, pak.length).set(pak);
const res = E.qview_parse_pak(ptr, pak.length);
const s = new TextDecoder().decode(new Uint8Array(E.memory.buffer, res));
const info = JSON.parse(s.split('\0')[0]);
const get = name => {
  const e = info.entries.find(x => x.name === name);
  return pak.slice(e.offset, e.offset + e.size);
};

const zip = zipSync({
  'mymap.bsp': get('maps/e1m1.bsp'),
  'progs/armor.mdl': get('progs/armor.mdl'),
  'readme.txt': new TextEncoder().encode('hello from the zip fixture\nline two\n'),
  'sound/test.wav': fs.readFileSync(fileURLToPath(new URL('../../testdata/testsound.wav', import.meta.url))),
});
fs.writeFileSync(fileURLToPath(new URL('../../dist/fixture.zip', import.meta.url)), zip);
console.log('fixture.zip written:', zip.length, 'bytes');
fs.writeFileSync(fileURLToPath(new URL('mymap.bsp', import.meta.url)), get('maps/e1m1.bsp'));
console.log('mymap.bsp written');

// ---- 2PSB: byte-swap a BSP2 file to its big-endian form ----
if (fs.existsSync(fileURLToPath(new URL('../../testdata/ad_candles.bsp', import.meta.url)))) {
  const bsp = Buffer.from(fs.readFileSync(fileURLToPath(new URL('../../testdata/ad_candles.bsp', import.meta.url))));
  const out = Buffer.from(bsp); // copy
  const rd32 = (o) => bsp.readInt32LE(o);
  const wr32 = (o, v) => out.writeInt32BE(v, o);
  const wr16 = (o, v) => out.writeUInt16BE(v & 0xffff, o);
  if (bsp.subarray(0, 4).toString() !== 'BSP2') throw new Error('expected BSP2');
  // header: magic (leave "BSP2" bytes? 2PSB magic is the byte sequence "2PSB"):
  out.write('2PSB', 0, 'ascii');
  const lump = (i) => [rd32(4 + i * 8), rd32(8 + i * 8)];
  // lumps
  for (let i = 0; i < 15; i++) {
    const [ofs, len] = lump(i);
    wr32(4 + i * 8, ofs);
    wr32(8 + i * 8, len);
  }
  const swapRange16 = (ofs, n) => { for (let i = 0; i < n; i++) wr16(ofs + i * 2, bsp.readUInt16LE(ofs + i * 2)); };
  const swapRange32 = (ofs, n) => { for (let i = 0; i < n; i++) wr32(ofs + i * 4, rd32(ofs + i * 4)); };
  // 1 planes: 20-byte { f32 x4, i32 }
  { const [o, l] = lump(1); for (let i = 0; i < l / 20; i++) { swapRange32(o + i * 20, 5); } }
  // 2 miptex: { i32 num, i32 offs[num] }, then miptex { name[16], i32 w, h, mipofs[4] }, pixel data untouched
  {
    const [mo, ml] = lump(2);
    const num = rd32(mo);
    wr32(mo, num);
    for (let i = 0; i < num; i++) {
      const rel = rd32(mo + 4 + i * 4);
      wr32(mo + 4 + i * 4, rel);
      if (rel < 0) continue;
      const m = mo + rel;
      wr32(m + 16, rd32(m + 16));
      wr32(m + 20, rd32(m + 20));
      for (let k = 0; k < 4; k++) wr32(m + 24 + k * 4, rd32(m + 24 + k * 4));
    }
    const _ = ml;
  }
  // 3 vertices: f32 x3
  { const [o, l] = lump(3); swapRange32(o, l / 4); }
  // 6 texinfo: { f32 vecs[2][4], i32 miptex, i32 flags } — 40 bytes = 10 words
  { const [o, l] = lump(6); swapRange32(o, l / 4); }
  // 7 faces: 28 bytes, i32 x7
  { const [o, l] = lump(7); swapRange32(o, l / 4); }
  // 12 edges: u32 pairs
  { const [o, l] = lump(12); swapRange32(o, l / 4); }
  // 13 surfedges: i32
  { const [o, l] = lump(13); swapRange32(o, l / 4); }
  fs.writeFileSync(fileURLToPath(new URL('../../testdata/ad_candles_2psb.bsp', import.meta.url)), out);
  console.log('ad_candles_2psb.bsp written:', out.length, 'bytes');
}
