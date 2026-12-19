// Glue for the Rust/WASM parser module (see wasm/src/lib.rs)

export interface Wasm {
  memory: WebAssembly.Memory;
  qview_alloc(len: number): number;
  qview_free(ptr: number, len: number): void;
  qview_parse_pak(ptr: number, len: number): number;
  qview_parse_zip(ptr: number, len: number): number;
  qview_parse_bsp(ptr: number, len: number): number;
  qview_parse_mdl(ptr: number, len: number): number;
  qview_parse_wad(ptr: number, len: number): number;
  qview_parse_spr(ptr: number, len: number): number;
  qview_parse_dem(ptr: number, len: number): number;
  qview_parse_progs(ptr: number, len: number): number;
  qview_parse_bsp_lit(bptr: number, blen: number, lptr: number, llen: number): number;
  qview_bin_ptr(): number;
  qview_bin_len(): number;
}

export interface PakEntry { name: string; offset: number; size: number }
export interface ZipEntry { name: string; method: number; size: number; compressedSize: number; offset: number }
export interface WadEntry { name: string; offset: number; size: number; type: number }

export interface BspTexture {
  valid: boolean; name: string; width: number; height: number;
  pixelOffset: number; faces: number; area: number; pct: number;
  firstIndex: number; indexCount: number;
}
export interface BspInfo {
  type: 'bsp'; format: 'bsp29' | 'bsp2' | 'bsp2rmq'; version: number; numFaces: number; numTextures: number; totalArea: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  geo: {
    posOffset: number; posCount: number; uvOffset: number; shadeOffset: number;
    lightOffset: number; hasLit: boolean; idxOffset: number; idxCount: number;
  };
  textures: BspTexture[];
  error?: string;
}
export interface SprFrame { width: number; height: number; origin: [number, number]; pixelOffset: number; group: number; interval: number }
export interface SprInfo {
  type: 'spr'; version: number; sprType: number; radius: number; width: number; height: number;
  numframes: number; beamlength: number; synctype: number;
  frames: SprFrame[]; error?: string;
}
export interface DemInfo {
  type: 'dem'; track: number; numBlocks: number; numSamples: number; duration: number;
  mapPath: string; levelname: string; serverinfo: boolean; error?: string;
}
export interface ProgsFunction {
  index: number; name: string; file: string; firstStatement: number;
  locals: number; numparms: number; parmStart: number;
}
export interface ProgsInfo {
  type: 'progs'; version: number; crc: number; numStatements: number; numFunctions: number;
  numGlobals: number; numGlobalDefs: number; numFieldDefs: number; entityFields: number;
  statementsOffset: number; stringsOffset: number;
  builtinFunctions: { index: number; name: string; builtin: number }[];
  functions: ProgsFunction[]; error?: string;
}
export interface MdlFrame { name: string; vertOffset: number; time: number }
export interface MdlSkin { pixelOffset: number; group: number }
export interface MdlInfo {
  type: 'mdl'; version: number;
  scale: [number, number, number]; origin: [number, number, number];
  radius: number; offsets: [number, number, number];
  skinwidth: number; skinheight: number; numverts: number; numtris: number;
  numframes: number; synctype: number; flags: number; size: number;
  triOffset: number; frames: MdlFrame[]; skins: MdlSkin[];
  stverts: [number, number, number][];
  error?: string;
}

let wasm: Wasm | null = null;
let pending: Promise<Wasm> | null = null;
const decoder = new TextDecoder();

export function wasmModule(): Promise<Wasm> {
  if (wasm) return Promise.resolve(wasm);
  if (!pending) {
    pending = (async () => {
      const res = await fetch('quakeview.wasm');
      if (!res.ok) throw new Error(`failed to fetch quakeview.wasm: ${res.status}`);
      const bytes = await res.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      wasm = instance.exports as unknown as Wasm;
      return wasm;
    })();
  }
  return pending;
}

function readCString(m: WebAssembly.Memory, ptr: number): string {
  const buf = new Uint8Array(m.buffer);
  let end = ptr;
  while (end < buf.length && buf[end] !== 0) end++;
  return decoder.decode(buf.subarray(ptr, end));
}

function intoWasm(w: Wasm, data: Uint8Array): number {
  const ptr = w.qview_alloc(data.length);
  new Uint8Array(w.memory.buffer, ptr, data.length).set(data);
  return ptr;
}

export interface Parsed<T> { json: T; bin: Uint8Array }

function callWasmRaw<T>(w: Wasm, resPtr: number, data: Uint8Array, allocPtr: number): Parsed<T> {
  const jsonText = readCString(w.memory, resPtr);
  const json = JSON.parse(jsonText) as T;
  let bin = new Uint8Array(0);
  if (!(json as { error?: string }).error) {
    const start = w.qview_bin_ptr();
    bin = new Uint8Array(w.memory.buffer, start, w.qview_bin_len()).slice();
  }
  w.qview_free(allocPtr, data.length);
  return { json, bin };
}

function callWasm<T>(
  w: Wasm, fn: (p: number, l: number) => number, data: Uint8Array, wantBin: boolean
): Parsed<T> {
  const ptr = intoWasm(w, data);
  const resPtr = fn(ptr, data.length);
  const jsonText = readCString(w.memory, resPtr);
  const json = JSON.parse(jsonText) as T;
  let bin = new Uint8Array(0);
  if (wantBin && !(json as { error?: string }).error) {
    const start = w.qview_bin_ptr();
    bin = new Uint8Array(w.memory.buffer, start, w.qview_bin_len()).slice();
  }
  w.qview_free(ptr, data.length);
  return { json, bin };
}

export async function parsePak(data: Uint8Array) {
  const w = await wasmModule();
  return callWasm<{ type: string; count: number; entries: PakEntry[]; error?: string }>(w, w.qview_parse_pak, data, false).json;
}
export async function parseZip(data: Uint8Array) {
  const w = await wasmModule();
  return callWasm<{ type: string; count: number; entries: ZipEntry[]; error?: string }>(w, w.qview_parse_zip, data, false).json;
}
export async function parseWad(data: Uint8Array) {
  const w = await wasmModule();
  return callWasm<{ type: string; count: number; entries: WadEntry[]; error?: string }>(w, w.qview_parse_wad, data, false).json;
}
export async function parseBsp(data: Uint8Array, lit?: Uint8Array): Promise<Parsed<BspInfo>> {
  const w = await wasmModule();
  if (lit && lit.length) {
    const bPtr = intoWasm(w, data);
    const lPtr = intoWasm(w, lit);
    return callWasmRaw<BspInfo>(w, w.qview_parse_bsp_lit(bPtr, data.length, lPtr, lit.length), data, bPtr);
  }
  return callWasm<BspInfo>(w, w.qview_parse_bsp, data, true);
}
export async function parseMdl(data: Uint8Array): Promise<Parsed<MdlInfo>> {
  const w = await wasmModule();
  return callWasm<MdlInfo>(w, w.qview_parse_mdl, data, true);
}
export async function parseSpr(data: Uint8Array): Promise<Parsed<SprInfo>> {
  const w = await wasmModule();
  return callWasm<SprInfo>(w, w.qview_parse_spr, data, true);
}
export async function parseDem(data: Uint8Array): Promise<Parsed<DemInfo>> {
  const w = await wasmModule();
  return callWasm<DemInfo>(w, w.qview_parse_dem, data, true);
}
export async function parseProgs(data: Uint8Array): Promise<Parsed<ProgsInfo>> {
  const w = await wasmModule();
  return callWasm<ProgsInfo>(w, w.qview_parse_progs, data, true);
}
