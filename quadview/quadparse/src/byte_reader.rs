use std::fmt;

#[derive(Debug)]
pub struct ReaderError(pub String);

impl fmt::Display for ReaderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for ReaderError {}

pub type RResult<T> = Result<T, ReaderError>;

pub fn err<T>(msg: impl Into<String>) -> RResult<T> {
    Err(ReaderError(msg.into()))
}

pub struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        Reader { data, pos: 0 }
    }

    pub fn at(&self, pos: usize) -> Self {
        Reader { data: self.data, pos }
    }

    pub fn seek(&mut self, pos: usize) -> RResult<()> {
        if pos > self.data.len() {
            return err(format!("seek past end of file ({pos} > {})", self.data.len()));
        }
        self.pos = pos;
        Ok(())
    }

    pub fn skip(&mut self, n: usize) -> RResult<()> {
        self.seek(self.pos + n)
    }

    pub fn remaining(&self) -> usize {
        self.data.len().saturating_sub(self.pos)
    }

    pub fn take(&mut self, n: usize) -> RResult<&'a [u8]> {
        if self.remaining() < n {
            return err(format!(
                "unexpected end of data at {} (want {} bytes, have {})",
                self.pos,
                n,
                self.remaining()
            ));
        }
        let s = &self.data[self.pos..self.pos + n];
        self.pos += n;
        Ok(s)
    }

    pub fn u8(&mut self) -> RResult<u8> {
        self.take(1).map(|s| s[0])
    }

    pub fn u16(&mut self) -> RResult<u16> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    pub fn i16(&mut self) -> RResult<i16> {
        Ok(self.u16()? as i16)
    }

    pub fn u32(&mut self) -> RResult<u32> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn i32(&mut self) -> RResult<i32> {
        Ok(self.u32()? as i32)
    }

    pub fn f32(&mut self) -> RResult<f32> {
        Ok(f32::from_bits(self.u32()?))
    }

    pub fn cstring(&mut self, n: usize) -> RResult<String> {
        let b = self.take(n)?;
        let end = b.iter().position(|&c| c == 0).unwrap_or(n);
        Ok(String::from_utf8_lossy(&b[..end]).into_owned())
    }
}
