/* tslint:disable */
/* eslint-disable */

/**
 * Parse a Quake 1 BSP (BSP29) file. Renders model 0 (the world).
 */
export class BspData {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    entities(): string;
    /**
     * Format label: "Quake BSP29" | "Quake BSP2" | "Quake BSP2-RMQ (2PSB)"
     */
    format(): string;
    /**
     * Group table: triples [textureIndex, firstTriangle, triangleCount].
     */
    groups(): Uint32Array;
    num_triangles(): number;
    positions(): Float32Array;
    tex_pixels(): Uint8Array;
    /**
     * JSON array of texture stats:
     * [{ name, width, height, coveragePct, faces, area }]
     */
    textures_json(): string;
    uvs(): Float32Array;
    warnings(): string;
}

export class MdlData {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Frame names (numframes).
     */
    frame_names(): string[];
    /**
     * Frame durations in seconds (numframes).
     */
    frame_times(): Float32Array;
    /**
     * Triangle vertex indices, numtris*3.
     */
    indices(): Uint32Array;
    num_frames(): number;
    num_skins(): number;
    num_verts(): number;
    /**
     * Vertex positions of every frame, concatenated (numframes * numverts * 3).
     */
    positions(): Float32Array;
    skin_height(): number;
    /**
     * RGBA pixels of every skin, concatenated (skinWidth x skinHeight each).
     */
    skin_pixels(): Uint8Array;
    skin_width(): number;
    /**
     * UV per triangle corner: 2 floats per corner, numtris*3*2 total.
     */
    uvs(): Float32Array;
    warnings(): string;
}

/**
 * Parse a Quake 2 .wal texture.
 */
export class WalData {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    contents(): number;
    flags(): number;
    height(): number;
    pixels(): Uint8Array;
    width(): number;
}

/**
 * Extract entry `index` (in archive_list order) from a PAK or ZIP.
 */
export function archive_extract(data: Uint8Array | number[], index: number): Uint8Array;

/**
 * List the entries of a PAK or ZIP archive. Returns JSON:
 * { "kind": "pak"|"zip", "entries": [ { "name": string, "size": number } ] }
 */
export function archive_list(data: Uint8Array | number[]): string;

/**
 * Guess whether a file is a supported archive.
 */
export function is_archive(data: Uint8Array | number[]): boolean;

export function parse_bsp(data: Uint8Array | number[]): BspData;

/**
 * Decode a Quake .lmp image to RGBA. Provide width/height when the file has
 * no header (e.g. conchars.lmp is 128x128); pass 0 to guess.
 */
export function parse_lmp(data: Uint8Array | number[], width: number, height: number, palette?: Uint8Array | number[] | null): Uint8Array;

export function parse_mdl(data: Uint8Array | number[]): MdlData;

export function parse_wal(data: Uint8Array | number[], palette?: Uint8Array | number[] | null): WalData;

export function version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_bspdata_free: (a: number, b: number) => void;
    readonly __wbg_mdldata_free: (a: number, b: number) => void;
    readonly __wbg_waldata_free: (a: number, b: number) => void;
    readonly archive_extract: (a: number, b: number, c: number) => [number, number, number, number];
    readonly archive_list: (a: number, b: number) => [number, number, number, number];
    readonly bspdata_entities: (a: number) => [number, number];
    readonly bspdata_format: (a: number) => [number, number];
    readonly bspdata_groups: (a: number) => [number, number];
    readonly bspdata_num_triangles: (a: number) => number;
    readonly bspdata_positions: (a: number) => [number, number];
    readonly bspdata_tex_pixels: (a: number) => [number, number];
    readonly bspdata_textures_json: (a: number) => [number, number];
    readonly bspdata_uvs: (a: number) => [number, number];
    readonly bspdata_warnings: (a: number) => [number, number];
    readonly is_archive: (a: number, b: number) => number;
    readonly mdldata_frame_names: (a: number) => [number, number];
    readonly mdldata_frame_times: (a: number) => [number, number];
    readonly mdldata_indices: (a: number) => [number, number];
    readonly mdldata_num_frames: (a: number) => number;
    readonly mdldata_num_skins: (a: number) => number;
    readonly mdldata_num_verts: (a: number) => number;
    readonly mdldata_positions: (a: number) => [number, number];
    readonly mdldata_skin_height: (a: number) => number;
    readonly mdldata_skin_pixels: (a: number) => [number, number];
    readonly mdldata_skin_width: (a: number) => number;
    readonly mdldata_uvs: (a: number) => [number, number];
    readonly mdldata_warnings: (a: number) => [number, number];
    readonly parse_bsp: (a: number, b: number) => [number, number, number];
    readonly parse_lmp: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly parse_mdl: (a: number, b: number) => [number, number, number];
    readonly parse_wal: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly version: () => [number, number];
    readonly waldata_contents: (a: number) => number;
    readonly waldata_flags: (a: number) => number;
    readonly waldata_height: (a: number) => number;
    readonly waldata_pixels: (a: number) => [number, number];
    readonly waldata_width: (a: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
