use crate::byte_reader::{err, Reader, RResult};
use serde::Serialize;

pub const SPRITE_VERSION: i32 = 1;

// frametype
const SPR_SINGLE: i32 = 0;
const SPR_GROUP: i32 = 1;

// orientation types
pub const SPR_VP_PARALLEL_UPRIGHT: i32 = 0;
pub const SPR_FACING_UPRIGHT: i32 = 1;
pub const SPR_VP_PARALLEL: i32 = 2;
pub const SPR_ORIENTED: i32 = 3;
pub const SPR_VP_PARALLEL_ORIENTED: i32 = 4;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SprFrame {
    pub width: u32,
    pub height: u32,
    /// Position of the frame's origin, in pixels from the upper-left corner.
    pub origin_x: i32,
    pub origin_y: i32,
    /// Interval in seconds (group frames use their own; singles use 0.1).
    pub interval: f32,
}

pub struct Spr {
    pub sprite_type: i32,
    pub type_label: String,
    pub num_frames: u32,
    pub frames: Vec<SprFrame>,
    /// RGBA pixels of every frame, concatenated (width*height*4 each).
    pub pixels: Vec<u8>,
    pub warnings: Vec<String>,
}

pub fn type_label(t: i32) -> String {
    match t {
        SPR_VP_PARALLEL_UPRIGHT => "vp_parallel_upright".into(),
        SPR_FACING_UPRIGHT => "facing_upright".into(),
        SPR_VP_PARALLEL => "vp_parallel".into(),
        SPR_ORIENTED => "oriented".into(),
        SPR_VP_PARALLEL_ORIENTED => "vp_parallel_oriented".into(),
        _ => format!("unknown({t})"),
    }
}

pub fn parse(data: &[u8]) -> RResult<Spr> {
    let mut warnings = Vec::new();
    if data.len() < 36 {
        return err("file too small to be a sprite");
    }
    let mut r = Reader::new(data);
    let ident = r.i32()?;
    let version = r.i32()?;
    if ident != i32::from_le_bytes(*b"IDSP") {
        return err(format!("bad sprite ident 0x{ident:08x} (expected IDSP)"));
    }
    if version != SPRITE_VERSION {
        return err(format!("unsupported sprite version {version} (only 1 is supported)"));
    }
    let sprite_type = r.i32()?;
    let _boundingradius = r.f32()?;
    let width = r.i32()?;
    let height = r.i32()?;
    let numframes = r.i32()?;
    let _beamlength = r.f32()?;
    let _synctype = r.i32()?;

    if numframes < 0 || numframes > 1000 {
        return err(format!("bad frame count {numframes}"));
    }
    if width < 0 || height < 0 {
        return err("bad sprite dimensions");
    }

    let palette = crate::QUAKE_PALETTE;
    let mut frames: Vec<SprFrame> = Vec::new();
    let mut pixels: Vec<u8> = Vec::new();

    let mut read_frame = |r: &mut Reader| -> RResult<SprFrame> {
        let ox = r.i32()?;
        let oy = r.i32()?;
        let w = r.i32()?;
        let h = r.i32()?;
        if w < 0 || h < 0 || w > 4096 || h > 4096 {
            return err(format!("bad frame size {w}x{h}"));
        }
        let (w, h) = (w as usize, h as usize);
        let src = r.take(w * h)?;
        for &p in src {
            let p = p as usize;
            let pi = p * 3;
            if p == 255 {
                // index 255 is transparent
                pixels.extend_from_slice(&[0, 0, 0, 0]);
            } else {
                pixels.extend_from_slice(&[palette[pi], palette[pi + 1], palette[pi + 2], 255]);
            }
        }
        Ok(SprFrame {
            width: w as u32,
            height: h as u32,
            origin_x: ox,
            origin_y: oy,
            interval: 0.1,
        })
    };

    for _ in 0..numframes {
        let frametype = r.i32()?;
        match frametype {
            SPR_SINGLE => {
                let f = read_frame(&mut r)?;
                frames.push(f);
            }
            SPR_GROUP => {
                let n = r.i32()?;
                if n < 0 || n > 1000 {
                    return err(format!("bad group frame count {n}"));
                }
                let mut intervals = Vec::with_capacity(n as usize);
                for _ in 0..n {
                    intervals.push(r.f32()?);
                }
                for i in 0..n {
                    let mut f = read_frame(&mut r)?;
                    f.interval = intervals
                        .get(i as usize)
                        .copied()
                        .filter(|x| *x > 0.0)
                        .unwrap_or(0.1);
                    frames.push(f);
                }
            }
            _ => return err(format!("unknown sprite frame type {frametype}")),
        }
    }

    if frames.is_empty() {
        warnings.push("sprite has no frames".into());
    }

    Ok(Spr {
        sprite_type,
        type_label: type_label(sprite_type),
        num_frames: frames.len() as u32,
        frames,
        pixels,
        warnings,
    })
}
