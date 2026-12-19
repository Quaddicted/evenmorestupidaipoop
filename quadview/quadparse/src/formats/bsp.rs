use crate::byte_reader::{err, Reader, RResult};
use serde::Serialize;

pub const BSP_VERSION: i32 = 29;
// version int whose bytes read "BSP2" (little-endian)
pub const BSP2_VERSION: i32 = 0x3250_5342;
// version int whose bytes read "2PSB" (little-endian, RMQ variant)
pub const BSP2_RMQ_VERSION: i32 = 0x4253_5032;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Flavor {
    Bsp29,
    Bsp2,
    Bsp2Rmq,
}

impl Flavor {
    fn from_version(v: i32) -> Option<Flavor> {
        match v {
            BSP_VERSION => Some(Flavor::Bsp29),
            BSP2_VERSION => Some(Flavor::Bsp2),
            BSP2_RMQ_VERSION => Some(Flavor::Bsp2Rmq),
            _ => None,
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Flavor::Bsp29 => "Quake BSP29",
            Flavor::Bsp2 => "Quake BSP2",
            Flavor::Bsp2Rmq => "Quake BSP2-RMQ (2PSB)",
        }
    }
}

const LUMP_ENTITIES: usize = 0;
const LUMP_MIPTEX: usize = 2;
const LUMP_VERTICES: usize = 3;
const LUMP_TEXINFO: usize = 6;
const LUMP_FACES: usize = 7;
const LUMP_EDGES: usize = 12;
const LUMP_SURFEDGES: usize = 13;
const LUMP_MODELS: usize = 14;
const NUM_LUMPS: usize = 15;

#[derive(Clone, Copy)]
struct Lump {
    ofs: u32,
    len: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextureStats {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub coverage_pct: f32,
    pub faces: u32,
    pub area: f32,
}

pub struct Bsp {
    pub format: Flavor,
    pub texture_stats: Vec<TextureStats>,
    pub tex_pixels: Vec<u8>,
    pub positions: Vec<f32>,
    pub uvs: Vec<f32>,
    pub groups: Vec<u32>,
    pub num_triangles: usize,
    pub entities: String,
    pub warnings: Vec<String>,
}

#[derive(Clone, Copy)]
struct Vec3([f32; 3]);

impl Vec3 {
    fn sub(a: Vec3, b: Vec3) -> Vec3 {
        Vec3([a.0[0] - b.0[0], a.0[1] - b.0[1], a.0[2] - b.0[2]])
    }
    fn cross(a: Vec3, b: Vec3) -> Vec3 {
        Vec3([
            a.0[1] * b.0[2] - a.0[2] * b.0[1],
            a.0[2] * b.0[0] - a.0[0] * b.0[2],
            a.0[0] * b.0[1] - a.0[1] * b.0[0],
        ])
    }
    fn dot(a: Vec3, b: Vec3) -> f32 {
        a.0[0] * b.0[0] + a.0[1] * b.0[1] + a.0[2] * b.0[2]
    }
}

struct TexInfo {
    s: [f32; 4],
    t: [f32; 4],
    miptex: i32,
}

struct MipTex {
    name: String,
    width: u32,
    height: u32,
    has_pixels: bool,
    pixel_ofs: usize, // offset into the BSP data of mip0 pixels
}

pub fn parse(data: &[u8]) -> RResult<Bsp> {
    let mut warnings = Vec::new();
    if data.len() < 8 {
        return err("file too small to be a BSP");
    }
    let mut r = Reader::new(data);
    let version = r.i32()?;
    let flavor = Flavor::from_version(version).ok_or_else(|| {
        crate::byte_reader::ReaderError(format!(
            "unsupported BSP version {version} (supported: BSP29, BSP2, 2PSB/RMQ)"
        ))
    })?;
    let mut lumps = [Lump { ofs: 0, len: 0 }; NUM_LUMPS];
    for i in 0..NUM_LUMPS {
        let ofs = r.u32()?;
        let len = r.u32()?;
        if ofs as usize + len as usize > data.len() {
            return err(format!("lump {i} out of bounds"));
        }
        lumps[i] = Lump { ofs, len };
    }

    let entities = {
        let l = lumps[LUMP_ENTITIES];
        let s = &data[l.ofs as usize..(l.ofs + l.len) as usize];
        String::from_utf8_lossy(s).into_owned()
    };

    // ---- vertices ----
    let l = lumps[LUMP_VERTICES];
    if l.len % 12 != 0 {
        return err("vertex lump size not a multiple of 12");
    }
    let nverts = (l.len / 12) as usize;
    let mut vr = Reader::new(data).at(l.ofs as usize);
    let mut verts = Vec::with_capacity(nverts);
    for _ in 0..nverts {
        verts.push(Vec3([vr.f32()?, vr.f32()?, vr.f32()?]));
    }

    // ---- miptex ----
    let l = lumps[LUMP_MIPTEX];
    let mut lr = Reader::new(data).at(l.ofs as usize);
    let mut miptex: Vec<MipTex> = Vec::new();
    if l.len >= 4 {
        let num = lr.i32()?;
        if num < 0 || num as usize > l.len as usize {
            return err("bad miptex count");
        }
        let mut ofs = Vec::with_capacity(num as usize);
        for _ in 0..num {
            let o = lr.i32()?;
            ofs.push(o);
        }
        for o in ofs {
            if o < 0 {
                miptex.push(MipTex {
                    name: "".into(),
                    width: 0,
                    height: 0,
                    has_pixels: false,
                    pixel_ofs: 0,
                });
                continue;
            }
            let abs = l.ofs as i64 + o as i64;
            if abs < 0 || abs as usize + 40 > data.len() {
                warnings.push("miptex entry out of bounds, skipped".into());
                miptex.push(MipTex {
                    name: "?".into(),
                    width: 16,
                    height: 16,
                    has_pixels: false,
                    pixel_ofs: 0,
                });
                continue;
            }
            let mut mr = Reader::new(data).at(abs as usize);
            let name = mr.cstring(16)?;
            let width = mr.i32()? as u32;
            let height = mr.i32()? as u32;
            let mut pix_ofs = [0i32; 4];
            for p in &mut pix_ofs {
                *p = mr.i32()?;
            }
            let mip0_ofs = abs as usize + pix_ofs[0].max(0) as usize;
            let has_pixels = pix_ofs[0] > 0
                && width > 0
                && height > 0
                && width <= 4096
                && height <= 4096
                && mip0_ofs + (width as usize * height as usize) <= data.len();
            miptex.push(MipTex {
                name,
                width: if width > 0 { width } else { 16 },
                height: if height > 0 { height } else { 16 },
                has_pixels,
                pixel_ofs: mip0_ofs,
            });
        }
    }

    // ---- texinfo ----
    let l = lumps[LUMP_TEXINFO];
    if l.len % 40 != 0 {
        return err("texinfo lump size not a multiple of 40");
    }
    let ntexinfo = (l.len / 40) as usize;
    let mut tr = Reader::new(data).at(l.ofs as usize);
    let mut texinfo = Vec::with_capacity(ntexinfo);
    for _ in 0..ntexinfo {
        let s = [tr.f32()?, tr.f32()?, tr.f32()?, tr.f32()?];
        let t = [tr.f32()?, tr.f32()?, tr.f32()?, tr.f32()?];
        let miptex = tr.i32()?;
        let _flags = tr.i32()?;
        texinfo.push(TexInfo { s, t, miptex });
    }

    // ---- edges ----
    let l = lumps[LUMP_EDGES];
    let nedges = match flavor {
        Flavor::Bsp29 => {
            if l.len % 4 != 0 {
                return err("edge lump size not a multiple of 4");
            }
            (l.len / 4) as usize
        }
        _ => {
            if l.len % 8 != 0 {
                return err("edge lump size not a multiple of 8");
            }
            (l.len / 8) as usize
        }
    };
    let mut er = Reader::new(data).at(l.ofs as usize);
    let mut edges = Vec::with_capacity(nedges);
    for _ in 0..nedges {
        let (v0, v1) = match flavor {
            Flavor::Bsp29 => (er.u16()? as u32, er.u16()? as u32),
            _ => (er.u32()?, er.u32()?),
        };
        edges.push((v0, v1));
    }

    // ---- surfedges ----
    let l = lumps[LUMP_SURFEDGES];
    if l.len % 4 != 0 {
        return err("surfedge lump size not a multiple of 4");
    }
    let nsurf = (l.len / 4) as usize;
    let mut sr = Reader::new(data).at(l.ofs as usize);
    let mut surfedges = Vec::with_capacity(nsurf);
    for _ in 0..nsurf {
        surfedges.push(sr.i32()?);
    }

    // ---- faces ----
    let l = lumps[LUMP_FACES];
    let nfaces = match flavor {
        Flavor::Bsp29 => {
            if l.len % 20 != 0 {
                return err("face lump size not a multiple of 20");
            }
            (l.len / 20) as usize
        }
        _ => {
            if l.len % 28 != 0 {
                return err("face lump size not a multiple of 28");
            }
            (l.len / 28) as usize
        }
    };
    let mut fr = Reader::new(data).at(l.ofs as usize);
    struct Face {
        firstedge: i32,
        numedges: i32,
        texinfo: i32,
    }
    let mut faces = Vec::with_capacity(nfaces);
    for _ in 0..nfaces {
        let (firstedge, numedges, texinfo) = match flavor {
            Flavor::Bsp29 => {
                let _planenum = fr.u16()?;
                let _side = fr.i16()?;
                let firstedge = fr.i32()?;
                let numedges = fr.i16()? as i32;
                let texinfo = fr.i16()? as i32;
                fr.skip(8)?; // styles[4] + lightofs
                (firstedge, numedges, texinfo)
            }
            _ => {
                let _planenum = fr.i32()?;
                let _side = fr.i32()?;
                let firstedge = fr.i32()?;
                let numedges = fr.i32()?;
                let texinfo = fr.i32()?;
                fr.skip(8)?; // styles[4] + lightofs
                (firstedge, numedges, texinfo)
            }
        };
        faces.push(Face { firstedge, numedges, texinfo });
    }

    // ---- models: we render model 0 (world) ----
    let l = lumps[LUMP_MODELS];
    if l.len % 64 != 0 || l.len == 0 {
        return err("model lump missing or bad size");
    }
    let mut mr = Reader::new(data).at(l.ofs as usize);
    let _mins = [mr.f32()?, mr.f32()?, mr.f32()?];
    let _maxs = [mr.f32()?, mr.f32()?, mr.f32()?];
    let _origin = [mr.f32()?, mr.f32()?, mr.f32()?];
    let _headnode = [mr.i32()?, mr.i32()?, mr.i32()?, mr.i32()?];
    let _visleafs = mr.i32()?;
    let firstface = mr.i32()? as i32;
    let numfaces = mr.i32()? as i32;
    let face_range = if firstface >= 0 && numfaces > 0 {
        let end = firstface + numfaces;
        if (end as usize) <= nfaces {
            Some((firstface as usize, end as usize))
        } else {
            warnings.push("model 0 face range out of bounds, using all faces".into());
            None
        }
    } else {
        warnings.push("model 0 has no faces, using all faces".into());
        None
    };
    let (face_begin, face_end) = match face_range {
        Some((b, e)) => (b, e),
        None => (0, nfaces),
    };

    // ---- build mesh + coverage ----
    let mut positions: Vec<f32> = Vec::new();
    let mut uvs: Vec<f32> = Vec::new();
    let mut groups: Vec<u32> = Vec::new(); // [texIndex, firstTri, triCount]
    let mut num_triangles: usize = 0;

    let mut area_per_tex: std::collections::HashMap<usize, f32> = std::collections::HashMap::new();
    let mut faces_per_tex: std::collections::HashMap<usize, u32> = std::collections::HashMap::new();
    let mut total_area: f32 = 0.0;

    // First pass: coverage stats over the rendered face range.
    for f in &faces[face_begin..face_end] {
        if f.numedges < 3 {
            continue;
        }
        let ti = match f.texinfo {
            i if i >= 0 && (i as usize) < texinfo.len() => i as usize,
            _ => continue,
        };
        let verts_of = |k: usize| -> Option<Vec3> {
            let se = *surfedges.get(f.firstedge as usize + k)?;
            let e = edges.get(se.unsigned_abs() as usize)?;
            let vi = if se < 0 { e.1 } else { e.0 };
            verts.get(vi as usize).copied()
        };
        let (Some(v0), Some(v1), Some(v2)) = (verts_of(0), verts_of(1), verts_of(2)) else {
            continue;
        };
        let n = Vec3::cross(Vec3::sub(v1, v0), Vec3::sub(v2, v0));
        let area = Vec3::dot(n, n).sqrt() * 0.5;
        total_area += area;
        *area_per_tex.entry(ti).or_insert(0.0) += area;
        *faces_per_tex.entry(ti).or_insert(0) += 1;
    }

    // Second pass: triangle soup grouped by texture index.
    for f in &faces[face_begin..face_end] {
        if f.numedges < 3 {
            continue;
        }
        let ti = match f.texinfo {
            i if i >= 0 && (i as usize) < texinfo.len() => i as usize,
            _ => continue,
        };
        let info = &texinfo[ti];
        let corner = |k: usize| -> Option<(Vec3, f32, f32)> {
            let se = *surfedges.get(f.firstedge as usize + k)?;
            let e = edges.get(se.unsigned_abs() as usize)?;
            let vi = if se < 0 { e.1 } else { e.0 };
            let v = *verts.get(vi as usize)?;
            let u = Vec3::dot(v, Vec3([info.s[0], info.s[1], info.s[2]])) + info.s[3];
            let w = Vec3::dot(v, Vec3([info.t[0], info.t[1], info.t[2]])) + info.t[3];
            Some((v, u, w))
        };
        let Some(c0) = corner(0) else { continue };
        let mut fan = Vec::with_capacity(f.numedges as usize);
        fan.push(c0);
        for k in 1..f.numedges as usize {
            if let Some(c) = corner(k) {
                fan.push(c);
            }
        }
        if fan.len() < 3 {
            continue;
        }
        let tri_count = fan.len() - 2;
        let n_groups = groups.len();
        if n_groups >= 3 && groups[n_groups - 3] == ti as u32 {
            groups[n_groups - 1] += tri_count as u32;
        } else {
            groups.extend_from_slice(&[ti as u32, num_triangles as u32, tri_count as u32]);
        }
        num_triangles += tri_count;
        for i in 1..fan.len() - 1 {
            for c in [fan[0], fan[i], fan[i + 1]] {
                positions.extend_from_slice(&c.0 .0);
                uvs.extend_from_slice(&[c.1, c.2]);
            }
        }
    }

    // ---- texture pixels + stats ----
    let palette = crate::QUAKE_PALETTE;
    let mut tex_pixels: Vec<u8> = Vec::new();
    let mut texture_stats: Vec<TextureStats> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut ti_order: Vec<usize> = Vec::new();
    for g in groups.chunks(3) {
        let t = g[0] as usize;
        if seen.insert(t) {
            ti_order.push(t);
        }
    }
    for &t in &ti_order {
        let info = &texinfo[t];
        let mt = if info.miptex >= 0 && (info.miptex as usize) < miptex.len() {
            &miptex[info.miptex as usize]
        } else {
            warnings.push(format!(
                "texinfo {t} references missing miptex {}, rendered magenta",
                info.miptex
            ));
            push_placeholder(&mut tex_pixels);
            let name = format!("texinfo_{t}");
            let area = *area_per_tex.get(&t).unwrap_or(&0.0);
            let faces = *faces_per_tex.get(&t).unwrap_or(&0);
            texture_stats.push(TextureStats {
                name,
                width: 16,
                height: 16,
                coverage_pct: if total_area > 0.0 { area * 100.0 / total_area } else { 0.0 },
                faces,
                area,
            });
            continue;
        };
        let (w, h) = (mt.width, mt.height);
        let start = tex_pixels.len();
        tex_pixels.resize(start + (w as usize * h as usize * 4), 255);
        if mt.has_pixels {
            let src = &data[mt.pixel_ofs..mt.pixel_ofs + (w as usize * h as usize)];
            for (i, &p) in src.iter().enumerate() {
                let o = start + i * 4;
                let pi = p as usize * 3;
                tex_pixels[o] = palette[pi];
                tex_pixels[o + 1] = palette[pi + 1];
                tex_pixels[o + 2] = palette[pi + 2];
                tex_pixels[o + 3] = 255;
            }
        } else {
            warnings.push(format!("texture '{}' has no pixel data, rendered gray", mt.name));
            for i in 0..(w as usize * h as usize) {
                let o = start + i * 4;
                tex_pixels[o] = 128;
                tex_pixels[o + 1] = 128;
                tex_pixels[o + 2] = 128;
            }
        }
        let area = *area_per_tex.get(&t).unwrap_or(&0.0);
        let faces = *faces_per_tex.get(&t).unwrap_or(&0);
        texture_stats.push(TextureStats {
            name: if mt.name.is_empty() { format!("unnamed_{t}") } else { mt.name.clone() },
            width: w,
            height: h,
            coverage_pct: if total_area > 0.0 { area * 100.0 / total_area } else { 0.0 },
            faces,
            area,
        });
    }

    Ok(Bsp {
        format: flavor,
        texture_stats,
        tex_pixels,
        positions,
        uvs,
        groups,
        num_triangles,
        entities,
        warnings,
    })
}

fn push_placeholder(pixels: &mut Vec<u8>) {
    for _ in 0..(16 * 16) {
        pixels.extend_from_slice(&[255, 0, 255, 255]);
    }
}
