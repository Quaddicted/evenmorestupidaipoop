use crate::byte_reader::{err, Reader, RResult};

pub const MDL_VERSION: i32 = 6;

pub struct Mdl {
    pub skin_width: u32,
    pub skin_height: u32,
    pub num_verts: u32,
    pub num_skins: u32,
    pub skin_pixels: Vec<u8>,
    pub uvs: Vec<f32>,
    pub indices: Vec<u32>,
    pub positions: Vec<f32>,
    pub frame_names: Vec<String>,
    pub frame_times: Vec<f32>,
    pub warnings: Vec<String>,
}

impl Mdl {
    pub fn num_frames(&self) -> usize {
        self.frame_names.len()
    }
}

pub fn parse(data: &[u8]) -> RResult<Mdl> {
    let mut warnings = Vec::new();
    let mut r = Reader::new(data);
    let ident = r.u32()?;
    if ident != 0x4F504449 {
        // "IDPO" little endian
        return err("not a Quake MDL file (bad IDPO ident)");
    }
    let version = r.i32()?;
    if version != MDL_VERSION {
        return err(format!(
            "unsupported MDL version {version} (only version 6 is supported)"
        ));
    }
    let scale = [r.f32()?, r.f32()?, r.f32()?];
    let origin = [r.f32()?, r.f32()?, r.f32()?];
    let _radius = r.f32()?;
    let _eyeposition = [r.f32()?, r.f32()?, r.f32()?];
    let num_skins = r.i32()?;
    let skin_width = r.i32()?;
    let skin_height = r.i32()?;
    let num_verts = r.i32()?;
    let num_tris = r.i32()?;
    let num_frames_in = r.i32()?;
    let _synctype = r.i32()?;
    let _flags = r.i32()?;
    let _size = r.f32()?;

    if skin_width <= 0 || skin_height <= 0 || num_verts <= 0 || num_tris < 0 {
        return err("MDL has invalid header dimensions");
    }
    if num_skins < 0 {
        return err("MDL has invalid skin count");
    }
    let skin_w = skin_width as usize;
    let skin_h = skin_height as usize;
    let skin_bytes = skin_w * skin_h;
    let palette = crate::QUAKE_PALETTE;

    // ---- skins ----
    let mut skin_pixels: Vec<u8> = Vec::new();
    let mut actual_skins: i32 = 0;
    for _ in 0..num_skins {
        let skin_type = r.i32()?;
        let groups: i32 = if skin_type == 0 {
            1
        } else if skin_type == 1 {
            r.i32()?
        } else {
            return err(format!("unknown MDL skin group type {skin_type}"));
        };
        if groups <= 0 {
            return err("invalid skin group count");
        }
        if skin_type == 1 {
            r.skip(groups as usize * 4)?; // intervals
        }
        for _ in 0..groups {
            let idx = r.take(skin_bytes)?;
            skin_pixels.reserve(skin_bytes * 4);
            for &p in idx {
                let pi = p as usize * 3;
                skin_pixels.extend_from_slice(&[palette[pi], palette[pi + 1], palette[pi + 2], 255]);
            }
            actual_skins += 1;
        }
    }

    // ---- stverts ----
    struct StVert {
        onseam: i32,
        s: i32,
        t: i32,
    }
    let mut stverts = Vec::with_capacity(num_verts as usize);
    for _ in 0..num_verts {
        stverts.push(StVert {
            onseam: r.i32()?,
            s: r.i32()?,
            t: r.i32()?,
        });
    }

    // ---- triangles ----
    struct Tri {
        facesfront: i32,
        verts: [usize; 3],
    }
    let mut tris = Vec::with_capacity(num_tris as usize);
    for _ in 0..num_tris {
        let facesfront = r.i32()?;
        let mut verts = [0usize; 3];
        for v in &mut verts {
            let vi = r.i32()?;
            if vi < 0 || vi as usize >= num_verts as usize {
                return err("MDL triangle references invalid vertex");
            }
            *v = vi as usize;
        }
        tris.push(Tri { facesfront, verts });
    }

    // ---- frames ----
    let mut positions: Vec<f32> = Vec::new();
    let mut frame_names: Vec<String> = Vec::new();
    let mut frame_times: Vec<f32> = Vec::new();
    let num_verts_us = num_verts as usize;
    let frame_bytes = num_verts_us * 4;

    let read_single_frame = |r: &mut Reader, positions: &mut Vec<f32>, names: &mut Vec<String>| {
        r.skip(8)?; // bboxmin + bboxmax (two trivertx_t, 4 bytes each)
        let name = r.cstring(16)?;
        let idx = r.take(frame_bytes)?;
        positions.reserve(num_verts_us * 3);
        for c in idx.chunks_exact(4) {
            positions.push(c[0] as f32 * scale[0] + origin[0]);
            positions.push(c[1] as f32 * scale[1] + origin[1]);
            positions.push(c[2] as f32 * scale[2] + origin[2]);
        }
        names.push(name);
        Ok(())
    };

    let mut frames_read = 0i32;
    while frames_read < num_frames_in {
        let frame_type = r.i32()?;
        if frame_type == 0 {
            read_single_frame(&mut r, &mut positions, &mut frame_names)?;
            frame_times.push(0.1);
            frames_read += 1;
        } else if frame_type == 1 {
            let nb = r.i32()?;
            if nb <= 0 {
                return err("invalid frame group count");
            }
            let mut times = Vec::with_capacity(nb as usize);
            for _ in 0..nb {
                times.push(r.f32()?);
            }
            let mut consumed = 0i32;
            for &t in &times {
                if frames_read >= num_frames_in {
                    break;
                }
                read_single_frame(&mut r, &mut positions, &mut frame_names)?;
                frame_times.push(if t > 0.0 { t } else { 0.1 });
                frames_read += 1;
                consumed += 1;
            }
            if consumed < nb {
                warnings.push("frame group longer than frame count, extra frames ignored".into());
            }
        } else {
            return err(format!("unknown MDL frame group type {frame_type}"));
        }
    }
    if frames_read == 0 {
        return err("MDL has no frames");
    }

    // ---- UVs per triangle corner ----
    let half_w = (skin_w / 2) as i32;
    let mut uvs = Vec::with_capacity(tris.len() * 6);
    let mut indices = Vec::with_capacity(tris.len() * 3);
    for t in &tris {
        for &vi in &t.verts {
            let st = &stverts[vi];
            let s = if t.facesfront == 0 && st.onseam != 0 {
                st.s + half_w
            } else {
                st.s
            };
            uvs.push(s as f32);
            uvs.push(st.t as f32);
            indices.push(vi as u32);
        }
    }

    Ok(Mdl {
        skin_width: skin_w as u32,
        skin_height: skin_h as u32,
        num_verts: num_verts as u32,
        num_skins: actual_skins.max(0) as u32,
        skin_pixels,
        uvs,
        indices,
        positions,
        frame_names,
        frame_times,
        warnings,
    })
}
