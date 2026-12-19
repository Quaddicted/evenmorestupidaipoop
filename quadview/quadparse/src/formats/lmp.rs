use crate::byte_reader::{err, Reader, RResult};

/// Decode a Quake .lmp image to RGBA.
///
/// Quake .lmp files come in two flavors:
/// - Raw 8-bit paletted pixels with no header (conchars.lmp is 128x128,
///   most others need an explicit size guess: width is derived if the caller
///   passes 0).
/// - "lmp with header": int32 width, int32 height followed by pixels
///   (used by e.g. the launcher, rare).
pub fn decode(data: &[u8], width: u32, height: u32, palette: &[u8]) -> RResult<Vec<u8>> {
    let (w, h, pixels): (usize, usize, &[u8]) = if width > 0 && height > 0 {
        (width as usize, height as usize, data)
    } else if data.len() >= 8 {
        let mut r = Reader::new(data);
        let w = r.i32()?;
        let h = r.i32()?;
        if w > 0 && h > 0 && (w as usize) * (h as usize) == data.len() - 8 {
            (w as usize, h as usize, &data[8..])
        } else {
            let (w, h) = guess(data.len())?;
            (w, h, data)
        }
    } else {
        let (w, h) = guess(data.len())?;
        (w, h, data)
    };
    if pixels.len() < w * h {
        return err(format!(
            "lmp too small: need {} pixels for {}x{}, have {}",
            w * h,
            w,
            h,
            pixels.len()
        ));
    }
    let mut out = Vec::with_capacity(w * h * 4);
    for &p in &pixels[..w * h] {
        let pi = p as usize * 3;
        out.extend_from_slice(&[palette[pi], palette[pi + 1], palette[pi + 2], 255]);
    }
    Ok(out)
}

fn guess(len: usize) -> crate::byte_reader::RResult<(usize, usize)> {
    for w in [128usize, 320, 64, 256, 16] {
        if len % w == 0 && (len / w).is_power_of_two() {
            return Ok((w, len / w));
        }
    }
    let mut best = (len, 1usize);
    let mut best_diff = i64::MAX;
    let mut d = 1usize;
    while d * d <= len {
        if len % d == 0 {
            let q = len / d;
            let diff = (q as i64 - d as i64).abs();
            if diff < best_diff {
                best_diff = diff;
                best = (q, d);
            }
        }
        d += 1;
    }
    if best.1 == 0 {
        return err("cannot determine lmp dimensions");
    }
    Ok(best)
}
