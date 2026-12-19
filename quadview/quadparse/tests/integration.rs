use quadparse::formats::{archive, bsp, mdl};
use std::io::Write;

fn asset(name: &str) -> Vec<u8> {
    std::fs::read(format!("../assets/{name}")).expect("test asset missing")
}

/// Optional asset: big third-party fixtures (real maps/models) are not
/// committed. Run scripts/fetch-test-assets.sh to download them; tests
/// that need them are skipped when absent.
fn try_asset(name: &str) -> Option<Vec<u8>> {
    std::fs::read(format!("../assets/{name}")).ok()
}

fn make_pak(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let dir_ofs: usize = 12;
    let dir_len = entries.len() * 64;
    let mut ofs = dir_ofs + dir_len;
    let mut out = Vec::new();
    out.extend_from_slice(b"PACK");
    out.extend_from_slice(&((dir_ofs + dir_len) as i32).to_le_bytes()); // placeholder, fixed below
    out.truncate(4);
    let mut data = Vec::new();
    let mut dir = Vec::new();
    for (name, bytes) in entries {
        {
            let mut n = vec![0u8; 56];
            let nb = name.as_bytes();
            n[..nb.len()].copy_from_slice(nb);
            dir.extend_from_slice(&n);
        }
        dir.extend_from_slice(&(ofs as i32).to_le_bytes());
        dir.extend_from_slice(&(bytes.len() as i32).to_le_bytes());
        data.extend_from_slice(bytes);
        ofs += bytes.len();
    }
    out.extend_from_slice(&(dir_ofs as u32).to_le_bytes());
    out.extend_from_slice(&(dir_len as u32).to_le_bytes());
    out.extend_from_slice(&dir);
    out.extend_from_slice(&data);
    out
}

fn make_mdl() -> Vec<u8> {
    let (sw, sh) = (8u32, 8u32);
    let nverts = 4u32;
    let ntris = 2u32;
    let mut o = Vec::new();
    o.extend_from_slice(&0x4F504449u32.to_le_bytes()); // IDPO
    o.extend_from_slice(&6i32.to_le_bytes());
    for _ in 0..3 { o.extend_from_slice(&1.0f32.to_le_bytes()); } // scale
    for _ in 0..3 { o.extend_from_slice(&0.0f32.to_le_bytes()); } // origin
    o.extend_from_slice(&10.0f32.to_le_bytes()); // radius
    for _ in 0..3 { o.extend_from_slice(&0.0f32.to_le_bytes()); } // eyeposition
    o.extend_from_slice(&1i32.to_le_bytes()); // numskins
    o.extend_from_slice(&(sw as i32).to_le_bytes());
    o.extend_from_slice(&(sh as i32).to_le_bytes());
    o.extend_from_slice(&(nverts as i32).to_le_bytes());
    o.extend_from_slice(&(ntris as i32).to_le_bytes());
    o.extend_from_slice(&1i32.to_le_bytes()); // numframes
    o.extend_from_slice(&0i32.to_le_bytes()); // synctype
    o.extend_from_slice(&0i32.to_le_bytes()); // flags
    o.extend_from_slice(&10.0f32.to_le_bytes()); // size
    // skin
    o.extend_from_slice(&0i32.to_le_bytes()); // single skin
    o.extend(std::iter::repeat(10u8).take((sw * sh) as usize));
    // stverts: onseam, s, t
    let sv = [[0i32, 0, 0], [0, 8, 0], [0, 0, 8], [1, 4, 4]];
    for v in sv {
        o.extend_from_slice(&v[0].to_le_bytes());
        o.extend_from_slice(&v[1].to_le_bytes());
        o.extend_from_slice(&v[2].to_le_bytes());
    }
    // triangles: facesfront, verts
    o.extend_from_slice(&0i32.to_le_bytes());
    for v in [0i32, 1, 2] { o.extend_from_slice(&v.to_le_bytes()); }
    o.extend_from_slice(&1i32.to_le_bytes()); // facesfront
    for v in [3i32, 0, 2] { o.extend_from_slice(&v.to_le_bytes()); }
    // frame (single)
    o.extend_from_slice(&0i32.to_le_bytes());
    o.extend_from_slice(&[0u8; 4]); // bboxmin (trivertx_t)
    o.extend_from_slice(&[8u8; 4]); // bboxmax (trivertx_t)
    o.extend_from_slice(b"test\0\0\0\0\0\0\0\0\0\0\0\0"); // name[16]
    for v in [[1u8, 1, 1], [2, 1, 1], [1, 2, 1], [2, 2, 1]] {
        o.extend_from_slice(&v);
        o.push(0); // lightnormindex
    }
    o
}

#[test]
fn parses_real_bsp() {
    let Some(data) = try_asset("1-none.bsp") else { eprintln!("skipped: assets/1-none.bsp missing (run scripts/fetch-test-assets.sh)"); return };
    let b = bsp::parse(&data).expect("parse bsp");
    assert!(b.num_triangles > 100, "expected triangles, got {}", b.num_triangles);
    assert!(!b.texture_stats.is_empty());
    assert!(!b.positions.is_empty());
    assert_eq!(b.positions.len() % 9, 0); // 3 verts * 3 floats per tri
    assert_eq!(b.uvs.len(), b.positions.len() / 3 * 2);
    let sum: f32 = b.texture_stats.iter().map(|t| t.coverage_pct).sum();
    assert!(
        (sum - 100.0).abs() < 0.01,
        "coverage should sum to 100%, got {sum}"
    );
    let total_area: f32 = b.texture_stats.iter().map(|t| t.area).sum();
    assert!(total_area > 0.0);
    assert!(b.entities.contains("classname"));
}

#[test]
fn bsp_groups_cover_all_triangles() {
    let Some(data) = try_asset("1-none.bsp") else { eprintln!("skipped"); return };
    let b = bsp::parse(&data).expect("parse bsp");
    let grouped: u32 = b.groups.chunks(3).map(|g| g[2]).sum();
    assert_eq!(grouped as usize, b.num_triangles);
    for c in b.groups.chunks(3) {
        assert!(c[2] > 0);
    }
}

#[test]
fn parses_pak_with_bsp() {
    let Some(bsp) = try_asset("1-none.bsp") else { eprintln!("skipped"); return };
    let pal = asset("palette.bin");
    let pak = make_pak(&[("maps/test.bsp", &bsp), ("gfx/palette.lmp", &pal)]);
    let listing = archive::list(&pak).expect("list");
    assert_eq!(listing.kind, "pak");
    assert_eq!(listing.entries.len(), 2);
    assert_eq!(listing.entries[0].name, "maps/test.bsp");
    assert_eq!(listing.entries[0].size, bsp.len() as u32);
    let extracted = archive::extract(&pak, 0).expect("extract");
    assert_eq!(extracted.len(), bsp.len());
    let parsed = bsp::parse(&extracted).expect("parse bsp from pak");
    assert!(parsed.num_triangles > 100);
}

#[test]
fn parses_real_zip() {
    let Some(data) = try_asset("1-none.zip") else { eprintln!("skipped"); return };
    let listing = archive::list(&data).expect("list zip");
    assert_eq!(listing.kind, "zip");
    assert!(listing.entries.iter().any(|e| e.name.ends_with(".bsp")));
    let idx = listing
        .entries
        .iter()
        .position(|e| e.name.ends_with(".bsp"))
        .unwrap();
    let extracted = archive::extract(&data, idx).expect("extract zip entry");
    let parsed = bsp::parse(&extracted).expect("parse bsp from zip");
    assert!(parsed.num_triangles > 100);
}

#[test]
fn parses_synthetic_mdl() {
    let data = make_mdl();
    let m = mdl::parse(&data).expect("parse mdl");
    assert_eq!(m.skin_width, 8);
    assert_eq!(m.skin_height, 8);
    assert_eq!(m.num_skins, 1);
    assert_eq!(m.num_frames(), 1);
    assert_eq!(m.frame_names[0], "test");
    assert_eq!(m.indices.len(), 6);
    assert_eq!(m.positions.len(), 4 * 3);
    assert_eq!(m.uvs.len(), 6 * 2);
    // seam handling: triangle 0 is back-facing (facesfront=0); vertex 3 not in it.
    // triangle 1 front-facing uses vertex 3 (onseam) with unshifted s.
    // back-facing triangle 0 uses verts 0,1,2 with plain s.
    assert_eq!(m.uvs[0], 0.0);
    assert_eq!(m.skin_pixels.len(), 8 * 8 * 4);
}

#[test]
fn mdl_origin_offset() {
    let mut data = make_mdl();
    // origin is 3 floats at byte offset 20
    for i in 0..3 {
        data[20 + i * 4..24 + i * 4].copy_from_slice(&10.0f32.to_le_bytes());
    }
    let m = mdl::parse(&data).expect("parse");
    assert!((m.positions[0] - 11.0).abs() < 1e-5);
}

#[test]
fn lmp_decodes_conchars() {
    let pal = asset("palette.bin");
    let data: Vec<u8> = (0..128 * 128).map(|i| (i % 256) as u8).collect();
    let rgba = quadparse::formats::lmp::decode(&data, 128, 128, &pal).expect("decode");
    assert_eq!(rgba.len(), 128 * 128 * 4);
    assert_eq!(rgba[3], 255);
}

#[test]
fn archive_detect_errors() {
    assert!(archive::detect(b"nope").is_err());
    let _ = std::io::stdout().flush();
}

#[test]
fn parses_real_mdl() {
    let Some(data) = try_asset("zombie.mdl") else { eprintln!("skipped"); return };
    let m = mdl::parse(&data).expect("parse real mdl");
    assert_eq!(m.frame_names.len(), 198);
    assert_eq!(m.frame_names[0], "stand1");
    assert_eq!(m.skin_width, 168);
    assert_eq!(m.skin_height, 194);
    assert_eq!(m.num_skins, 2);
    assert_eq!(m.indices.len(), 347 * 3);
    assert_eq!(m.positions.len(), 198 * 177 * 3);
    assert!(m.warnings.is_empty(), "unexpected warnings: {:?}", m.warnings);
}

/// Convert a BSP29 into BSP2 or 2PSB/RMQ layout so the extended formats can be
/// tested against real map geometry. Only lumps the renderer parses are
/// converted; others are copied verbatim.
fn convert_bsp29(src: &[u8], version: i32) -> Vec<u8> {
    use std::io::Write;
    let lumps = {
        let mut v = Vec::new();
        for i in 0..15 {
            let o = u32::from_le_bytes([src[4 + i * 8], src[5 + i * 8], src[6 + i * 8], src[7 + i * 8]]);
            let l = u32::from_le_bytes([src[8 + i * 8], src[9 + i * 8], src[10 + i * 8], src[11 + i * 8]]);
            v.push((o as usize, l as usize));
        }
        v
    };
    let lump_data = |i: usize| -> &[u8] { &src[lumps[i].0..lumps[i].0 + lumps[i].1] };

    // faces: 20 -> 28 bytes
    let mut faces29 = Vec::new();
    let fr = lump_data(7);
    for c in fr.chunks_exact(20) {
        let planenum = u16::from_le_bytes([c[0], c[1]]) as i32;
        let side = i16::from_le_bytes([c[2], c[3]]) as i32;
        let firstedge = i32::from_le_bytes([c[4], c[5], c[6], c[7]]);
        let numedges = i16::from_le_bytes([c[8], c[9]]) as i32;
        let texinfo = i16::from_le_bytes([c[10], c[11]]) as i32;
        let styles = [c[12], c[13], c[14], c[15]];
        let lightofs = i32::from_le_bytes([c[16], c[17], c[18], c[19]]);
        faces29.extend_from_slice(&planenum.to_le_bytes());
        faces29.extend_from_slice(&side.to_le_bytes());
        faces29.extend_from_slice(&firstedge.to_le_bytes());
        faces29.extend_from_slice(&numedges.to_le_bytes());
        faces29.extend_from_slice(&texinfo.to_le_bytes());
        faces29.extend_from_slice(&styles);
        faces29.extend_from_slice(&lightofs.to_le_bytes());
    }
    // edges: u16 pairs -> u32 pairs
    let mut edges2 = Vec::new();
    for c in lump_data(12).chunks_exact(4) {
        edges2.extend_from_slice(&(u16::from_le_bytes([c[0], c[1]]) as u32).to_le_bytes());
        edges2.extend_from_slice(&(u16::from_le_bytes([c[2], c[3]]) as u32).to_le_bytes());
    }
    let out_lumps: Vec<Vec<u8>> = vec![
        lump_data(0).to_vec(), // entities
        lump_data(1).to_vec(), // planes (unparsed, copied)
        lump_data(2).to_vec(), // miptex
        lump_data(3).to_vec(), // vertices
        lump_data(4).to_vec(), // visibility
        lump_data(5).to_vec(), // nodes (unparsed)
        lump_data(6).to_vec(), // texinfo
        faces29,
        lump_data(8).to_vec(), // lighting
        lump_data(9).to_vec(), // clipnodes (unparsed)
        lump_data(10).to_vec(), // leafs (unparsed)
        lump_data(11).to_vec(), // marksurfaces (unparsed)
        edges2,
        lump_data(13).to_vec(), // surfedges
        lump_data(14).to_vec(), // models
    ];
    let mut header: Vec<u8> = version.to_le_bytes().to_vec();
    let mut ofs = 4 + 15 * 8;
    let mut dir = Vec::new();
    let mut body = Vec::new();
    for l in &out_lumps {
        dir.extend_from_slice(&(ofs as u32).to_le_bytes());
        dir.extend_from_slice(&(l.len() as u32).to_le_bytes());
        body.extend_from_slice(l);
        ofs += l.len();
    }
    let mut out = Vec::new();
    out.write_all(&header).unwrap();
    out.write_all(&dir).unwrap();
    out.write_all(&body).unwrap();
    out
}

#[test]
fn parses_bsp2_and_2psb_converted_from_real_bsp() {
    let Some(data) = try_asset("1-none.bsp") else { eprintln!("skipped"); return };
    for (version, expected_label) in [
        (bsp::BSP2_VERSION, "Quake BSP2"),
        (bsp::BSP2_RMQ_VERSION, "Quake BSP2-RMQ (2PSB)"),
    ] {
        let converted = convert_bsp29(&data, version);
        let b = bsp::parse(&converted).expect("parse converted bsp");
        assert_eq!(b.format.label(), expected_label);
        assert!(b.num_triangles > 100, "expected triangles, got {}", b.num_triangles);
        assert!(!b.texture_stats.is_empty());
        let sum: f32 = b.texture_stats.iter().map(|t| t.coverage_pct).sum();
        assert!((sum - 100.0).abs() < 0.01, "coverage should sum to 100%, got {sum}");

        // geometry must be identical to the BSP29 original
        let orig = bsp::parse(&data).unwrap();
        assert_eq!(orig.num_triangles, b.num_triangles);
        assert_eq!(orig.positions.len(), b.positions.len());
        let max_diff = orig
            .positions
            .iter()
            .zip(b.positions.iter())
            .map(|(a, b)| (a - b).abs())
            .fold(0.0f32, f32::max);
        assert!(max_diff < 0.001, "positions differ by {max_diff}");
    }
}
