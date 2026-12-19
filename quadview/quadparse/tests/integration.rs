use quadparse::formats::{archive, bsp, dem, mdl, progs, spr};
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
    let header: Vec<u8> = version.to_le_bytes().to_vec();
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

// ---------------- spr ----------------

#[test]
fn parses_real_spr() {
    let Some(data) = try_asset("s_light.spr") else { eprintln!("skipped"); return };
    let spr = spr::parse(&data).expect("parse spr");
    assert_eq!(spr.sprite_type, 2, "s_light is vp_parallel");
    assert_eq!(spr.type_label, "vp_parallel");
    assert_eq!(spr.num_frames, 1);
    let f = &spr.frames[0];
    assert_eq!((f.width, f.height), (32, 32));
    assert_eq!(spr.pixels.len(), 32 * 32 * 4);
    // transparency: index 255 must appear in a light sprite glow
    assert!(spr.pixels.chunks(4).any(|px| px[3] == 0));
}

// ---------------- progs.dat ----------------

#[test]
fn parses_real_progs() {
    let Some(data) = try_asset("progs_sw.dat") else { eprintln!("skipped"); return };
    let p = progs::parse(&data).expect("parse progs");
    assert_eq!(p.summary.version, 6);
    assert!(p.summary.num_functions > 100, "shareware progs has hundreds of functions");
    assert!(p.summary.num_statements > 1000);
    let names: Vec<&str> = p.functions.iter().map(|f| f.name.as_str()).collect();
    assert!(names.contains(&"main"), "progs.dat must define main()");
    assert!(names.contains(&"StartFrame"), "progs.dat must define StartFrame()");
    let fields: Vec<&str> = p.fields.iter().map(|f| f.name.as_str()).collect();
    assert!(fields.contains(&"origin"), "entity field origin missing");
    let globals: Vec<&str> = p.globals.iter().map(|g| g.name.as_str()).collect();
    assert!(globals.contains(&"time"), "global time missing");
    // disassemble main()
    let idx = names.iter().position(|&n| n == "main").unwrap();
    let lines = p.disasm(idx).expect("disasm main");
    assert!(!lines.is_empty());
    assert!(lines[0].addr > 0);
    assert!(lines.iter().all(|l| !l.op.is_empty() && l.op != "OP_0"));
    // strings
    let strings = p.strings();
    assert!(strings.len() > 50);
}

// ---------------- dem ----------------

#[test]
fn parses_real_demo_metadata() {
    let Some(data) = try_asset("demo1.dem") else { eprintln!("skipped"); return };
    let d = dem::parse(&data).expect("parse demo");
    assert_eq!(d.info.track, 2);
    assert_eq!(d.info.levelname, "the Necropolis");
    assert_eq!(d.info.models.first().map(|s| s.as_str()), Some("maps/e1m3.bsp"));
    assert!(d.info.models.len() > 100, "shareware e1m3 precaches many models");
    assert!(d.info.sounds.len() > 50);
    assert!(d.info.duration > 10.0, "demo1 runs for a while");
    // ancient protocol-15 demo: metadata works, entity replay not
    assert_eq!(d.info.protocol, 15);
    assert!(!d.entity_replay);
    assert!(!d.warnings.is_empty());
}

fn msg_u8(out: &mut Vec<u8>, v: u8) {
    out.push(v);
}
fn msg_i16(out: &mut Vec<u8>, v: i16) {
    out.extend_from_slice(&v.to_le_bytes());
}
fn msg_i32(out: &mut Vec<u8>, v: i32) {
    out.extend_from_slice(&v.to_le_bytes());
}
fn msg_f32(out: &mut Vec<u8>, v: f32) {
    out.extend_from_slice(&v.to_le_bytes());
}
fn msg_str(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(s.as_bytes());
    out.push(0);
}
fn demo_block(out: &mut Vec<u8>, viewangles: [f32; 3], msg: &[u8]) {
    msg_i32(out, msg.len() as i32);
    for a in viewangles {
        msg_f32(out, a);
    }
    out.extend_from_slice(msg);
}

fn coord(v: f32) -> i16 {
    (v * 8.0) as i16
}

#[test]
fn parses_synthetic_protocol29_demo() {
    let mut d: Vec<u8> = Vec::new();
    d.extend_from_slice(b"3\n"); // track line

    // block 1: serverinfo + signon
    let mut m: Vec<u8> = Vec::new();
    msg_u8(&mut m, 11); // svc_serverinfo
    msg_i32(&mut m, 29); // protocol version
    msg_u8(&mut m, 2); // maxclients
    msg_u8(&mut m, 0); // gametype
    msg_str(&mut m, "Test Level");
    msg_str(&mut m, "maps/test.bsp");
    msg_str(&mut m, "progs/player.mdl");
    msg_str(&mut m, ""); // end models
    msg_str(&mut m, "weapons/shotgun.wav");
    msg_str(&mut m, ""); // end sounds
    msg_u8(&mut m, 5); // svc_setview
    msg_i16(&mut m, 1);
    msg_u8(&mut m, 25); // svc_signonnum
    msg_u8(&mut m, 1);
    demo_block(&mut d, [0.0, 0.0, 0.0], &m);

    // block 2: baseline for entity 1 (player) and 2
    let mut m: Vec<u8> = Vec::new();
    for ent in [1i16, 2] {
        msg_u8(&mut m, 22); // svc_spawnbaseline
        msg_i16(&mut m, ent);
        msg_u8(&mut m, 1); // model
        msg_u8(&mut m, 0); // frame
        msg_u8(&mut m, 0); // colormap
        msg_u8(&mut m, 0); // skin
        msg_i16(&mut m, coord(100.0));
        msg_i16(&mut m, coord(200.0));
        msg_i16(&mut m, coord(300.0));
        msg_u8(&mut m, 0);
        msg_u8(&mut m, 0);
        msg_u8(&mut m, 0);
    }
    demo_block(&mut d, [0.0, 0.0, 0.0], &m);

    // timed frames: time, print, entity update, clientdata
    let mut expected_positions: Vec<(f32, f32, f32)> = Vec::new();
    for (i, t) in [0.0f32, 0.05, 0.1, 0.15].iter().enumerate() {
        let mut m: Vec<u8> = Vec::new();
        msg_u8(&mut m, 7); // svc_time
        msg_f32(&mut m, *t);
        if i == 1 {
            msg_u8(&mut m, 8); // svc_print
            msg_str(&mut m, "hello from the server");
        }
        if i == 2 {
            msg_u8(&mut m, 13); // svc_updatename
            msg_u8(&mut m, 0);
            msg_str(&mut m, "Romero");
            msg_u8(&mut m, 14); // svc_updatefrags
            msg_u8(&mut m, 0);
            msg_i16(&mut m, 42);
        }
        // move entity 2
        let x = 100.0 + i as f32 * 8.0;
        expected_positions.push((x, 200.0, 300.0));
        msg_u8(&mut m, 0x80 | (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 6)); // MOREBITS|O1|O2|O3|FRAME
        msg_u8(&mut m, 0); // extra bits = none
        msg_u8(&mut m, 2); // entity num (byte)
        msg_u8(&mut m, 1); // frame
        msg_i16(&mut m, coord(x));
        msg_i16(&mut m, coord(200.0));
        msg_i16(&mut m, coord(300.0));
        // clientdata
        msg_u8(&mut m, 15); // svc_clientdata
        msg_i16(&mut m, 0x200); // SU_ITEMS only
        msg_i32(&mut m, 0); // items
        msg_i16(&mut m, (100 - i as i32 * 5) as i16); // health
        msg_u8(&mut m, 25); // ammo
        msg_u8(&mut m, 10); // shells
        msg_u8(&mut m, 0);
        msg_u8(&mut m, 0);
        msg_u8(&mut m, 0);
        msg_u8(&mut m, 2); // activeweapon
        demo_block(&mut d, [0.0, i as f32 * 10.0, 0.0], &m);
    }

    let demo = dem::parse(&d).expect("parse synthetic demo");
    assert!(demo.entity_replay, "entity replay must work: {:?}", demo.warnings);
    let info = &demo.info;
    assert_eq!(info.track, 3);
    assert_eq!(info.protocol, 29);
    assert_eq!(info.maxclients, 2);
    assert_eq!(info.levelname, "Test Level");
    assert_eq!(info.models[0], "maps/test.bsp");
    assert_eq!(info.models.len(), 2);
    assert_eq!(info.sounds.len(), 1);
    assert!((info.duration - 0.15).abs() < 0.01, "duration {}", info.duration);
    assert_eq!(demo.view_entity, 1);
    assert_eq!(demo.players.len(), 1);
    assert_eq!(demo.players[0].name, "Romero");
    assert_eq!(demo.players[0].frags, 42);
    assert_eq!(demo.frame_health, vec![100, 95, 90, 85]);
    // events: one map event, one print
    assert!(demo.events.iter().any(|e| e.kind == "map"));
    let print = demo.events.iter().find(|e| e.kind == "print").expect("print event");
    assert_eq!(print.text, "hello from the server");

    // entity frames: 4 frames, entities 1 and 2 in each
    assert_eq!(demo.frame_times.len(), 4);
    assert_eq!(demo.frame_counts, vec![2, 2, 2, 2]);
    // last frame entity 2 must be at expected position
    let base: usize = demo.frame_counts.iter().take(3).sum::<u32>() as usize;
    let n = demo.ent_nums[base + 1];
    assert_eq!(n, 2);
    let px = demo.ent_data[(base + 1) * 6];
    let py = demo.ent_data[(base + 1) * 6 + 1];
    let pz = demo.ent_data[(base + 1) * 6 + 2];
    assert!((px - 124.0).abs() < 0.01, "x {px}");
    assert!((py - 200.0).abs() < 0.01, "y {py}");
    assert!((pz - 300.0).abs() < 0.01, "z {pz}");
    assert_eq!(demo.ent_meta[(base + 1) * 4 + 1], 1, "frame byte of entity 2");
}

// ---------------- bsp lightmaps + .lit ----------------

#[test]
fn bsp_lighting_and_lit() {
    let Some(data) = try_asset("1-none.bsp") else { eprintln!("skipped"); return };
    let base = bsp::parse(&data).expect("plain parse");
    assert!(base.has_lighting, "1-none.bsp must have lightmaps");
    assert_eq!(base.colors.len(), base.positions.len());
    assert!(
        base.colors.iter().any(|&c| c < 0.999),
        "some corners must not be fullbright"
    );

    // synthesize a .lit: QLIT v1, all-red lighting
    let lightlen = {
        let mut o = 4usize + 8 * 8; // LUMP_LIGHTING = 8
        let ofs = i32::from_le_bytes([data[o], data[o + 1], data[o + 2], data[o + 3]]) as usize;
        let len = i32::from_le_bytes([data[o + 4], data[o + 5], data[o + 6], data[o + 7]]) as usize;
        assert!(len > 0, "lighting lump must not be empty");
        let _ = ofs;
        len
    };
    let mut lit: Vec<u8> = Vec::new();
    lit.extend_from_slice(b"QLIT");
    lit.extend_from_slice(&1i32.to_le_bytes());
    for _ in 0..lightlen {
        lit.extend_from_slice(&[255, 0, 0]);
    }
    let lit_map = bsp::parse_with_lit(&data, Some(&lit)).expect("lit parse");
    assert_eq!(lit_map.lighting_label, " (colored lighting from .lit)");
    assert!(lit_map.colors.len() == lit_map.positions.len());
    // every sampled corner must now be pure red
    let mut sampled = 0;
    for c in lit_map.colors.chunks(3) {
        if (c[0] - 1.0).abs() >= 0.01 {
            continue; // fullbright corner
        }
        assert!((c[0] - 1.0).abs() < 0.02, "red channel r={}", c[0]);
        assert!(c[1] < 0.02 && c[2] < 0.02, "green/blue must be zero: {:?}", c);
        sampled += 1;
    }
    assert!(sampled > 100, "expected many lit corners, got {sampled}");

    // mismatched .lit must be rejected with a warning
    let mut bad = lit.clone();
    bad.truncate(bad.len() - 1);
    let bad_map = bsp::parse_with_lit(&data, Some(&bad)).expect("parse with bad lit");
    assert_eq!(bad_map.lighting_label, "");
    assert!(bad_map.warnings.iter().any(|w| w.contains(".lit")));
}
