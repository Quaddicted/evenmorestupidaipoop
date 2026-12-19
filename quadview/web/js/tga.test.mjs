import { decodeTGA } from '/workspace/github__Quaddicted__evenmorestupidaipoop/quadview/web/js/tga.js';
import assert from 'node:assert';

function hdr(w, h, bpp, desc, {type=2, cm=0, mapCount=0, id=0} = {}) {
  return [id, cm, type, 0,0, mapCount&255,mapCount>>8, cm?24:0, 0,0,0,0, w&255,w>>8, h&255,h>>8, bpp, desc];
}
// uncompressed 24-bit BGR, top-left origin
{
  const w = 3, h = 2;
  const px = [];
  for (const [r,g,b] of [[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255],[0,255,255]]) px.push(b,g,r);
  const d = decodeTGA(new Uint8Array([...hdr(w,h,24,0x20), ...px]));
  assert.equal(d.width, 3); assert.equal(d.height, 2);
  // pixels were stored BGR: rgb[0]=(255,0,0) -> bytes 0,0,255 = blue on decode? no:
  // px.push(b,g,r) with (r,g,b)=(255,0,0) gives BGR bytes (0,0,255) -> decoded blue... wait,
  // decoded r=data[2]=255 -> red. Keep explicit:
  const p0 = Array.from(d.rgba.slice(0,4));
  const p2 = Array.from(d.rgba.slice(8,12));
  // stored bytes for pixel0: b=0,g=0,r=255 -> red
  assert.deepStrictEqual(p0, [255,0,0,255]);
  // pixel2: (r,g,b)=(0,0,255) -> stored b=255,g=0,r=0 -> blue
  assert.deepStrictEqual(p2, [0,0,255,255]);
}
// bottom-left origin flipped
{
  const d = decodeTGA(new Uint8Array([...hdr(1,2,24,0x00), 255,0,0, 0,0,255]));
  // bottom-left origin: first stored pixel (255,0,0 BGR = blue) is the BOTTOM row;
  // after flipping, top row is the second stored pixel (0,0,255 BGR = red)
  assert.deepStrictEqual(Array.from(d.rgba.slice(0,4)), [255,0,0,255]);
  assert.deepStrictEqual(Array.from(d.rgba.slice(4,8)), [0,0,255,255]);
}
// RLE 32-bit
{
  const d = decodeTGA(new Uint8Array([...hdr(4,1,32,0x28,{type:10}), 0x83, 0,0,255,128]));
  for (let i = 0; i < 4; i++) assert.deepStrictEqual(Array.from(d.rgba.slice(i*4,i*4+4)), [255,0,0,128]);
}
// colormapped 8-bit
{
  const cm = [0,0,255, 255,255,0];
  const d = decodeTGA(new Uint8Array([...hdr(2,1,8,0x20,{type:1,cm:1,mapCount:2}), ...cm, 0, 1]));
  assert.deepStrictEqual(Array.from(d.rgba.slice(0,4)), [255,0,0,255]);
  assert.deepStrictEqual(Array.from(d.rgba.slice(4,8)), [0,255,255,255]);
}
// 16-bit 5:5:5
{
  const v = (31<<10);
  const d = decodeTGA(new Uint8Array([...hdr(1,1,16,0x20), v&255, v>>8]));
  assert.deepStrictEqual(Array.from(d.rgba.slice(0,3)), [248,0,0]);
}
console.log('TGA decode: all 5 tests passed');
