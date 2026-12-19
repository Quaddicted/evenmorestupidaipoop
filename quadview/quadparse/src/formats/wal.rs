use crate::byte_reader::{err, Reader, RResult};

pub struct Wal {
    pub width: u32,
    pub height: u32,
    pub flags: u32,
    pub contents: u32,
    pub pixels: Vec<u8>, // RGBA
}

/// Parse a Quake 2 .wal texture. If `palette` is None, the Quake 1 palette is
/// used (Quake 2 uses a similar 256-entry palette shipped in the game).
pub fn parse(data: &[u8], palette: Option<&[u8]>) -> RResult<Wal> {
    let pal = palette.filter(|p| p.len() >= 768).unwrap_or(crate::QUAKE_PALETTE.as_slice());
    let mut r = Reader::new(data);
    let _name = r.cstring(32)?;
    let width = r.u32()?;
    let height = r.u32()?;
    let mut offsets = [0u32; 4];
    for o in &mut offsets {
        *o = r.u32()?;
    }
    let _animname = r.cstring(32)?;
    let flags = r.u32()?;
    let contents = r.u32()?;
    let _value = r.i32()?;
    if width == 0 || height == 0 || width > 4096 || height > 4096 {
        return err(format!("invalid wal dimensions {width}x{height}"));
    }
    let n = width as usize * height as usize;
    if offsets[0] as usize + n > data.len() {
        return err("wal pixel data out of bounds");
    }
    let src = &data[offsets[0] as usize..offsets[0] as usize + n];
    let mut pixels = Vec::with_capacity(n * 4);
    for &p in src {
        let pi = p as usize * 3;
        pixels.extend_from_slice(&[pal[pi], pal[pi + 1], pal[pi + 2], 255]);
    }
    Ok(Wal { width, height, flags, contents, pixels })
}
