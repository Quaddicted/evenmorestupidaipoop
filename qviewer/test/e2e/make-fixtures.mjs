// Build test fixtures:
//  - dist/fixture.zip (bsp + mdl + txt + wav + dem + spr + tga) for e2e tests
//  - test/e2e/mymap.bsp standalone
//  - testdata/ad_candles_2psb.bsp: BSP2-RMQ variant (magic "2PSB", data little-endian)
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
const info = JSON.parse(new TextDecoder().decode(new Uint8Array(E.memory.buffer, res)).split('\0')[0]);
const get = name => {
  const e = info.entries.find(x => x.name === name);
  return pak.slice(e.offset, e.offset + e.size);
};

// --- TGA fixture: 8x8 32-bit uncompressed bottom-up TGA ---
function makeTga() {
  const w = 8, h = 8;
  const px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      px[o] = (x * 32) % 256;     // B
      px[o + 1] = (y * 32) % 256; // G
      px[o + 2] = 128;            // R
      px[o + 3] = 255;
    }
  }
  const hdr = Buffer.alloc(18);
  hdr[2] = 2; // uncompressed truecolor
  hdr[12] = w & 255; hdr[13] = w >> 8;
  hdr[14] = h & 255; hdr[15] = h >> 8;
  hdr[16] = 32; // bpp
  hdr[17] = 0x20 | 8; // top-down + 8 alpha bits
  return Buffer.concat([hdr, px]);
}

const zip = zipSync({
  'mymap.bsp': get('maps/e1m1.bsp'),
  'progs/armor.mdl': get('progs/armor.mdl'),
  'readme.txt': new TextEncoder().encode('hello from the zip fixture\nline two\n'),
  'sound/test.wav': fs.readFileSync(fileURLToPath(new URL('../../testdata/testsound.wav', import.meta.url))),
  'demo1.dem': get('demo1.dem'),
  'progs/s_explod.spr': get('progs/s_explod.spr'),
  'gfx/test.tga': makeTga(),
});
fs.writeFileSync(fileURLToPath(new URL('../../dist/fixture.zip', import.meta.url)), zip);
console.log('fixture.zip written:', zip.length, 'bytes');
fs.writeFileSync(fileURLToPath(new URL('mymap.bsp', import.meta.url)), get('maps/e1m1.bsp'));
console.log('mymap.bsp written');

// --- BSP2-RMQ ("2PSB" magic): same little-endian data, only the magic differs ---
{
  const bsp = fs.readFileSync(fileURLToPath(new URL('../../testdata/ad_candles.bsp', import.meta.url)));
  if (bsp.subarray(0, 4).toString() === 'BSP2') {
    const out = Buffer.from(bsp);
    out.write('2PSB', 0, 'ascii');
    fs.writeFileSync(fileURLToPath(new URL('../../testdata/ad_candles_2psb.bsp', import.meta.url)), out);
    console.log('ad_candles_2psb.bsp written:', out.length, 'bytes (magic-flipped, LE data)');
  }
}
