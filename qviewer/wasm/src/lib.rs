use std::fmt::Write as _;

// ---------- wasm ABI state ----------
static mut JSON_PTR: usize = 0;
static mut JSON_LEN: usize = 0;
static mut BIN_PTR: usize = 0;
static mut BIN_LEN: usize = 0;

#[no_mangle]
pub extern "C" fn qview_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::with_capacity(len);
    let ptr = v.as_mut_ptr();
    std::mem::forget(v);
    ptr
}

#[no_mangle]
pub extern "C" fn qview_free(ptr: *mut u8, len: usize) {
    unsafe {
        drop(Vec::from_raw_parts(ptr, 0, len));
    }
}

fn store_json(s: String) -> *const u8 {
    let mut v = s.into_bytes();
    v.push(0);
    let ptr = v.as_ptr() as usize;
    let len = v.len() - 1;
    unsafe {
        JSON_PTR = ptr;
        JSON_LEN = len;
        std::mem::forget(v);
    }
    ptr as *const u8
}

fn store_bin(b: Vec<u8>) {
    let ptr = b.as_ptr() as usize;
    let len = b.len();
    unsafe {
        BIN_PTR = ptr;
        BIN_LEN = len;
        std::mem::forget(b);
    }
}

#[no_mangle]
pub extern "C" fn qview_bin_ptr() -> usize {
    unsafe { BIN_PTR }
}
#[no_mangle]
pub extern "C" fn qview_bin_len() -> usize {
    unsafe { BIN_LEN }
}

#[no_mangle]
pub extern "C" fn qview_version() -> u32 {
    1
}

// ---------- little-endian readers ----------
fn u16_at(d: &[u8], o: usize) -> usize {
    (d[o] as usize) | ((d[o + 1] as usize) << 8)
}
fn i32_at(d: &[u8], o: usize) -> i32 {
    (d[o] as i32) | ((d[o + 1] as i32) << 8) | ((d[o + 2] as i32) << 16) | ((d[o + 3] as i32) << 24)
}
fn f32_at(d: &[u8], o: usize) -> f32 {
    f32::from_bits(i32_at(d, o) as u32)
}

fn json_escape(s: &str) -> String {
    let mut o = String::new();
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(o, "\\u{:04x}", c as u32);
            }
            c => o.push(c),
        }
    }
    o
}

// fit: byte length that divides exactly by candidate record sizes
fn fits(len: usize, sizes: &[usize]) -> Vec<usize> {
    sizes.iter().cloned().filter(|s| len % s == 0 && len > 0).collect()
}

// ---------- PAK ----------
#[no_mangle]
pub extern "C" fn qview_parse_pak(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let json = parse_pak(d).unwrap_or_else(|e| format!("{{\"error\":\"{}\"}}", json_escape(&e)));
    store_json(json)
}

fn parse_pak(d: &[u8]) -> Result<String, String> {
    if d.len() < 12 || &d[0..4] != b"PACK" {
        return Err("not a PAK file".into());
    }
    let dirofs = i32_at(d, 4) as usize;
    let dirlen = i32_at(d, 8) as usize;
    if dirlen % 64 != 0 || dirofs + dirlen > d.len() {
        return Err("bad PAK directory".into());
    }
    let n = dirlen / 64;
    let mut out = String::from("{\"type\":\"pak\",\"count\":");
    let _ = write!(out, "{},\"entries\":[", n);
    for i in 0..n {
        let e = &d[dirofs + i * 64..];
        let mut nameend = 56;
        for j in 0..56 {
            if e[j] == 0 {
                nameend = j;
                break;
            }
        }
        let name = String::from_utf8_lossy(&e[..nameend]);
        let pos = i32_at(e, 56) as usize;
        let elen = i32_at(e, 60) as usize;
        if i > 0 {
            out.push(',');
        }
        let _ = write!(
            out,
            "{{\"name\":\"{}\",\"offset\":{},\"size\":{}}}",
            json_escape(&name),
            pos,
            elen
        );
    }
    out.push_str("]}");
    Ok(out)
}

// ---------- ZIP (central directory listing only; decompression in JS) ----------
#[no_mangle]
pub extern "C" fn qview_parse_zip(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let json = parse_zip(d).unwrap_or_else(|e| format!("{{\"error\":\"{}\"}}", json_escape(&e)));
    store_json(json)
}

fn parse_zip(d: &[u8]) -> Result<String, String> {
    // find End Of Central Directory
    let scan_start = d.len().saturating_sub(66_000);
    let mut eocd = None;
    let mut i = d.len() - 22;
    loop {
        if &d[i..i + 4] == b"PK\x05\x06" {
            eocd = Some(i);
            break;
        }
        if i == scan_start || i == 0 {
            break;
        }
        i -= 1;
    }
    let e = match eocd {
        Some(e) => e,
        None => return Err("not a ZIP file (no EOCD)".into()),
    };
    let cd_size = i32_at(d, e + 12) as usize;
    let cd_ofs = i32_at(d, e + 16) as usize;
    let n = u16_at(d, e + 10);
    let mut out = String::from("{\"type\":\"zip\",\"count\":");
    let _ = write!(out, "{},\"entries\":[", n);
    let mut p = cd_ofs;
    for i in 0..n {
        if p + 46 > d.len() || &d[p..p + 4] != b"PK\x01\x02" {
            return Err("bad central directory".into());
        }
        let c = &d[p..];
        let method = u16_at(c, 10);
        let csize = i32_at(c, 20) as u32 as usize;
        let usize_ = i32_at(c, 24) as u32 as usize;
        let namelen = u16_at(c, 28);
        let extralen = u16_at(c, 30);
        let local_ofs = i32_at(c, 42) as usize;
        let name = String::from_utf8_lossy(&c[46..46 + namelen]).into_owned();
        let dir_end = name.ends_with('/');
        if i > 0 {
            out.push(',');
        }
        let _ = write!(
            out,
            "{{\"name\":\"{}\",\"method\":{},\"size\":{},\"compressedSize\":{},\"offset\":{}}}",
            json_escape(&name),
            method,
            usize_,
            csize,
            local_ofs,
        );
        let _ = dir_end;
        p += 46 + namelen + extralen + u16_at(c, 32);
    }
    let _ = cd_size;
    out.push_str("]}");
    Ok(out)
}

// ---------- BSP (Quake v29) ----------
#[no_mangle]
pub extern "C" fn qview_parse_bsp(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let res = parse_bsp(d, None);
    let json = match res {
        Ok((j, bin)) => {
            store_bin(bin);
            j
        }
        Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
    };
    store_json(json)
}

#[no_mangle]
pub extern "C" fn qview_parse_bsp_lit(data: *const u8, len: usize, lit_data: *const u8, lit_len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let lit = if lit_len > 0 {
        Some(unsafe { std::slice::from_raw_parts(lit_data, lit_len) })
    } else {
        None
    };
    let res = parse_bsp(d, lit);
    let json = match res {
        Ok((j, bin)) => {
            store_bin(bin);
            j
        }
        Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
    };
    store_json(json)
}

// ---------- endian-aware readers ----------
fn rd_u16(d: &[u8], o: usize, be: bool) -> usize {
    if be {
        ((d[o] as usize) << 8) | (d[o + 1] as usize)
    } else {
        (d[o] as usize) | ((d[o + 1] as usize) << 8)
    }
}
fn rd_i32(d: &[u8], o: usize, be: bool) -> i32 {
    let b = &d[o..o + 4];
    if be {
        ((b[0] as i32) << 24) | ((b[1] as i32) << 16) | ((b[2] as i32) << 8) | (b[3] as i32)
    } else {
        (b[0] as i32) | ((b[1] as i32) << 8) | ((b[2] as i32) << 16) | ((b[3] as i32) << 24)
    }
}
fn rd_f32(d: &[u8], o: usize, be: bool) -> f32 {
    f32::from_bits(rd_i32(d, o, be) as u32)
}

struct FaceLayout {
    size: usize,
    planenum: usize,
    side: usize,        // usize::MAX = no side field
    firstedge: usize,
    numedges: usize,
    texinfo: usize,
    lightofs: usize,
    styles: usize,      // offset of the 4 style bytes
    wide: bool,         // planenum/side/firstedge/numedges/texinfo are i32 instead of i16/i32 mix
}

fn bsp29_face_layouts() -> Vec<FaceLayout> {
    vec![
        // Quake v29 dface_t (20 bytes): i16 planenum, i16 side, i32 firstedge,
        // i16 numedges, i16 texinfo, byte styles[4], i32 lightofs
        FaceLayout { size: 20, planenum: 0, side: 2, firstedge: 4, numedges: 8, texinfo: 10, lightofs: 16, styles: 12, wide: false },
    ]
}

fn bsp2_face_layout() -> FaceLayout {
    // bsp2_dface_t (28 bytes): i32 planenum, i32 side, i32 firstedge,
    // i32 numedges, i32 texinfo, byte styles[4], i32 lightofs
    FaceLayout { size: 28, planenum: 0, side: 4, firstedge: 8, numedges: 12, texinfo: 16, lightofs: 24, styles: 20, wide: true }
}

fn parse_bsp(d: &[u8], lit: Option<&[u8]>) -> Result<(String, Vec<u8>), String> {
    if d.len() < 124 {
        return Err("file too small for BSP header".into());
    }
    // Format detection: v29 (int version 29), BSP2 ("BSP2" magic) and
    // BSP2-RMQ ("2PSB" magic) — both BSP2 variants are LITTLE-endian and share
    // the same face/edge structure (they only differ in nodes/leafs, which we
    // don't parse).
    let (format, be, face_cands): (&str, bool, Vec<FaceLayout>) = if &d[0..4] == b"BSP2" {
        ("bsp2", false, vec![bsp2_face_layout()])
    } else if &d[0..4] == b"2PSB" {
        ("bsp2rmq", false, vec![bsp2_face_layout()])
    } else {
        let version = rd_i32(d, 0, false);
        if version == 29 {
            ("bsp29", false, bsp29_face_layouts())
        } else {
            return Err(format!("unsupported BSP version {} (expected 29 / BSP2 / 2PSB)", version));
        }
    };
    // bsp2 uses 32-bit edges (bsp2_dedge_t), v29 uses 16-bit (dedge_t)
    let edge_size = if format == "bsp29" { 4 } else { 8 };

    let lump = |i: usize| -> (usize, usize) {
        let ofs = rd_i32(d, 4 + i * 8, be) as usize;
        let l = rd_i32(d, 8 + i * 8, be) as usize;
        (ofs, l)
    };
    let (_, planes_len) = lump(1);
    let (miptex_ofs, miptex_len) = lump(2);
    let (verts_ofs, verts_len) = lump(3);
    let (texinfo_ofs, texinfo_len) = lump(6);
    let (faces_ofs, faces_len) = lump(7);
    let (light_ofs, light_len) = lump(8);
    let (edges_ofs, edges_len) = lump(12);
    let (surfedges_ofs, surfedges_len) = lump(13);

    let nplanes = planes_len / 20;
    let nverts = verts_len / 12;
    let nedges = edges_len / edge_size;
    let nsurfedges = surfedges_len / 4;
    let ntexinfo = texinfo_len / 40;

    // miptex lump
    if miptex_len < 4 || miptex_ofs + miptex_len > d.len() {
        return Err("bad miptex lump".into());
    }
    let nmip = rd_i32(d, miptex_ofs, be) as usize;
    struct Mip {
        name: String,
        w: usize,
        h: usize,
        px_ofs: usize, // absolute offset of mip0 pixels
    }
    let mut mips: Vec<Option<Mip>> = Vec::with_capacity(nmip);
    for i in 0..nmip {
        let rel = rd_i32(d, miptex_ofs + 4 + i * 4, be);
        if rel < 0 {
            mips.push(None);
            continue;
        }
        let m = miptex_ofs + rel as usize;
        if m + 40 > d.len() {
            mips.push(None);
            continue;
        }
        let mut nameend = 16;
        for j in 0..16 {
            if d[m + j] == 0 {
                nameend = j;
                break;
            }
        }
        let name = String::from_utf8_lossy(&d[m..m + nameend]).into_owned();
        let w = rd_i32(d, m + 16, be);
        let h = rd_i32(d, m + 20, be);
        let mip0 = rd_i32(d, m + 24, be) as usize;
        if w <= 0 || h <= 0 || mip0 == 0 {
            mips.push(None);
            continue;
        }
        mips.push(Some(Mip {
            name,
            w: w as usize,
            h: h as usize,
            px_ofs: m + mip0,
        }));
    }

    // face layout detection (v29 only has one candidate; bsp2 is fixed but still validated)
    let cands: Vec<FaceLayout> = face_cands.into_iter().filter(|l| faces_len % l.size == 0 && faces_len > 0).collect();
    if cands.is_empty() {
        return Err("bad faces lump".into());
    }
    let read_face = |f: &[u8], fl: &FaceLayout| -> (i32, i32, i32, i32, i32) {
        // (planenum, firstedge, numedges, texinfo, lightofs); side read separately
        if fl.wide {
            (
                rd_i32(f, fl.planenum, be),
                rd_i32(f, fl.firstedge, be),
                rd_i32(f, fl.numedges, be),
                rd_i32(f, fl.texinfo, be),
                rd_i32(f, fl.lightofs, be),
            )
        } else {
            (
                rd_u16(f, fl.planenum, be) as i32,
                rd_i32(f, fl.firstedge, be),
                rd_u16(f, fl.numedges, be) as i32,
                rd_u16(f, fl.texinfo, be) as i32,
                rd_i32(f, fl.lightofs, be),
            )
        }
    };
    let read_side = |f: &[u8], fl: &FaceLayout| -> i32 {
        if fl.side == usize::MAX {
            0
        } else if fl.wide {
            rd_i32(f, fl.side, be)
        } else {
            rd_u16(f, fl.side, be) as i32
        }
    };
    let score = |fl: &FaceLayout| -> (f64, usize) {
        let n = faces_len / fl.size;
        if n == 0 {
            return (0.0, n);
        }
        let mut ok = 0usize;
        let sample = n.min(400);
        for i in 0..sample {
            let f = &d[faces_ofs + i * fl.size..];
            let (planenum, firstedge, numedges, texinfo, lightofs) = read_face(f, fl);
            let planenum_ok = planenum >= 0 && planenum < nplanes as i32;
            let e = firstedge >= 0 && numedges >= 0 && (firstedge + numedges) <= nsurfedges as i32;
            let t = texinfo >= 0 && texinfo < ntexinfo as i32;
            let l = lightofs == -1 || lightofs < light_len as i32 + 0x18;
            if planenum_ok && e && t && l {
                ok += 1;
            }
        }
        (ok as f64 / sample as f64, n)
    };
    let mut best = cands[0].clone_shadow();
    let mut best_score = -1.0f64;
    for c in &cands {
        let (s, _) = score(c);
        if s > best_score {
            best_score = s;
            best = c.clone_shadow();
        }
    }
    if best_score < 0.9 {
        return Err("could not detect face structure (is this a Quake BSP?)".into());
    }
    let fl = best;
    let nfaces = faces_len / fl.size;

    // texinfo
    struct TexInfo {
        vecs: [[f32; 4]; 2],
        miptex: i32,
    }
    let mut tinfos: Vec<TexInfo> = Vec::with_capacity(ntexinfo);
    for i in 0..ntexinfo {
        let t = texinfo_ofs + i * 40;
        let mut vecs = [[0f32; 4]; 2];
        for r in 0..2 {
            for c in 0..4 {
                vecs[r][c] = rd_f32(d, t + (r * 4 + c) * 4, be);
            }
        }
        tinfos.push(TexInfo {
            vecs,
            miptex: rd_i32(d, t + 32, be),
        });
    }

    // Per-texture accumulation
    struct TexAcc {
        area: f64,
        faces: usize,
    }
    let mut acc: Vec<TexAcc> = mips.iter().map(|_| TexAcc { area: 0.0, faces: 0 }).collect();

    // Output geometry, grouped per texture index
    struct Builder {
        pos: Vec<f32>,
        uv: Vec<f32>,
        shade: Vec<f32>,
        light: Vec<f32>, // 3 floats per vertex (rgb)
        idx: Vec<Vec<u32>>, // per-texture triangle indices
        first: Vec<usize>,
        count: Vec<usize>,
    }
    let mut b = Builder {
        pos: Vec::new(),
        uv: Vec::new(),
        shade: Vec::new(),
        light: Vec::new(),
        idx: mips.iter().map(|_| Vec::<u32>::new()).collect(),
        first: mips.iter().map(|_| 0usize).collect(),
        count: mips.iter().map(|_| 0usize).collect(),
    };
    // QLIT v1 files carry an 8-byte header ("QLIT" + version int); raw .lit
    // files are just 3 bytes per lightmap byte.
    let lit_data: Option<&[u8]> = match lit {
        Some(l) if l.len() >= 8 && &l[0..4] == b"QLIT" => Some(&l[8..]),
        Some(l) => Some(l),
        None => None,
    };
    let has_lit = lit_data.is_some();

    let vertex = |vi: usize| -> [f32; 3] {
        [
            rd_f32(d, verts_ofs + vi * 12, be),
            rd_f32(d, verts_ofs + vi * 12 + 4, be),
            rd_f32(d, verts_ofs + vi * 12 + 8, be),
        ]
    };
    let edge_v = |ei: usize| -> (usize, usize) {
        if edge_size == 4 {
            (rd_u16(d, edges_ofs + ei * 4, be), rd_u16(d, edges_ofs + ei * 4 + 2, be))
        } else {
            (
                rd_i32(d, edges_ofs + ei * 8, be) as u32 as usize,
                rd_i32(d, edges_ofs + ei * 8 + 4, be) as u32 as usize,
            )
        }
    };

    let mut minb = [f32::MAX, f32::MAX, f32::MAX];
    let mut maxb = [f32::MIN, f32::MIN, f32::MIN];
    let mut total_area = 0f64;

    for fi in 0..nfaces {
        let f = &d[faces_ofs + fi * fl.size..];
        let (planenum, firstedge, numedges, texinfo, _lightofs) = read_face(f, &fl);
        if texinfo < 0 || texinfo as usize >= tinfos.len() {
            continue;
        }
        let ti = &tinfos[texinfo as usize];
        let mt = ti.miptex;
        if mt < 0 || mt as usize >= mips.len() || mips[mt as usize].is_none() {
            continue;
        }
        let m = mips[mt as usize].as_ref().unwrap();
        let firstedge = firstedge as usize;
        let numedges = numedges as usize;
        if firstedge + numedges > nsurfedges || numedges < 3 {
            continue;
        }
        let normal = if planenum >= 0 && (planenum as usize) < nplanes {
            [
                rd_f32(d, 4 + 20 * planenum as usize, be),
                rd_f32(d, 4 + 20 * planenum as usize + 4, be),
                rd_f32(d, 4 + 20 * planenum as usize + 8, be),
            ]
        } else {
            [0.0, 0.0, 1.0]
        };
        // gather face vertices
        let mut vs: Vec<[f32; 3]> = Vec::with_capacity(numedges);
        for e in 0..numedges {
            let se = rd_i32(d, surfedges_ofs + (firstedge + e) * 4, be);
            let ei = se.unsigned_abs() as usize;
            if ei >= nedges {
                vs.clear();
                break;
            }
            let (a, b2) = edge_v(ei);
            let vi = if se >= 0 { a } else { b2 };
            if vi >= nverts {
                vs.clear();
                break;
            }
            vs.push(vertex(vi));
        }
        if vs.len() < 3 {
            continue;
        }
        // Newell area + winding normal
        let mut nx = 0f64;
        let mut ny = 0f64;
        let mut nz = 0f64;
        for i in 0..vs.len() {
            let a = vs[i];
            let bv = vs[(i + 1) % vs.len()];
            nx += (a[1] as f64) * (bv[2] as f64) - (a[2] as f64) * (bv[1] as f64);
            ny += (a[2] as f64) * (bv[0] as f64) - (a[0] as f64) * (bv[2] as f64);
            nz += (a[0] as f64) * (bv[1] as f64) - (a[1] as f64) * (bv[0] as f64);
        }
        let area = 0.5 * (nx * nx + ny * ny + nz * nz).sqrt();
        // flip normal if face is on back side
        let flip = read_side(f, &fl) != 0;
        let mut shn = normal;
        if flip {
            shn = [-normal[0], -normal[1], -normal[2]];
        }
        let shade = {
            let l = 0.35 + 0.65 * (shn[0] * shn[0] + shn[1] * shn[1] + shn[2] * shn[2]).sqrt().abs();
            let dot = shn[0] * 0.4 + shn[1] * 0.7 + shn[2] * -0.6;
            (l * 0.5 + (dot.max(0.0) * 0.9)).clamp(0.25, 1.4)
        };
        // face lightmap extents (16-unit grid) for corner light sampling
        let mut lm_mins = [0f32; 2];
        let mut lm_size = [1usize; 2];
        {
            let mut first = true;
            let mut mins = [0f32; 2];
            let mut maxs = [0f32; 2];
            for v in vs.iter() {
                let su = v[0] * ti.vecs[0][0] + v[1] * ti.vecs[0][1] + v[2] * ti.vecs[0][2] + ti.vecs[0][3];
                let sv = v[0] * ti.vecs[1][0] + v[1] * ti.vecs[1][1] + v[2] * ti.vecs[1][2] + ti.vecs[1][3];
                if first {
                    mins = [su, sv];
                    maxs = [su, sv];
                    first = false;
                } else {
                    mins[0] = mins[0].min(su);
                    mins[1] = mins[1].min(sv);
                    maxs[0] = maxs[0].max(su);
                    maxs[1] = maxs[1].max(sv);
                }
            }
            for a in 0..2 {
                lm_mins[a] = (mins[a] / 16.0).floor() * 16.0;
                lm_size[a] = (((maxs[a] - lm_mins[a]) / 16.0).ceil() as usize).max(1) + 1;
            }
        }
        let styles = &d[faces_ofs + fi * fl.size + fl.styles..faces_ofs + fi * fl.size + fl.styles + 4];
        let nstyles = styles.iter().filter(|&&x| x != 255).count().min(4);
        let lightofs = read_face(f, &fl).4;

        let mti = mt as usize;
        acc[mti].area += area;
        acc[mti].faces += 1;
        total_area += area;
        // emit triangles (fan)
        let base = (b.pos.len() / 3) as u32;
        for v in vs.iter() {
            for c in 0..3 {
                b.pos.push(v[c]);
                if v[c] < minb[c] {
                    minb[c] = v[c];
                }
                if v[c] > maxb[c] {
                    maxb[c] = v[c];
                }
            }
            let su = v[0] * ti.vecs[0][0] + v[1] * ti.vecs[0][1] + v[2] * ti.vecs[0][2] + ti.vecs[0][3];
            let sv = v[0] * ti.vecs[1][0] + v[1] * ti.vecs[1][1] + v[2] * ti.vecs[1][2] + ti.vecs[1][3];
            b.uv.push(su / (m.w as f32).max(1.0));
            b.uv.push(sv / (m.h as f32).max(1.0));
            b.shade.push(shade as f32);
            // per-vertex light color, sampled from the face lightmap (lit RGB if available)
            let mut lc = [shade as f32, shade as f32, shade as f32];
            if lightofs >= 0 && nstyles > 0 && light_len > 0 {
                let lu = (((su - lm_mins[0]) / 16.0).floor() as isize).clamp(0, lm_size[0] as isize - 1) as usize;
                let lv = (((sv - lm_mins[1]) / 16.0).floor() as isize).clamp(0, lm_size[1] as isize - 1) as usize;
                let lidx = lightofs as usize + lv * lm_size[0] + lu;
                if lidx < light_len {
                    if let Some(litb) = lit_data {
                        let l3 = lidx * 3;
                        if l3 + 3 <= litb.len() {
                            lc = [
                                (litb[l3] as f32 / 160.0).max(0.06),
                                (litb[l3 + 1] as f32 / 160.0).max(0.06),
                                (litb[l3 + 2] as f32 / 160.0).max(0.06),
                            ];
                        }
                    } else {
                        let l = d[light_ofs + lidx] as f32 / 160.0;
                        lc = [l.max(0.06), l.max(0.06), l.max(0.06)];
                    }
                    let g = 0.55 + 0.45 * shade as f32;
                    lc[0] *= g;
                    lc[1] *= g;
                    lc[2] *= g;
                }
            }
            b.light.extend_from_slice(&lc);
        }
        let dst = &mut b.idx[mti];
        for t in 0..vs.len() - 2 {
            dst.push(base);
            dst.push(base + t as u32 + 1);
            dst.push(base + t as u32 + 2);
        }
    }
    // concatenate per-texture index lists into one buffer,
    // recording each texture's contiguous range
    let mut idx_all: Vec<u32> = Vec::new();
    let mut run = 0usize;
    for i in 0..b.idx.len() {
        b.first[i] = run;
        b.count[i] = b.idx[i].len();
        run += b.count[i];
        idx_all.append(&mut b.idx[i]);
    }

    // ---- binary blob: [pixels][pos][uv][shade][idx] ----
    let mut bin: Vec<u8> = Vec::new();
    let mut px_off: Vec<usize> = mips.iter().map(|_| 0usize).collect();
    for (i, m) in mips.iter().enumerate() {
        if let Some(m) = m {
            px_off[i] = bin.len();
            let n = m.w * m.h;
            bin.extend_from_slice(&d[m.px_ofs..m.px_ofs + n]);
        }
    }
    let pos_off = bin.len();
    for v in &b.pos {
        bin.extend_from_slice(&v.to_le_bytes());
    }
    let uv_off = bin.len();
    for v in &b.uv {
        bin.extend_from_slice(&v.to_le_bytes());
    }
    let shade_off = bin.len();
    for v in &b.shade {
        bin.extend_from_slice(&v.to_le_bytes());
    }
    let light_off = bin.len();
    for v in &b.light {
        bin.extend_from_slice(&v.to_le_bytes());
    }
    let idx_off = bin.len();
    for v in &idx_all {
        bin.extend_from_slice(&v.to_le_bytes());
    }

    // ---- JSON header ----
    let mut j = String::from("{\"type\":\"bsp\",\"format\":\"");
    j.push_str(format);
    j.push_str("\",\"version\":");
    let _ = write!(j, "{},\"numFaces\":{},\"numTextures\":{},\"totalArea\":{:.2},", version_field(format), nfaces, mips.len(), total_area);
    let _ = write!(
        j,
        "\"bounds\":{{\"min\":[{:.2},{:.2},{:.2}],\"max\":[{:.2},{:.2},{:.2}]}},",
        minb[0], minb[1], minb[2], maxb[0], maxb[1], maxb[2]
    );
    let _ = write!(
        j,
        "\"geo\":{{\"posOffset\":{},\"posCount\":{},\"uvOffset\":{},\"shadeOffset\":{},\"lightOffset\":{},\"hasLit\":{},\"idxOffset\":{},\"idxCount\":{}}},",
        pos_off,
        b.pos.len() / 3,
        uv_off,
        shade_off,
        light_off,
        has_lit,
        idx_off,
        idx_all.len()
    );
    j.push_str("\"textures\":[");
    for (i, m) in mips.iter().enumerate() {
        if i > 0 {
            j.push(',');
        }
        match m {
            None => j.push_str("{\"valid\":false}"),
            Some(m) => {
                let pct = if total_area > 0.0 { acc[i].area / total_area * 100.0 } else { 0.0 };
                let _ = write!(
                    j,
                    "{{\"valid\":true,\"name\":\"{}\",\"width\":{},\"height\":{},\"pixelOffset\":{},\"faces\":{},\"area\":{:.1},\"pct\":{:.4},\"firstIndex\":{},\"indexCount\":{}}}",
                    json_escape(&m.name),
                    m.w,
                    m.h,
                    px_off[i],
                    acc[i].faces,
                    acc[i].area,
                    pct,
                    b.first[i],
                    b.count[i]
                );
            }
        }
    }
    j.push_str("]}");
    let _ = (light_ofs, leafs_len_unused(format));
    Ok((j, bin))
}

fn version_field(format: &str) -> u32 {
    match format {
        "bsp29" => 29,
        "bsp2" => 2,
        _ => 3, // BSP2-RMQ: report as 3 to distinguish in UI
    }
}

fn leafs_len_unused(_f: &str) -> usize {
    0
}

impl FaceLayout {
    fn clone_shadow(&self) -> FaceLayout {
        FaceLayout {
            size: self.size,
            planenum: self.planenum,
            side: self.side,
            firstedge: self.firstedge,
            numedges: self.numedges,
            texinfo: self.texinfo,
            lightofs: self.lightofs,
            styles: self.styles,
            wide: self.wide,
        }
    }
}

// ---------- MDL (Quake alias model) ----------
#[no_mangle]
pub extern "C" fn qview_parse_mdl(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let res = parse_mdl(d);
    let json = match res {
        Ok((j, bin)) => {
            store_bin(bin);
            j
        }
        Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
    };
    store_json(json)
}

fn parse_mdl(d: &[u8]) -> Result<(String, Vec<u8>), String> {
    if d.len() < 84 {
        return Err("file too small for MDL header".into());
    }
    if &d[0..4] != b"IDPO" {
        return Err("not a Quake MDL file".into());
    }
    let version = i32_at(d, 4);
    if version != 6 {
        return Err(format!("unsupported MDL version {} (expected 6)", version));
    }
    let scale = [f32_at(d, 8), f32_at(d, 12), f32_at(d, 16)];
    let origin = [f32_at(d, 20), f32_at(d, 24), f32_at(d, 28)];
    let radius = f32_at(d, 32);
    let offsets = [f32_at(d, 36), f32_at(d, 40), f32_at(d, 44)];
    let numskins = i32_at(d, 48) as usize;
    let skinwidth = i32_at(d, 52) as usize;
    let skinheight = i32_at(d, 56) as usize;
    let numverts = i32_at(d, 60) as usize;
    let numtris = i32_at(d, 64) as usize;
    let numframes = i32_at(d, 68) as usize;
    let synctype = i32_at(d, 72);
    let flags = i32_at(d, 76);
    let size = f32_at(d, 80);

    if numverts == 0 || numverts > 65536 || numtris > 65536 || skinwidth == 0 || skinheight == 0 {
        return Err("implausible MDL header".into());
    }
    let skin_px = skinwidth * skinheight;
    if numskins > 2048 {
        return Err("implausible skin count".into());
    }

    let mut p = 84usize;
    let mut bin: Vec<u8> = Vec::new();
    let mut skins: Vec<(usize, usize)> = Vec::new(); // (pixelOffset in bin, group size)
    for _ in 0..numskins {
        if p + 4 > d.len() {
            return Err("truncated skins".into());
        }
        let group = i32_at(d, p) as usize;
        p += 4;
        if group == 0 {
            if p + skin_px > d.len() {
                return Err("truncated skin data".into());
            }
            skins.push((bin.len(), 1));
            bin.extend_from_slice(&d[p..p + skin_px]);
            p += skin_px;
        } else {
            if p + 4 > d.len() {
                return Err("truncated skin group".into());
            }
            let nb = i32_at(d, p) as usize;
            p += 4;
            if nb == 0 || nb > 2048 {
                return Err("bad skin group".into());
            }
            // daliasskininterval_t intervals[nb], then nb skin blocks
            if p + nb * 4 > d.len() {
                return Err("truncated skin group intervals".into());
            }
            p += nb * 4;
            for _ in 0..nb {
                if p + skin_px > d.len() {
                    return Err("truncated skin group data".into());
                }
                skins.push((bin.len(), nb));
                bin.extend_from_slice(&d[p..p + skin_px]);
                p += skin_px;
            }
        }
    }

    // stverts: { int onseam; int s; int t; } — 12 bytes
    let mut stverts: Vec<(u32, i32, i32)> = Vec::with_capacity(numverts);
    for _ in 0..numverts {
        if p + 12 > d.len() {
            return Err("truncated stverts".into());
        }
        stverts.push((i32_at(d, p) as u32, i32_at(d, p + 4), i32_at(d, p + 8)));
        p += 12;
    }
    // triangles: { int facesfront; int vertindex[3]; } — 16 bytes
    if p + numtris * 16 > d.len() {
        return Err("truncated triangles".into());
    }
    let tri_off = bin.len();
    for _ in 0..numtris {
        bin.extend_from_slice(&d[p..p + 16]);
        p += 16;
    }
    // frames
    struct Frame {
        name: String,
        vert_off: usize, // offset in bin of numverts*(3+1) bytes
        time: f32,
    }
    let mut frames: Vec<Frame> = Vec::new();
    let mut fi = 0;
    let framebytes = numverts * 4;
    while fi < numframes {
        if p + 4 > d.len() {
            return Err("truncated frames".into());
        }
        let ftype = i32_at(d, p) as usize;
        p += 4;
        // daliasframe_t: trivertx_t bboxmin (4), trivertx_t bboxmax (4), char name[16] = 24 bytes,
        // followed by numverts trivertx_t (4 bytes each)
        let mut single = |p: &mut usize, time: f32| -> Result<(), String> {
            if *p + 24 + framebytes > d.len() {
                return Err("truncated frame data".into());
            }
            let mut nameend = 16;
            for j in 0..16 {
                if d[*p + 8 + j] == 0 {
                    nameend = j;
                    break;
                }
            }
            let name = String::from_utf8_lossy(&d[*p + 8..*p + 8 + nameend]).into_owned();
            let off = bin.len();
            bin.extend_from_slice(&d[*p + 24..*p + 24 + framebytes]); // vertex bytes only
            *p += 24 + framebytes;
            frames.push(Frame {
                name,
                vert_off: off,
                time,
            });
            Ok(())
        };
        if ftype == 0 {
            single(&mut p, 0.0)?;
        } else {
            if p + 4 > d.len() {
                return Err("truncated frame group".into());
            }
            let nb = i32_at(d, p) as usize;
            p += 4;
            if nb == 0 || nb > 2048 {
                return Err("bad frame group".into());
            }
            // Two group-header variants exist in the wild:
            //  A: type, numframes, intervals[nb], blocks
            //  B: type, numframes, bboxmin, bboxmax, intervals[nb], blocks  (daliasgroup_t with bbox)
            // Detect per group by validating frame-name printability.
            let printable_names = |blocks_at: usize| -> usize {
                let mut ok = 0;
                for i in 0..nb {
                    let b = blocks_at + i * (24 + framebytes);
                    if b + 24 > d.len() {
                        return 0;
                    }
                    let name = &d[b + 8..b + 24];
                    let mut end = name.len();
                    for (j, &c) in name.iter().enumerate() {
                        if c == 0 { end = j; break; }
                    }
                    let nm = &name[..end];
                    if !nm.is_empty() && nm.iter().all(|&c| (0x20..=0x7e).contains(&c)) {
                        ok += 1;
                    }
                }
                ok
            };
            let blocks_a = p + nb * 4;
            let blocks_b = p + 8 + nb * 4;
            let score_a = if blocks_a + nb * (24 + framebytes) <= d.len() { printable_names(blocks_a) } else { 0 };
            let score_b = if blocks_b + nb * (24 + framebytes) <= d.len() { printable_names(blocks_b) } else { 0 };
            let iv_at = if score_b > score_a { p + 8 } else { p };
            let times: Vec<f32> = (0..nb).map(|i| f32_at(d, iv_at + i * 4)).collect();
            p = if score_b > score_a { blocks_b } else { blocks_a };
            for i in 0..nb {
                single(&mut p, times[i])?;
            }
        }
        fi += 1;
    }

    let mut j = String::from("{\"type\":\"mdl\",\"version\":6,");
    let _ = write!(
        j,
        "\"scale\":[{},{},{}],\"origin\":[{},{},{}],\"radius\":{:.2},\"offsets\":[{},{},{}],",
        scale[0], scale[1], scale[2], origin[0], origin[1], origin[2], radius, offsets[0], offsets[1], offsets[2]
    );
    let _ = write!(
        j,
        "\"skinwidth\":{},\"skinheight\":{},\"numverts\":{},\"numtris\":{},\"numframes\":{},\"synctype\":{},\"flags\":{},\"size\":{:.2},",
        skinwidth, skinheight, numverts, numtris, numframes, synctype, flags, size
    );
    let _ = write!(j, "\"triOffset\":{},\"frames\":[", tri_off);
    for (i, f) in frames.iter().enumerate() {
        if i > 0 {
            j.push(',');
        }
        let _ = write!(
            j,
            "{{\"name\":\"{}\",\"vertOffset\":{},\"time\":{}}}",
            json_escape(&f.name),
            f.vert_off,
            f.time
        );
    }
    j.push_str("],\"skins\":[");
    for (i, s) in skins.iter().enumerate() {
        if i > 0 {
            j.push(',');
        }
        let _ = write!(j, "{{\"pixelOffset\":{},\"group\":{}}}", s.0, s.1);
    }
    j.push_str("],\"stverts\":[");
    for (i, s) in stverts.iter().enumerate() {
        if i > 0 {
            j.push(',');
        }
        let _ = write!(j, "[{},{},{}]", s.0, s.1, s.2);
    }
    j.push_str("]}");
    Ok((j, bin))
}

// ---------- WAD2 (Quake texture wads, optional) ----------
#[no_mangle]
pub extern "C" fn qview_parse_wad(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let json = parse_wad(d).unwrap_or_else(|e| format!("{{\"error\":\"{}\"}}", json_escape(&e)));
    store_json(json)
}

fn parse_wad(d: &[u8]) -> Result<String, String> {
    if d.len() < 12 || (&d[0..4] != b"WAD2" && &d[0..4] != b"WAD3") {
        return Err("not a WAD2/WAD3 file".into());
    }
    let num = i32_at(d, 4) as usize;
    let dirofs = i32_at(d, 8) as usize;
    if dirofs + num * 32 > d.len() {
        return Err("bad WAD directory".into());
    }
    let mut out = String::from("{\"type\":\"wad\",\"count\":");
    let _ = write!(out, "{},\"entries\":[", num);
    for i in 0..num {
        let e = &d[dirofs + i * 32..];
        let ofs = i32_at(e, 0) as usize;
        let dsize = i32_at(e, 4) as usize;
        let mut nameend = 16;
        for k in 0..16 {
            if e[16 + k] == 0 {
                nameend = k;
                break;
            }
        }
        let name = String::from_utf8_lossy(&e[16..16 + nameend]).into_owned();
        let typ = e[15];
        if i > 0 {
            out.push(',');
        }
        let _ = write!(
            out,
            "{{\"name\":\"{}\",\"offset\":{},\"size\":{},\"type\":{}}}",
            json_escape(&name),
            ofs,
            dsize,
            typ
        );
    }
    out.push_str("]}");
    Ok(out)
}

// ---------- SPR (Quake sprite, version 1) ----------
#[no_mangle]
pub extern "C" fn qview_parse_spr(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let res = parse_spr(d);
    let json = match res {
        Ok((j, bin)) => {
            store_bin(bin);
            j
        }
        Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
    };
    store_json(json)
}

fn parse_spr(d: &[u8]) -> Result<(String, Vec<u8>), String> {
    if d.len() < 36 {
        return Err("file too small for SPR header".into());
    }
    if &d[0..4] != b"IDSP" {
        return Err("not a Quake SPR file".into());
    }
    let version = i32_at(d, 4);
    if version != 1 {
        return Err(format!("unsupported SPR version {} (expected 1)", version));
    }
    let spr_type = i32_at(d, 8);
    let radius = f32_at(d, 12);
    let width = i32_at(d, 16);
    let height = i32_at(d, 20);
    let numframes = i32_at(d, 24) as usize;
    let beamlength = f32_at(d, 28);
    let synctype = i32_at(d, 32);
    if numframes == 0 || numframes > 4096 {
        return Err("implausible SPR frame count".into());
    }
    let mut bin: Vec<u8> = Vec::new();
    let mut frames: Vec<(usize, usize, [i32; 2], usize, usize, f32)> = Vec::new(); // (w,h,origin,pixelOffset,group,interval)
    let mut p = 36usize;
    let mut i = 0usize;
    while i < numframes {
        if p + 4 > d.len() {
            return Err("truncated SPR frames".into());
        }
        let ftype = i32_at(d, p);
        p += 4;
        let mut add_frame = |p: &mut usize, group: usize, interval: f32| -> Result<(), String> {
            if *p + 20 > d.len() {
                return Err("truncated SPR frame".into());
            }
            let origin = [i32_at(d, *p), i32_at(d, *p + 4)];
            let w = i32_at(d, *p + 8);
            let h = i32_at(d, *p + 12);
            *p += 16;
            if w <= 0 || h <= 0 || w > 4096 || h > 4096 {
                return Err("implausible SPR frame size".into());
            }
            let n = w as usize * h as usize;
            if *p + n > d.len() {
                return Err("truncated SPR pixels".into());
            }
            frames.push((w as usize, h as usize, origin, bin.len(), group, interval));
            bin.extend_from_slice(&d[*p..*p + n]);
            *p += n;
            let _ = 0;
            Ok(())
        };
        if ftype == 0 {
            add_frame(&mut p, 1, 0.0)?;
        } else if ftype == 1 {
            if p + 4 > d.len() {
                return Err("truncated SPR group".into());
            }
            let nb = i32_at(d, p) as usize;
            p += 4;
            if nb == 0 || nb > 4096 {
                return Err("bad SPR group".into());
            }
            if p + nb * 4 > d.len() {
                return Err("truncated SPR intervals".into());
            }
            let times: Vec<f32> = (0..nb).map(|k| f32_at(d, p + k * 4)).collect();
            p += nb * 4;
            for k in 0..nb {
                add_frame(&mut p, nb, times[k])?;
            }
        } else {
            return Err(format!("bad SPR frame type {}", ftype));
        }
        i += 1;
    }
    let mut j = String::from("{\"type\":\"spr\",\"version\":1,");
    let _ = write!(
        j,
        "\"sprType\":{},\"radius\":{:.2},\"width\":{},\"height\":{},\"numframes\":{},\"beamlength\":{:.2},\"synctype\":{},",
        spr_type, radius, width, height, numframes, beamlength, synctype
    );
    j.push_str("\"frames\":[");
    for (k, (w, h, origin, pxo, group, interval)) in frames.iter().enumerate() {
        if k > 0 {
            j.push(',');
        }
        let _ = write!(
            j,
            "{{\"width\":{},\"height\":{},\"origin\":[{},{}],\"pixelOffset\":{},\"group\":{},\"interval\":{}}}",
            w, h, origin[0], origin[1], pxo, group, interval
        );
    }
    j.push_str("]}");
    Ok((j, bin))
}

// ---------- DEM (NQ client demo) ----------
#[no_mangle]
pub extern "C" fn qview_parse_dem(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let res = parse_dem(d);
    let json = match res {
        Ok((j, bin)) => {
            store_bin(bin);
            j
        }
        Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
    };
    store_json(json)
}

struct DemReader<'a> {
    d: &'a [u8],
    p: usize,
    end: usize,
}
impl<'a> DemReader<'a> {
    fn u8(&mut self) -> Result<u8, ()> {
        if self.p >= self.end {
            return Err(());
        }
        let v = self.d[self.p];
        self.p += 1;
        Ok(v)
    }
    fn i8(&mut self) -> Result<i8, ()> {
        Ok(self.u8()? as i8)
    }
    fn u16(&mut self) -> Result<u16, ()> {
        if self.p + 2 > self.end {
            return Err(());
        }
        let v = u16_at(self.d, self.p) as u16;
        self.p += 2;
        Ok(v)
    }
    fn i16(&mut self) -> Result<i16, ()> {
        Ok(self.u16()? as i16)
    }
    fn i32(&mut self) -> Result<i32, ()> {
        if self.p + 4 > self.end {
            return Err(());
        }
        let v = i32_at(self.d, self.p);
        self.p += 4;
        Ok(v)
    }
    fn f32(&mut self) -> Result<f32, ()> {
        Ok(f32::from_bits(self.i32()? as u32))
    }
    fn coord(&mut self) -> Result<f32, ()> {
        Ok(self.i16()? as f32 / 8.0)
    }
    fn angle(&mut self) -> Result<f32, ()> {
        Ok(self.u8()? as f32 * 360.0 / 256.0)
    }
    fn string(&mut self) -> Result<String, ()> {
        let start = self.p;
        while self.p < self.end && self.d[self.p] != 0 {
            self.p += 1;
        }
        if self.p >= self.end {
            return Err(());
        }
        let s = String::from_utf8_lossy(&self.d[start..self.p]).into_owned();
        self.p += 1;
        Ok(s)
    }
}

const U_MOREBITS: u32 = 1 << 0;
const U_ORIGIN1: u32 = 1 << 1;
const U_ORIGIN2: u32 = 1 << 2;
const U_ORIGIN3: u32 = 1 << 3;
const U_ANGLE2: u32 = 1 << 4;
const U_FRAME: u32 = 1 << 6;
const U_ANGLE1: u32 = 1 << 8;
const U_ANGLE3: u32 = 1 << 9;
const U_MODEL: u32 = 1 << 10;
const U_COLORMAP: u32 = 1 << 11;
const U_SKIN: u32 = 1 << 12;
const U_EFFECTS: u32 = 1 << 13;
const U_LONGENTITY: u32 = 1 << 14;

const SU_VIEWHEIGHT: u32 = 1 << 0;
const SU_IDEALPITCH: u32 = 1 << 1;
const SU_PUNCH1: u32 = 1 << 2;
const SU_VELOCITY1: u32 = 1 << 5;
const SU_ITEMS: u32 = 1 << 9;
const SU_WEAPONFRAME: u32 = 1 << 12;
const SU_ARMOR: u32 = 1 << 13;
const SU_WEAPON: u32 = 1 << 14;

const MAX_ENTS: usize = 2048;

struct EntState {
    origin: [f32; 3],
    angles: [f32; 3],
    valid: bool,
}

fn parse_dem(d: &[u8]) -> Result<(String, Vec<u8>), String> {
    // header: "<track>\n" then binary blocks { int len; float angles[3]; u8 data[len] }
    let mut p = 0usize;
    while p < d.len() && d[p] != b'\n' {
        p += 1;
    }
    if p >= d.len() {
        return Err("not a Quake demo file (no header line)".into());
    }
    let track: i32 = String::from_utf8_lossy(&d[..p]).trim().parse().unwrap_or(0);
    p += 1;

    let mut ents: Vec<EntState> = (0..MAX_ENTS)
        .map(|_| EntState { origin: [0.0; 3], angles: [0.0; 3], valid: false })
        .collect();
    let mut viewentity: usize = 1;
    let mut viewheight: f32 = 22.0;
    let mut map_path = String::new();
    let mut levelname = String::new();
    let mut serverinfo_seen = false;

    // samples: time, origin[3], angles[3] (7 f32 each)
    let mut samples: Vec<f32> = Vec::new();
    let mut cur_time = 0f32;
    let mut num_blocks = 0usize;

    while p + 16 <= d.len() {
        let len = i32_at(d, p) as usize;
        if len == 0 || len > 1_048_576 || p + 4 + 12 + len > d.len() {
            break; // trailing garbage / end
        }
        let mut angles = [
            f32_at(d, p + 4),
            f32_at(d, p + 8),
            f32_at(d, p + 12),
        ];
        let data = &d[p + 16..p + 16 + len];
        p += 16 + len;
        num_blocks += 1;

        let mut r = DemReader { d: data, p: 0, end: len };
        let mut saw_update = false;
        let mut block_time = None;
        let mut set_angle = None;
        loop {
            let cmd = match r.u8() {
                Ok(c) => c,
                Err(_) => break,
            };
            if cmd & 128 != 0 {
                // entity fast update
                let mut bits = (cmd & 127) as u32;
                if bits & U_MOREBITS != 0 {
                    match r.u8() {
                        Ok(b) => bits |= (b as u32) << 8,
                        Err(_) => break,
                    }
                }
                let num = if bits & U_LONGENTITY != 0 {
                    match r.u16() { Ok(v) => v as usize, Err(_) => break }
                } else {
                    match r.u8() { Ok(v) => v as usize, Err(_) => break }
                };
                if num == 0 || num >= MAX_ENTS {
                    break;
                }
                let mut e = &mut ents[num];
                if bits & U_MODEL != 0 && r.u8().is_err() { break; }
                if bits & U_FRAME != 0 && r.u8().is_err() { break; }
                if bits & U_COLORMAP != 0 && r.u8().is_err() { break; }
                if bits & U_SKIN != 0 && r.u8().is_err() { break; }
                if bits & U_EFFECTS != 0 && r.u8().is_err() { break; }
                if bits & U_ORIGIN1 != 0 {
                    match r.coord() { Ok(v) => e.origin[0] = v, Err(_) => break }
                }
                if bits & U_ANGLE1 != 0 {
                    match r.angle() { Ok(v) => e.angles[0] = v, Err(_) => break }
                }
                if bits & U_ORIGIN2 != 0 {
                    match r.coord() { Ok(v) => e.origin[1] = v, Err(_) => break }
                }
                if bits & U_ANGLE2 != 0 {
                    match r.angle() { Ok(v) => e.angles[1] = v, Err(_) => break }
                }
                if bits & U_ORIGIN3 != 0 {
                    match r.coord() { Ok(v) => e.origin[2] = v, Err(_) => break }
                }
                if bits & U_ANGLE3 != 0 {
                    match r.angle() { Ok(v) => e.angles[2] = v, Err(_) => break }
                }
                e.valid = true;
                saw_update = true;
                continue;
            }
            match cmd {
                1 => {}                                     // nop
                2 | 26 => { let _ = r.string(); }           // disconnect / centerprint
                3 => { let _ = r.u8(); let _ = r.i32(); }   // updatestat
                4 => { let _ = r.i32(); }                   // version
                5 => {                                       // setview
                    if let Ok(v) = r.u16() {
                        viewentity = (v as usize).max(1);
                    } else { break; }
                }
                6 => {                                       // sound
                    let flags = match r.u8() { Ok(f) => f, Err(_) => break };
                    if flags & 1 != 0 && r.u8().is_err() { break; }
                    if flags & 2 != 0 && r.u8().is_err() { break; }
                    if flags & 4 != 0 && r.i32().is_err() { break; }
                    if r.u16().is_err() { break; }
                    if r.u8().is_err() { break; }
                    if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                }
                7 => {                                       // time
                    match r.f32() { Ok(t) => block_time = Some(t), Err(_) => break }
                }
                8 | 9 | 30 | 31 => {                          // print/stufftext/intermission/finale strings
                    if r.string().is_err() { break; }
                    if cmd == 31 && r.string().is_err() { break; }
                }
                10 => {                                       // setangle
                    let mut a = [0f32; 3];
                    let mut ok = true;
                    for ax in 0..3 {
                        match r.angle() { Ok(v) => a[ax] = v, Err(_) => { ok = false; break } }
                    }
                    if ok { set_angle = Some(a); } else { break; }
                }
                11 => {                                       // serverinfo
                    if r.i32().is_err() { break; }            // protocol
                    if r.u8().is_err() { break; }            // maxclients
                    if r.u8().is_err() { break; }            // gametype
                    if let Ok(s) = r.string() { levelname = s; } else { break; }
                    let mut first_model = true;
                    loop {
                        let s = match r.string() { Ok(s) => s, Err(_) => { break; } };
                        if s.is_empty() { break; }
                        if first_model {
                            map_path = s.clone();
                            first_model = false;
                        }
                    }
                    loop {
                        if r.string().map(|s| s.is_empty()).unwrap_or(true) { break; }
                    }
                    serverinfo_seen = true;
                }
                12 => { if r.u8().is_err() { break; } if r.string().is_err() { break; } }  // lightstyle
                13 => { if r.u8().is_err() { break; } if r.string().is_err() { break; } }  // updatename
                14 => { if r.u8().is_err() { break; } if r.i16().is_err() { break; } }     // updatefrags
                15 => {                                       // clientdata
                    let bits = match r.u16() { Ok(v) => v as u32, Err(_) => break };
                    if bits & SU_VIEWHEIGHT != 0 {
                        match r.i8() { Ok(v) => viewheight = v as f32, Err(_) => break }
                    }
                    if bits & SU_IDEALPITCH != 0 && r.i8().is_err() { break; }
                    for i in 0..3 {
                        if bits & (SU_PUNCH1 << i) != 0 && r.i8().is_err() { break; }
                    }
                    for i in 0..3 {
                        if bits & (SU_VELOCITY1 << i) != 0 && r.i8().is_err() { break; }
                    }
                    if bits & SU_ITEMS != 0 && r.i32().is_err() { break; }
                    if bits & SU_WEAPONFRAME != 0 && r.u8().is_err() { break; }
                    if bits & SU_ARMOR != 0 && r.u8().is_err() { break; }
                    if bits & SU_WEAPON != 0 && r.u8().is_err() { break; }
                    // fixed trailer (always sent): health short, ammo byte,
                    // 4 ammo counts, active weapon byte
                    if r.i16().is_err() { break; }
                    if r.u8().is_err() { break; }
                    for _ in 0..4 {
                        if r.u8().is_err() { break; }
                    }
                    if r.u8().is_err() { break; }
                    saw_update = true;
                }
                16 => { if r.i16().is_err() { break; } }     // stopsound
                17 => { if r.u8().is_err() || r.u8().is_err() { break; } } // updatecolors
                18 => {                                       // particle
                    if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                    let count = match r.u8() { Ok(c) => c as usize, Err(_) => break };
                    if count > 255 || r.p + count * 6 > r.end { break; }
                    r.p += count * 6;
                }
                19 => {                                       // damage
                    if r.u8().is_err() || r.u8().is_err() { break; }
                    if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                }
                20 => {                                       // spawnstatic
                    if r.u8().is_err() || r.u8().is_err() || r.u8().is_err() || r.u8().is_err() { break; }
                    if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                    if r.angle().is_err() || r.angle().is_err() || r.angle().is_err() { break; }
                }
                22 => {                                       // spawnbaseline
                    let num = match r.u16() { Ok(v) => v as usize, Err(_) => break };
                    if num >= MAX_ENTS { break; }
                    if r.u8().is_err() || r.u8().is_err() || r.u8().is_err() || r.u8().is_err() { break; }
                    let mut o = [0f32; 3];
                    let mut a = [0f32; 3];
                    let mut ok = true;
                    for k in 0..3 { match r.coord() { Ok(v) => o[k] = v, Err(_) => { ok = false; break } } }
                    for k in 0..3 { match r.angle() { Ok(v) => a[k] = v, Err(_) => { ok = false; break } } }
                    if !ok { break; }
                    let e = &mut ents[num];
                    e.origin = o;
                    e.angles = a;
                    e.valid = true;
                }
                23 => {                                       // temp_entity
                    let t = match r.u8() { Ok(t) => t, Err(_) => break };
                    match t {
                        0..=4 | 7 | 8 | 10 | 11 => {
                            if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                        }
                        5 | 6 | 9 | 13 => {
                            if r.u16().is_err() { break; }
                            if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                            if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                        }
                        12 => {
                            if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                            if r.u8().is_err() || r.u8().is_err() { break; }
                        }
                        _ => {}
                    }
                }
                24 => { if r.u8().is_err() { break; } }      // setpause
                25 => { if r.u8().is_err() { break; } }      // signonnum
                27 | 28 => {}                                 // killed/found secret
                29 => {                                       // spawnstaticsound
                    if r.coord().is_err() || r.coord().is_err() || r.coord().is_err() { break; }
                    if r.u8().is_err() || r.u8().is_err() || r.u8().is_err() { break; }
                }
                32 => { if r.u8().is_err() || r.u8().is_err() { break; } } // cdtrack
                33 | 34 => {}                                  // sellscreen / cutscene
                _ => { break; }                               // unknown: stop block
            }
        }
        if let Some(t) = block_time {
            cur_time = t;
        }
        if let Some(a) = set_angle {
            angles = a;
        }
        if saw_update {
            let e = &ents[viewentity.min(MAX_ENTS - 1)];
            if e.valid {
                samples.extend_from_slice(&[
                    cur_time,
                    e.origin[0], e.origin[1], e.origin[2] + viewheight,
                    angles[0], angles[1], angles[2],
                ]);
            }
        }
    }

    let n_samples = samples.len() / 7;
    let duration = if n_samples > 0 { samples[(n_samples - 1) * 7] } else { 0.0 };
    let mut j = String::from("{\"type\":\"dem\",\"track\":");
    let _ = write!(j, "{},\"numBlocks\":{},\"numSamples\":{},\"duration\":{:.3},", track, num_blocks, n_samples, duration);
    let _ = write!(j, "\"mapPath\":\"{}\",\"levelname\":\"{}\",\"serverinfo\":{},", json_escape(&map_path), json_escape(&levelname), serverinfo_seen);
    j.push_str("\"sampleOffset\":0}");
    let mut bin: Vec<u8> = Vec::with_capacity(samples.len() * 4);
    for v in &samples {
        bin.extend_from_slice(&v.to_le_bytes());
    }
    Ok((j, bin))
}

// ---------- PROGS.DAT (QuakeC bytecode) ----------
#[no_mangle]
pub extern "C" fn qview_parse_progs(data: *const u8, len: usize) -> *const u8 {
    let d = unsafe { std::slice::from_raw_parts(data, len) };
    let res = parse_progs(d);
    let json = match res {
        Ok((j, bin)) => {
            store_bin(bin);
            j
        }
        Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
    };
    store_json(json)
}

fn parse_progs(d: &[u8]) -> Result<(String, Vec<u8>), String> {
    if d.len() < 84 {
        return Err("file too small for progs header".into());
    }
    let version = i32_at(d, 0);
    if version != 6 {
        return Err(format!("unsupported progs version {} (expected 6)", version));
    }
    let crc = i32_at(d, 4);
    let ofs_statements = i32_at(d, 8) as usize;
    let num_statements = i32_at(d, 12) as usize;
    let ofs_globaldefs = i32_at(d, 16) as usize;
    let num_globaldefs = i32_at(d, 20) as usize;
    let ofs_fielddefs = i32_at(d, 24) as usize;
    let num_fielddefs = i32_at(d, 28) as usize;
    let ofs_functions = i32_at(d, 32) as usize;
    let num_functions = i32_at(d, 36) as usize;
    let ofs_strings = i32_at(d, 40) as usize;
    let num_strings = i32_at(d, 44) as usize;
    let ofs_globals = i32_at(d, 48) as usize;
    let num_globals = i32_at(d, 52) as usize;
    let entityfields = i32_at(d, 56);

    let bounds_ok = ofs_statements + num_statements * 8 <= d.len()
        && ofs_functions + num_functions * 36 <= d.len()
        && ofs_strings + num_strings <= d.len()
        && num_statements < 4_000_000
        && num_functions < 300_000;
    if !bounds_ok {
        return Err("progs header out of bounds".into());
    }
    let getstr = |sofs: i32| -> String {
        if sofs <= 0 || ofs_strings + sofs as usize >= d.len() {
            return String::new();
        }
        let start = ofs_strings + sofs as usize;
        let mut end = start;
        while end < d.len() && d[end] != 0 && end - start < 256 {
            end += 1;
        }
        String::from_utf8_lossy(&d[start..end]).into_owned()
    };

    let mut j = String::from("{\"type\":\"progs\",\"version\":6,");
    let _ = write!(
        j,
        "\"crc\":{},\"numStatements\":{},\"numGlobalDefs\":{},\"numFieldDefs\":{},\"numFunctions\":{},\"numGlobals\":{},\"entityFields\":{},",
        crc, num_statements, num_globaldefs, num_fielddefs, num_functions, num_globals, entityfields
    );
    let _ = write!(
        j,
        "\"statementsOffset\":{},\"stringsOffset\":{},\"ofsStrings\":{},",
        ofs_statements, ofs_strings, ofs_strings
    );
    j.push_str("\"builtinFunctions\":[");
    let mut first = true;
    for i in 0..num_functions {
        let f = ofs_functions + i * 36;
        let first_statement = i32_at(d, f);
        if first_statement < 0 {
            if !first { j.push(','); }
            first = false;
            let name = getstr(i32_at(d, f + 16));
            let _ = write!(j, "{{\"index\":{},\"name\":\"{}\",\"builtin\":{}}}", i, json_escape(&name), -first_statement);
        }
    }
    j.push_str("],\"functions\":[");
    for i in 0..num_functions {
        let f = ofs_functions + i * 36;
        let first_statement = i32_at(d, f);
        let name = getstr(i32_at(d, f + 16));
        let file = getstr(i32_at(d, f + 20));
        if i > 0 { j.push(','); }
        let _ = write!(
            j,
            "{{\"index\":{},\"name\":\"{}\",\"file\":\"{}\",\"firstStatement\":{},\"locals\":{},\"numparms\":{},\"parmStart\":{}}}",
            i,
            json_escape(&name),
            json_escape(&file),
            first_statement,
            i32_at(d, f + 8),
            d[f + 24] as usize,
            i32_at(d, f + 4)
        );
    }
    j.push_str("]}");

    // binary: raw statements block (u16 op + 3 x i16 per statement)
    let bin: Vec<u8> = d[ofs_statements..ofs_statements + num_statements * 8].to_vec();
    Ok((j, bin))
}
