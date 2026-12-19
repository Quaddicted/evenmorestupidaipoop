mod byte_reader;
pub mod formats;

use serde::Serialize;
use wasm_bindgen::prelude::*;

pub use formats::bsp;
pub use formats::dem;
pub use formats::mdl;

#[derive(Serialize)]
pub struct ArchiveEntry {
    pub name: String,
    pub size: u32,
}

#[derive(Serialize)]
pub struct ArchiveListing {
    pub kind: String,
    pub entries: Vec<ArchiveEntry>,
}

/// Built-in Quake 1 palette (768 bytes, RGB triples).
pub const QUAKE_PALETTE: &[u8; 768] = include_bytes!("../assets/palette.bin");

#[wasm_bindgen]
pub fn version() -> String {
    "quadparse 0.1".to_string()
}

/// List the entries of a PAK or ZIP archive. Returns JSON:
/// { "kind": "pak"|"zip", "entries": [ { "name": string, "size": number } ] }
#[wasm_bindgen]
pub fn archive_list(data: &[u8]) -> Result<String, JsError> {
    let listing = formats::archive::list(data)
        .map_err(|e| JsError::new(&e.to_string()))?;
    serde_json::to_string(&listing).map_err(|e| JsError::new(&e.to_string()))
}

/// Extract entry `index` (in archive_list order) from a PAK or ZIP.
#[wasm_bindgen]
pub fn archive_extract(data: &[u8], index: usize) -> Result<Vec<u8>, JsError> {
    formats::archive::extract(data, index).map_err(|e| JsError::new(&e.to_string()))
}

/// Parse a Quake 1 BSP (BSP29) file. Renders model 0 (the world).
#[wasm_bindgen]
pub struct BspData {
    inner: bsp::Bsp,
}

#[wasm_bindgen]
impl BspData {
    /// Format label: "Quake BSP29" | "Quake BSP2" | "Quake BSP2-RMQ (2PSB)"
    pub fn format(&self) -> String {
        self.inner.format.label().to_string()
    }
    /// JSON array of texture stats:
    /// [{ name, width, height, coveragePct, faces, area }]
    pub fn textures_json(&self) -> String {
        serde_json::to_string(&self.inner.texture_stats).unwrap_or_else(|_| "[]".into())
    }
    pub fn tex_pixels(&self) -> Vec<u8> {
        self.inner.tex_pixels.clone()
    }
    pub fn positions(&self) -> Vec<f32> {
        self.inner.positions.clone()
    }
    pub fn uvs(&self) -> Vec<f32> {
        self.inner.uvs.clone()
    }
    /// Group table: triples [textureIndex, firstTriangle, triangleCount].
    pub fn groups(&self) -> Vec<u32> {
        self.inner.groups.clone()
    }
    pub fn num_triangles(&self) -> u32 {
        self.inner.num_triangles as u32
    }
    pub fn entities(&self) -> String {
        self.inner.entities.clone()
    }
    /// Per-corner lightmap colors (rgb floats, same layout as positions).
    pub fn colors(&self) -> Vec<f32> {
        self.inner.colors.clone()
    }
    /// Whether the map had usable lightmap data.
    pub fn has_lighting(&self) -> bool {
        self.inner.has_lighting
    }
    /// e.g. " (colored lighting from .lit)" or "".
    pub fn lighting_label(&self) -> String {
        self.inner.lighting_label.clone()
    }
    pub fn warnings(&self) -> String {
        self.inner.warnings.join("\n")
    }
}

#[wasm_bindgen]
pub fn parse_bsp(data: &[u8]) -> Result<BspData, JsError> {
    let inner = bsp::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(BspData { inner })
}

/// Parse a BSP with an optional companion .lit file for colored lighting.
#[wasm_bindgen]
pub fn parse_bsp_with_lit(data: &[u8], lit: Option<Vec<u8>>) -> Result<BspData, JsError> {
    let inner =
        bsp::parse_with_lit(data, lit.as_deref()).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(BspData { inner })
}

#[wasm_bindgen]
pub struct MdlData {
    inner: mdl::Mdl,
}

#[wasm_bindgen]
impl MdlData {
    pub fn skin_width(&self) -> u32 {
        self.inner.skin_width
    }
    pub fn skin_height(&self) -> u32 {
        self.inner.skin_height
    }
    pub fn num_verts(&self) -> u32 {
        self.inner.num_verts
    }
    pub fn num_skins(&self) -> u32 {
        self.inner.num_skins
    }
    pub fn num_frames(&self) -> u32 {
        self.inner.frame_names.len() as u32
    }
    /// RGBA pixels of every skin, concatenated (skinWidth x skinHeight each).
    pub fn skin_pixels(&self) -> Vec<u8> {
        self.inner.skin_pixels.clone()
    }
    /// UV per triangle corner: 2 floats per corner, numtris*3*2 total.
    pub fn uvs(&self) -> Vec<f32> {
        self.inner.uvs.clone()
    }
    /// Triangle vertex indices, numtris*3.
    pub fn indices(&self) -> Vec<u32> {
        self.inner.indices.clone()
    }
    /// Vertex positions of every frame, concatenated (numframes * numverts * 3).
    pub fn positions(&self) -> Vec<f32> {
        self.inner.positions.clone()
    }
    /// Frame names (numframes).
    pub fn frame_names(&self) -> Vec<String> {
        self.inner.frame_names.clone()
    }
    /// Frame durations in seconds (numframes).
    pub fn frame_times(&self) -> Vec<f32> {
        self.inner.frame_times.clone()
    }
    pub fn warnings(&self) -> String {
        self.inner.warnings.join("\n")
    }
}

#[wasm_bindgen]
pub fn parse_mdl(data: &[u8]) -> Result<MdlData, JsError> {
    let inner = mdl::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(MdlData { inner })
}

/// Decode a Quake .lmp image to RGBA. Provide width/height when the file has
/// no header (e.g. conchars.lmp is 128x128); pass 0 to guess.
#[wasm_bindgen]
pub fn parse_lmp(data: &[u8], width: u32, height: u32, palette: Option<Vec<u8>>) -> Result<Vec<u8>, JsError> {
    let pal = palette
        .filter(|p| p.len() >= 768)
        .unwrap_or_else(|| QUAKE_PALETTE.to_vec());
    formats::lmp::decode(data, width, height, &pal).map_err(|e| JsError::new(&e.to_string()))
}

/// Parse a Quake 2 .wal texture.
#[wasm_bindgen]
pub struct WalData {
    inner: formats::wal::Wal,
}

#[wasm_bindgen]
impl WalData {
    pub fn width(&self) -> u32 {
        self.inner.width
    }
    pub fn height(&self) -> u32 {
        self.inner.height
    }
    pub fn flags(&self) -> u32 {
        self.inner.flags
    }
    pub fn contents(&self) -> u32 {
        self.inner.contents
    }
    pub fn pixels(&self) -> Vec<u8> {
        self.inner.pixels.clone()
    }
}

#[wasm_bindgen]
pub fn parse_wal(data: &[u8], palette: Option<Vec<u8>>) -> Result<WalData, JsError> {
    let inner = formats::wal::parse(data, palette.as_deref())
        .map_err(|e| JsError::new(&e.to_string()))?;
    Ok(WalData { inner })
}

/// Parse a Quake .spr sprite file.
#[wasm_bindgen]
pub struct SprData {
    inner: formats::spr::Spr,
}

#[wasm_bindgen]
impl SprData {
    pub fn sprite_type(&self) -> i32 {
        self.inner.sprite_type
    }
    pub fn type_label(&self) -> String {
        self.inner.type_label.clone()
    }
    pub fn num_frames(&self) -> u32 {
        self.inner.num_frames
    }
    /// JSON array of frames: [{width, height, originX, originY, interval}]
    pub fn frames_json(&self) -> String {
        serde_json::to_string(&self.inner.frames).unwrap_or_else(|_| "[]".into())
    }
    /// RGBA pixels of all frames concatenated.
    pub fn pixels(&self) -> Vec<u8> {
        self.inner.pixels.clone()
    }
    pub fn warnings(&self) -> String {
        self.inner.warnings.join("\n")
    }
}

#[wasm_bindgen]
pub fn parse_spr(data: &[u8]) -> Result<SprData, JsError> {
    let inner = formats::spr::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(SprData { inner })
}

/// Parse a QuakeC progs.dat file (v6).
#[wasm_bindgen]
pub struct ProgsData {
    inner: formats::progs::Progs,
}

#[wasm_bindgen]
impl ProgsData {
    /// JSON summary: {version, crc, numStatements, numFunctions, ...}
    pub fn summary_json(&self) -> String {
        serde_json::to_string(&self.inner.summary).unwrap_or_else(|_| "{}".into())
    }
    /// JSON array of functions: [{name, file, firstStatement, numStatements,
    /// parmStart, locals, numParms, parmSizes}]
    pub fn functions_json(&self) -> String {
        serde_json::to_string(&self.inner.functions).unwrap_or_else(|_| "[]".into())
    }
    /// JSON array of global defs: [{name, ofs, typeName, saved}]
    pub fn globals_json(&self) -> String {
        serde_json::to_string(&self.inner.globals).unwrap_or_else(|_| "[]".into())
    }
    /// JSON array of entity field defs: [{name, ofs, typeName, saved}]
    pub fn fields_json(&self) -> String {
        serde_json::to_string(&self.inner.fields).unwrap_or_else(|_| "[]".into())
    }
    /// Disassembly of one function as JSON lines: [{addr, op, a, b, c, sa, sb, sc}]
    pub fn disasm_json(&self, func_index: usize) -> Result<String, JsError> {
        let lines = self.inner.disasm(func_index).map_err(|e| JsError::new(&e.to_string()))?;
        serde_json::to_string(&lines).map_err(|e| JsError::new(&e.to_string()))
    }
    /// All strings of the string table (JSON array).
    pub fn strings_json(&self) -> String {
        serde_json::to_string(&self.inner.strings()).unwrap_or_else(|_| "[]".into())
    }
    /// Raw global floats (for data inspection).
    pub fn global_values(&self) -> Vec<f32> {
        self.inner.global_values()
    }
}

#[wasm_bindgen]
pub fn parse_progs(data: &[u8]) -> Result<ProgsData, JsError> {
    let inner = formats::progs::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(ProgsData { inner })
}

/// Parse a Quake .dem demo file (NQ protocol 29; older demos get metadata only).
#[wasm_bindgen]
pub struct DemData {
    inner: dem::Demo,
}

#[wasm_bindgen]
impl DemData {
    /// JSON info: {track, protocol, maxclients, gametype, levelname, models[],
    /// sounds[], duration, numFrames, numBlocks}
    pub fn info_json(&self) -> String {
        serde_json::to_string(&self.inner.info).unwrap_or_else(|_| "{}".into())
    }
    /// JSON array of players: [{name, frags, colors, shirt, pants}]
    pub fn players_json(&self) -> String {
        serde_json::to_string(&self.inner.players).unwrap_or_else(|_| "[]".into())
    }
    /// JSON array of events: [{time, kind, text}]
    pub fn events_json(&self) -> String {
        serde_json::to_string(&self.inner.events).unwrap_or_else(|_| "[]".into())
    }
    /// Whether the entity timeline could be decoded.
    pub fn entity_replay(&self) -> bool {
        self.inner.entity_replay
    }
    pub fn view_entity(&self) -> u32 {
        self.inner.view_entity
    }
    pub fn duration(&self) -> f32 {
        self.inner.info.duration
    }
    pub fn num_frames(&self) -> u32 {
        self.inner.info.num_frames
    }
    /// Frame times (numFrames).
    pub fn frame_times(&self) -> Vec<f32> {
        self.inner.frame_times.clone()
    }
    /// Entity counts per frame (numFrames).
    pub fn frame_counts(&self) -> Vec<u32> {
        self.inner.frame_counts.clone()
    }
    /// Entity numbers, packed per frame (sum of frameCounts).
    pub fn ent_nums(&self) -> Vec<u32> {
        self.inner.ent_nums.clone()
    }
    /// Per-entity metadata bytes: model, frame, skin, effects (4 per entity).
    pub fn ent_meta(&self) -> Vec<u8> {
        self.inner.ent_meta.clone()
    }
    /// Per-entity origin+angles (6 floats per entity).
    pub fn ent_data(&self) -> Vec<f32> {
        self.inner.ent_data.clone()
    }
    /// Recorded client viewangles per frame.
    pub fn frame_viewangles(&self) -> Vec<f32> {
        let mut v = Vec::with_capacity(self.inner.frame_viewangles.len() * 3);
        for a in &self.inner.frame_viewangles {
            v.extend_from_slice(a);
        }
        v
    }
    /// Static entities (svc_spawnstatic), stored once.
    pub fn static_nums(&self) -> Vec<u32> {
        self.inner.static_nums.clone()
    }
    pub fn static_meta(&self) -> Vec<u8> {
        self.inner.static_meta.clone()
    }
    pub fn static_data(&self) -> Vec<f32> {
        self.inner.static_data.clone()
    }
    /// Per-frame client health.
    pub fn frame_health(&self) -> Vec<i32> {
        self.inner.frame_health.clone()
    }
    pub fn warnings(&self) -> String {
        self.inner.warnings.join("\n")
    }
}

#[wasm_bindgen]
pub fn parse_dem(data: &[u8]) -> Result<DemData, JsError> {
    let inner = dem::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(DemData { inner })
}

/// Guess whether a file is a supported archive.
#[wasm_bindgen]
pub fn is_archive(data: &[u8]) -> bool {
    data.len() >= 4 && (&data[..4] == b"PACK" || &data[..2] == b"PK")
}
