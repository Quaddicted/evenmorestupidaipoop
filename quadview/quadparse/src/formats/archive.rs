use crate::byte_reader::{err, Reader, RResult};
use std::io::Read;

pub use crate::ArchiveEntry;

/// Entry: (name, uncompressed size, locator)
/// locator is the data offset for PAK, and the local header offset for ZIP.
type Ent = (String, u32, u32);

pub fn detect(data: &[u8]) -> RResult<&'static str> {
    if data.len() >= 4 && &data[..4] == b"PACK" {
        return Ok("pak");
    }
    if data.len() >= 22 && find_eocd(data).is_ok() {
        return Ok("zip");
    }
    if data.len() >= 4 && &data[..4] == b"PK\x03\x04" {
        return Ok("zip");
    }
    err("not a PAK or ZIP archive (bad magic)")
}

pub fn list(data: &[u8]) -> RResult<crate::ArchiveListing> {
    let kind = detect(data)?;
    let (ents, kind) = if kind == "pak" {
        (list_pak(data)?, "pak")
    } else {
        (list_zip(data)?, "zip")
    };
    Ok(crate::ArchiveListing {
        kind: kind.into(),
        entries: ents
            .into_iter()
            .map(|(name, size, _)| ArchiveEntry { name, size })
            .collect(),
    })
}

pub fn extract(data: &[u8], index: usize) -> RResult<Vec<u8>> {
    let kind = detect(data)?;
    let ents: Vec<Ent> = if kind == "pak" {
        list_pak(data)?
    } else {
        list_zip(data)?
    };
    let (name, size, locator) = ents
        .get(index)
        .ok_or_else(|| crate::byte_reader::ReaderError(format!("entry index {index} out of range")))?
        .clone();
    match kind {
        "pak" => {
            let start = locator as usize;
            let end = start.checked_add(size as usize).ok_or_else(|| {
                crate::byte_reader::ReaderError("offset overflow".into())
            })?;
            if end > data.len() {
                return err(format!(
                    "PAK entry '{name}' out of bounds ({start}+{size} > {})",
                    data.len()
                ));
            }
            Ok(data[start..end].to_vec())
        }
        _ => extract_zip_entry(data, locator as usize, size as usize, &name),
    }
}

// ---------------- PAK ----------------

fn list_pak(data: &[u8]) -> RResult<Vec<Ent>> {
    let mut r = Reader::new(data);
    r.skip(4)?;
    let dir_ofs = r.u32()?;
    let dir_len = r.u32()?;
    if dir_len % 64 != 0 {
        return err("PAK directory size is not a multiple of 64");
    }
    let n = (dir_len / 64) as usize;
    if dir_ofs as usize + dir_len as usize > data.len() {
        return err("PAK directory out of bounds");
    }
    let mut r = Reader::new(data).at(dir_ofs as usize);
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let name = r.cstring(56)?;
        let ofs = r.u32()?;
        let size = r.u32()?;
        out.push((name, size, ofs));
    }
    Ok(out)
}

// ---------------- ZIP ----------------

fn list_zip(data: &[u8]) -> RResult<Vec<Ent>> {
    let eocd = find_eocd(data)?;
    let mut r = Reader::new(data).at(eocd + 4);
    r.skip(4)?; // number of this disk, disk with central dir
    let _entries_disk = r.u16()?;
    let entries_total = r.u16()? as usize;
    let cd_size = r.u32()?;
    let cd_ofs = r.u32()?;
    if entries_total == 0xFFFF || cd_ofs == 0xFFFFFFFF || cd_size == 0xFFFFFFFF {
        return err("ZIP64 archives are not supported");
    }
    if cd_ofs as usize + cd_size as usize > data.len() {
        return err("ZIP central directory out of bounds");
    }
    let mut r = Reader::new(data).at(cd_ofs as usize);
    let mut out = Vec::with_capacity(entries_total);
    for _ in 0..entries_total {
        let sig = r.u32()?;
        if sig != 0x02014B50 {
            return err("corrupt ZIP central directory signature");
        }
        r.skip(4)?; // version made by, version needed
        let flags = r.u16()?;
        let method = r.u16()?;
        r.skip(8)?; // time, date, crc
        let _csize = r.u32()?;
        let usize_ = r.u32()?;
        let name_len = r.u16()? as usize;
        let extra_len = r.u16()? as usize;
        let comment_len = r.u16()? as usize;
        r.skip(8)?; // disk start, internal attrs, external attrs
        let lho = r.u32()?;
        let name = r.cstring(name_len)?;
        r.skip(extra_len + comment_len)?;
        let is_dir = name.ends_with('/');
        if is_dir {
            continue;
        }
        if flags & 0x1 != 0 {
            return err(format!("ZIP entry '{name}' is encrypted and cannot be read"));
        }
        if method != 0 && method != 8 {
            return err(format!(
                "ZIP entry '{name}' uses unsupported compression method {method}"
            ));
        }
        out.push((name, usize_, lho));
    }
    Ok(out)
}

fn extract_zip_entry(data: &[u8], lho: usize, size: usize, name: &str) -> RResult<Vec<u8>> {
    let mut r = Reader::new(data).at(lho);
    let sig = r.u32()?;
    if sig != 0x04034B50 {
        return err("corrupt ZIP local header");
    }
    r.skip(2)?; // version needed
    let _flags = r.u16()?;
    let method = r.u16()?;
    r.skip(8)?; // time, date, crc
    let csize = r.u32()? as usize;
    let _usize_ = r.u32()? as usize;
    let name_len = r.u16()? as usize;
    let extra_len = r.u16()? as usize;
    r.skip(name_len + extra_len)?;
    let raw = r.take(csize)?;
    match method {
        0 => Ok(raw[..size.min(raw.len())].to_vec()),
        8 => {
            let mut out = Vec::with_capacity(size);
            flate2::read::DeflateDecoder::new(raw)
                .read_to_end(&mut out)
                .map_err(|e| crate::byte_reader::ReaderError(format!("deflate error for '{name}': {e}")))?;
            Ok(out)
        }
        m => err(format!("unsupported ZIP compression method {m} for '{name}'")),
    }
}

fn find_eocd(data: &[u8]) -> RResult<usize> {
    if data.len() < 22 {
        return err("file too small to be a ZIP");
    }
    let scan_start = data.len().saturating_sub(22 + 65536);
    let mut i = data.len() - 22;
    loop {
        if &data[i..i + 4] == b"PK\x05\x06" {
            return Ok(i);
        }
        if i == scan_start {
            return err("ZIP end-of-central-directory record not found");
        }
        i -= 1;
    }
}
