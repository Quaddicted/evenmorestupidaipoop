use crate::byte_reader::{err, RResult};
use serde::Serialize;

pub const PROGS_VERSION: i32 = 6;

pub const OP_NAMES: [&str; 66] = [
    "DONE", "MUL_F", "MUL_V", "MUL_FV", "MUL_VF", "DIV_F", "ADD_F", "ADD_V", "SUB_F", "SUB_V",
    "EQ_F", "EQ_V", "EQ_S", "EQ_E", "EQ_FNC", "NE_F", "NE_V", "NE_S", "NE_E", "NE_FNC",
    "LE", "GE", "LT", "GT", "LOAD_F", "LOAD_V", "LOAD_S", "LOAD_ENT", "LOAD_FLD", "LOAD_FNC",
    "ADDRESS", "STORE_F", "STORE_V", "STORE_S", "STORE_ENT", "STORE_FLD", "STORE_FNC",
    "STOREP_F", "STOREP_V", "STOREP_S", "STOREP_ENT", "STOREP_FLD", "STOREP_FNC",
    "RETURN", "NOT_F", "NOT_V", "NOT_S", "NOT_ENT", "NOT_FNC",
    "IF", "IFNOT", "CALL0", "CALL1", "CALL2", "CALL3", "CALL4", "CALL5", "CALL6", "CALL7",
    "CALL8", "STATE", "GOTO", "AND", "OR", "BITAND", "BITOR",
];

const TYPE_NAMES: [&str; 9] = [
    "void", "string", "float", "vector", "entity", "field", "function", "pointer", "bad",
];

const DEF_SAVEGLOBAL: u16 = 1 << 15;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgsSummary {
    pub version: i32,
    pub crc: u32,
    pub num_statements: u32,
    pub num_functions: u32,
    pub num_globals: u32,
    pub num_global_defs: u32,
    pub num_field_defs: u32,
    pub num_strings: u32,
    pub entity_fields: u32,
    pub builtins: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgsFunction {
    pub name: String,
    pub file: String,
    /// First statement index; negative = builtin number (negated).
    pub first_statement: i32,
    pub num_statements: u32,
    pub parm_start: i32,
    pub locals: i32,
    pub num_parms: u32,
    pub parm_sizes: Vec<u8>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgsDef {
    pub name: String,
    pub ofs: u16,
    /// Base type name (modifier bits stripped).
    pub type_name: String,
    /// DEF_SAVEGLOBAL flag set (needs saving in savegames).
    pub saved: bool,
}

pub struct Progs {
    data: Vec<u8>,
    pub summary: ProgsSummary,
    pub functions: Vec<ProgsFunction>,
    pub globals: Vec<ProgsDef>,
    pub fields: Vec<ProgsDef>,
    ofs_statements: u32,
    num_statements: u32,
    ofs_strings: u32,
    num_strings: u32,
    ofs_globals: u32,
    num_globals: u32,
    /// global offset -> def name, for disassembly symbolization
    global_names: std::collections::HashMap<u16, String>,
}

struct Rd<'a> {
    d: &'a [u8],
}

impl<'a> Rd<'a> {
    fn i32(&self, o: usize) -> RResult<i32> {
        if o + 4 > self.d.len() {
            return err("read out of bounds");
        }
        Ok(i32::from_le_bytes([self.d[o], self.d[o + 1], self.d[o + 2], self.d[o + 3]]))
    }
    fn u32(&self, o: usize) -> RResult<u32> {
        Ok(self.i32(o)? as u32)
    }
    fn u16(&self, o: usize) -> RResult<u16> {
        if o + 2 > self.d.len() {
            return err("read out of bounds");
        }
        Ok(u16::from_le_bytes([self.d[o], self.d[o + 1]]))
    }
    fn i16(&self, o: usize) -> RResult<i16> {
        Ok(self.u16(o)? as i16)
    }
    fn u8(&self, o: usize) -> RResult<u8> {
        if o >= self.d.len() {
            return err("read out of bounds");
        }
        Ok(self.d[o])
    }
    fn string_at(&self, table_ofs: usize, rel: i32) -> String {
        if rel <= 0 {
            return String::new();
        }
        let start = table_ofs + rel as usize;
        if start >= self.d.len() {
            return String::new();
        }
        let end = self.d[start..]
            .iter()
            .position(|&b| b == 0)
            .map(|p| start + p)
            .unwrap_or(self.d.len());
        String::from_utf8_lossy(&self.d[start..end]).into_owned()
    }
}

fn base_type_name(t: u16) -> String {
    // strip modifier bits (DEF_SAVEGLOBAL and type-ext flags like 0x4000)
    let base = t & 0x0fff;
    if (base as usize) < TYPE_NAMES.len() {
        TYPE_NAMES[base as usize].to_string()
    } else {
        format!("type_0x{t:04x}")
    }
}

pub fn parse(data: &[u8]) -> RResult<Progs> {
    let rd = Rd { d: data };
    if data.len() < 60 {
        return err("file too small to be progs.dat");
    }
    let version = rd.i32(0)?;
    if version != PROGS_VERSION {
        return err(format!(
            "unsupported progs version {version} (only v6 is supported)"
        ));
    }
    let crc = rd.u32(4)?;
    let ofs_statements = rd.u32(8)?;
    let num_statements = rd.u32(12)?;
    let ofs_globaldefs = rd.u32(16)?;
    let num_globaldefs = rd.u32(20)?;
    let ofs_fielddefs = rd.u32(24)?;
    let num_fielddefs = rd.u32(28)?;
    let ofs_functions = rd.u32(32)?;
    let num_functions = rd.u32(36)?;
    let ofs_strings = rd.u32(40)?;
    let num_strings = rd.u32(44)?;
    let ofs_globals = rd.u32(48)?;
    let num_globals = rd.u32(52)?;
    let entity_fields = rd.u32(56)?;

    // sanity: sections must be inside the file
    let check = |ofs: u32, count: u32, size: usize, what: &str| -> RResult<()> {
        if count > 1_000_000 {
            return err(format!("unreasonable {what} count"));
        }
        let end = ofs as usize + count as usize * size;
        if ofs as usize > data.len() || end > data.len() {
            return err(format!("{what} section out of bounds"));
        }
        Ok(())
    };
    check(ofs_statements, num_statements, 8, "statements")?;
    check(ofs_globaldefs, num_globaldefs, 8, "globaldefs")?;
    check(ofs_fielddefs, num_fielddefs, 8, "fielddefs")?;
    check(ofs_functions, num_functions, 36, "functions")?;
    if ofs_strings as usize > data.len() {
        return err("string table out of bounds");
    }
    check(ofs_globals, num_globals, 4, "globals")?;

    let read_defs = |ofs: u32, count: u32| -> RResult<Vec<ProgsDef>> {
        let mut v = Vec::with_capacity(count as usize);
        for i in 0..count as usize {
            let o = ofs as usize + i * 8;
            let t = rd.u16(o)?;
            let d_ofs = rd.u16(o + 2)?;
            let s_name = rd.i32(o + 4)?;
            v.push(ProgsDef {
                name: rd.string_at(ofs_strings as usize, s_name),
                ofs: d_ofs,
                type_name: base_type_name(t),
                saved: t & DEF_SAVEGLOBAL != 0,
            });
        }
        Ok(v)
    };
    let globals = read_defs(ofs_globaldefs, num_globaldefs)?;
    let fields = read_defs(ofs_fielddefs, num_fielddefs)?;

    let mut functions = Vec::with_capacity(num_functions as usize);
    let mut builtins = 0u32;
    for i in 0..num_functions as usize {
        let o = ofs_functions as usize + i * 36;
        let first_statement = rd.i32(o)?;
        let parm_start = rd.i32(o + 4)?;
        let locals = rd.i32(o + 8)?;
        let _profile = rd.i32(o + 12)?;
        let s_name = rd.i32(o + 16)?;
        let s_file = rd.i32(o + 20)?;
        let numparms = rd.u8(o + 24)?;
        let mut parm_sizes = Vec::with_capacity(8);
        for k in 0..8 {
            parm_sizes.push(rd.u8(o + 25 + k)?);
        }
        if first_statement < 0 {
            builtins += 1;
        }
        if numparms > 8 {
            return err(format!("function {i} has bad numparms {numparms}"));
        }
        parm_sizes.truncate(numparms as usize);
        functions.push(ProgsFunction {
            name: rd.string_at(ofs_strings as usize, s_name),
            file: rd.string_at(ofs_strings as usize, s_file),
            first_statement,
            num_statements: if first_statement < 0 { 0 } else { 0 },
            parm_start,
            locals,
            num_parms: numparms as u32,
            parm_sizes,
        });
    }
    // statement spans: a function runs until the next defined function's entry
    let mut ordered: Vec<usize> = (0..functions.len())
        .filter(|&i| functions[i].first_statement >= 0)
        .collect();
    ordered.sort_by_key(|&i| functions[i].first_statement);
    for w in 0..ordered.len().saturating_sub(1) {
        let (a, b) = (ordered[w], ordered[w + 1]);
        let n = functions[b].first_statement - functions[a].first_statement;
        functions[a].num_statements = n.max(0) as u32;
    }
    if let Some(&last) = ordered.last() {
        functions[last].num_statements = num_statements
            .saturating_sub(functions[last].first_statement as u32)
            .max(0);
    }

    let mut global_names = std::collections::HashMap::new();
    for g in &globals {
        global_names.entry(g.ofs).or_insert_with(|| {
            if g.name.is_empty() {
                format!("g_{}", g.ofs)
            } else {
                g.name.clone()
            }
        });
    }

    Ok(Progs {
        data: data.to_vec(),
        summary: ProgsSummary {
            version,
            crc,
            num_statements,
            num_functions,
            num_globals,
            num_global_defs: num_globaldefs,
            num_field_defs: num_fielddefs,
            num_strings,
            entity_fields,
            builtins,
        },
        functions,
        globals,
        fields,
        ofs_statements,
        num_statements,
        ofs_strings,
        num_strings,
        ofs_globals,
        num_globals,
        global_names,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisasmLine {
    pub addr: u32,
    pub op: String,
    pub a: i32,
    pub b: i32,
    pub c: i32,
    /// symbolized operand names where resolvable
    pub sa: String,
    pub sb: String,
    pub sc: String,
}

impl Progs {
    /// Disassemble the statements of function `index` (builtins produce no lines).
    pub fn disasm(&self, index: usize) -> RResult<Vec<DisasmLine>> {
        let f = self
            .functions
            .get(index)
            .ok_or_else(|| crate::byte_reader::ReaderError("no such function".into()))?;
        if f.first_statement < 0 {
            return Ok(Vec::new());
        }
        let start = f.first_statement as u32;
        let count = if f.num_statements > 0 {
            f.num_statements
        } else {
            self.num_statements.saturating_sub(start)
        };
        let rd = Rd { d: &self.data };
        let mut lines = Vec::new();
        for i in 0..count {
            let sidx = start + i;
            if sidx >= self.num_statements {
                break;
            }
            let o = self.ofs_statements as usize + sidx as usize * 8;
            let op = rd.u16(o)? as usize;
            let a = rd.i16(o + 2)? as i32;
            let b = rd.i16(o + 4)? as i32;
            let c = rd.i16(o + 6)? as i32;
            let sym = |v: i32| -> String {
                if v < 0 {
                    return String::new();
                }
                self.global_names
                    .get(&(v as u16))
                    .cloned()
                    .unwrap_or_default()
            };
            lines.push(DisasmLine {
                addr: sidx,
                op: OP_NAMES
                    .get(op)
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("OP_{op}")),
                a,
                b,
                c,
                sa: sym(a),
                sb: sym(b),
                sc: sym(c),
            });
        }
        Ok(lines)
    }

    /// All strings in the string table (bounded by the strings section size).
    pub fn strings(&self) -> Vec<String> {
        let rd = Rd { d: &self.data };
        let start = self.ofs_strings as usize;
        let mut v = Vec::new();
        let mut o = start;
        let end = (self.ofs_strings as usize)
            .saturating_add(self.num_strings as usize)
            .min(self.data.len());
        while o < end {
            let e = self.data[o..]
                .iter()
                .position(|&b| b == 0)
                .map(|p| o + p)
                .unwrap_or(end);
            v.push(String::from_utf8_lossy(&self.data[o..e]).into_owned());
            o = e + 1;
        }
        v
    }

    pub fn global_values(&self) -> Vec<f32> {
        // raw global floats for quick inspection
        let rd = Rd { d: &self.data };
        let mut v = Vec::with_capacity(self.num_globals as usize);
        for i in 0..self.num_globals as usize {
            let o = self.ofs_globals as usize + i * 4;
            v.push(f32::from_bits(rd.u32(o).unwrap_or(0)));
        }
        v
    }
}
