//! Quake (NQ protocol 29) demo parser.
//!
//! File layout (per WinQuake's cl_demo.c CL_WriteDemoMessage):
//!   - a text line with the forced CD track number, terminated by '\n'
//!   - blocks of: [i32 len][3 x f32 viewangles][len bytes of net message]
//! The net message stream is standard NQ server messages; svc_time marks the
//! frame time, and entity state is tracked from spawn baselines + fast updates.
//!
//! Very old demos recorded with pre-release engines (protocol 15, e.g. the
//! shareware demo1.dem) are parsed for metadata only: their spawn/initial
//! messages use a different, undocumented layout.

use crate::byte_reader::{err, RResult};
use serde::Serialize;

const SVC_NOP: u8 = 1;
const SVC_DISCONNECT: u8 = 2;
const SVC_UPDATESTAT: u8 = 3;
const SVC_SETVIEW: u8 = 5;
const SVC_SOUND: u8 = 6;
const SVC_TIME: u8 = 7;
const SVC_PRINT: u8 = 8;
const SVC_STUFFTEXT: u8 = 9;
const SVC_SETANGLE: u8 = 10;
const SVC_SERVERINFO: u8 = 11;
const SVC_LIGHTSTYLE: u8 = 12;
const SVC_UPDATENAME: u8 = 13;
const SVC_UPDATEFRAGS: u8 = 14;
const SVC_CLIENTDATA: u8 = 15;
const SVC_STOPSOUND: u8 = 16;
const SVC_UPDATECOLORS: u8 = 17;
const SVC_PARTICLE: u8 = 18;
const SVC_DAMAGE: u8 = 19;
const SVC_SPAWNSTATIC: u8 = 20;
const SVC_SPAWNBASELINE: u8 = 22;
const SVC_TEMPENTITY: u8 = 23;
const SVC_SETPAUSE: u8 = 24;
const SVC_SIGNONNUM: u8 = 25;
const SVC_CENTERPRINT: u8 = 26;
const SVC_KILLEDMONSTER: u8 = 27;
const SVC_FOUNDSECRET: u8 = 28;
const SVC_SPAWNSTATICSOUND: u8 = 29;
const SVC_INTERMISSION: u8 = 30;
const SVC_FINALE: u8 = 31;
const SVC_CDTRACK: u8 = 32;
const SVC_SELLSCREEN: u8 = 33;
const SVC_CUTSCENE: u8 = 34;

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
const SU_PUNCH2: u32 = 1 << 3;
const SU_PUNCH3: u32 = 1 << 4;
const SU_VELOCITY1: u32 = 1 << 5;
const SU_VELOCITY2: u32 = 1 << 6;
const SU_VELOCITY3: u32 = 1 << 7;
const SU_ITEMS: u32 = 1 << 9;
const SU_WEAPONFRAME: u32 = 1 << 12;
const SU_ARMOR: u32 = 1 << 13;
const SU_WEAPON: u32 = 1 << 14;

const SND_VOLUME: u32 = 1;
const SND_ATTENUATION: u32 = 2;

const TE_BEAM: u8 = 0; // temp_entity types 0-8 have no extra args unless noted
// (all classic temp entities 0..=8 fit in the single byte except the
//  beam variants which use one extra byte)
const TE_EXPLICIT3: u8 = 255;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoInfo {
    pub track: i32,
    pub protocol: i32,
    pub maxclients: u32,
    pub gametype: u32,
    pub levelname: String,
    /// model precache list (index 1 is usually the map)
    pub models: Vec<String>,
    pub sounds: Vec<String>,
    pub duration: f32,
    pub num_frames: u32,
    pub num_blocks: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoEvent {
    pub time: f32,
    pub kind: String,
    pub text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoPlayer {
    pub name: String,
    pub frags: i32,
    pub colors: u32,
    /// entity number in the replay (slot + 1), when view entity is known
    pub shirt: u32,
    pub pants: u32,
}

#[derive(Clone, Copy, Default)]
struct EntState {
    present: bool,
    modelindex: u8,
    frame: u8,
    colormap: u8,
    skin: u8,
    effects: u8,
    origin: [f32; 3],
    angles: [f32; 3],
}

impl EntState {}

pub struct Demo {
    pub info: DemoInfo,
    pub players: Vec<DemoPlayer>,
    pub events: Vec<DemoEvent>,
    pub view_entity: u32,
    /// Per-frame entity snapshots, binary-packed:
    /// frames: [f32 time][u32 entityCount] then per entity
    /// [u32 num][u8 model][u8 frame][u8 skin][u8 effects][pad x3]
    /// [f32 origin3][f32 angles3]
    pub frame_times: Vec<f32>,
    /// entity count per frame (parallel to frame_times)
    pub frame_counts: Vec<u32>,
    /// packed entity numbers (frame_counts.sum() entries)
    pub ent_nums: Vec<u32>,
    /// packed per-entity metadata: model, frame, skin, effects (4 bytes each)
    pub ent_meta: Vec<u8>,
    /// static entities (svc_spawnstatic), stored once: nums, meta, data
    pub static_nums: Vec<u32>,
    pub static_meta: Vec<u8>,
    pub static_data: Vec<f32>,
    /// packed origins + angles (6 floats per entity)
    pub ent_data: Vec<f32>,
    /// per-frame client viewangles recorded in the demo block headers
    pub frame_viewangles: Vec<[f32; 3]>,
    pub warnings: Vec<String>,
    /// clientdata track (for the HUD): health, armor, weapon ammo per frame
    pub frame_health: Vec<i32>,
    pub frame_armor: Vec<i32>,
    pub frame_weaponframe: Vec<i32>,
    /// stats (svc_updatestat): a few common ones per frame
    pub frame_secrets: Vec<i32>,
    pub frame_monsters: Vec<i32>,
    pub entity_replay: bool,
}

struct MsgReader<'a> {
    d: &'a [u8],
    pos: usize,
    badread: bool,
}

impl<'a> MsgReader<'a> {
    fn new(d: &'a [u8]) -> Self {
        MsgReader { d, pos: 0, badread: false }
    }
    fn u8(&mut self) -> i32 {
        if self.pos < self.d.len() {
            let v = self.d[self.pos] as i32;
            self.pos += 1;
            v
        } else {
            self.badread = true;
            -1
        }
    }
    fn i8(&mut self) -> i32 {
        if self.pos < self.d.len() {
            let v = self.d[self.pos] as i8 as i32;
            self.pos += 1;
            v
        } else {
            self.badread = true;
            -1
        }
    }
    fn i16(&mut self) -> i32 {
        if self.pos + 2 <= self.d.len() {
            let v = i16::from_le_bytes([self.d[self.pos], self.d[self.pos + 1]]) as i32;
            self.pos += 2;
            v
        } else {
            self.badread = true;
            -1
        }
    }
    fn i32(&mut self) -> i32 {
        if self.pos + 4 <= self.d.len() {
            let v = i32::from_le_bytes([
                self.d[self.pos],
                self.d[self.pos + 1],
                self.d[self.pos + 2],
                self.d[self.pos + 3],
            ]);
            self.pos += 4;
            v
        } else {
            self.badread = true;
            -1
        }
    }
    fn f32(&mut self) -> f32 {
        f32::from_bits(self.i32() as u32)
    }
    fn coord(&mut self) -> f32 {
        self.i16() as f32 / 8.0
    }
    fn angle(&mut self) -> f32 {
        self.u8() as f32 * (360.0 / 256.0)
    }
    fn string(&mut self) -> String {
        let mut s = Vec::new();
        loop {
            if self.pos >= self.d.len() {
                self.badread = true;
                break;
            }
            let b = self.d[self.pos];
            self.pos += 1;
            if b == 0 {
                break;
            }
            s.push(b);
        }
        String::from_utf8_lossy(&s).into_owned()
    }
    fn skip(&mut self, n: usize) {
        for _ in 0..n {
            self.u8();
        }
    }
}

pub fn parse(data: &[u8]) -> RResult<Demo> {
    let mut warnings = Vec::new();
    if data.len() < 8 {
        return err("file too small to be a demo");
    }
    // text track line
    let nl = data
        .iter()
        .position(|&b| b == b'\n')
        .ok_or_else(|| crate::byte_reader::ReaderError("demo has no track header line".into()))?;
    let track: i32 = {
        let t = std::str::from_utf8(&data[..nl]).unwrap_or("").trim();
        t.parse().unwrap_or(0)
    };
    let mut pos = nl + 1;

    let mut info = DemoInfo {
        track,
        protocol: 0,
        maxclients: 0,
        gametype: 0,
        levelname: String::new(),
        models: Vec::new(),
        sounds: Vec::new(),
        duration: 0.0,
        num_frames: 0,
        num_blocks: 0,
    };

    let mut events: Vec<DemoEvent> = Vec::new();
    let mut players: Vec<DemoPlayer> = Vec::new();
    let mut ents: Vec<EntState> = Vec::new();
    let mut statics: Vec<EntState> = Vec::new();
    let mut view_entity: u32 = 0;
    let mut time: f32 = 0.0;
    let mut saw_time = false;
    let mut stats = [0i32; 32];
    let mut health = 0i32;
    let mut armor = 0i32;
    let mut weaponframe = 0i32;
    let mut saw_serverinfo = false;
    let mut entity_replay = true;
    let mut frame_viewangles: Vec<[f32; 3]> = Vec::new();
    let mut last_viewangles = [0.0f32; 3];

    // output frame buffers
    let mut frame_times: Vec<f32> = Vec::new();
    let mut frame_counts: Vec<u32> = Vec::new();
    let mut ent_nums: Vec<u32> = Vec::new();
    let mut ent_meta: Vec<u8> = Vec::new();
    let mut ent_data: Vec<f32> = Vec::new();
    let mut statics_dirty = true;
    let mut static_nums: Vec<u32> = Vec::new();
    let mut static_meta: Vec<u8> = Vec::new();
    let mut static_data: Vec<f32> = Vec::new();
    let mut frame_health: Vec<i32> = Vec::new();
    let mut frame_armor: Vec<i32> = Vec::new();
    let mut frame_weaponframe: Vec<i32> = Vec::new();
    let mut frame_secrets: Vec<i32> = Vec::new();
    let mut frame_monsters: Vec<i32> = Vec::new();

    let mut flush_statics = |statics: &Vec<EntState>,
                             static_nums: &mut Vec<u32>,
                             static_meta: &mut Vec<u8>,
                             static_data: &mut Vec<f32>,
                             dirty: &mut bool| {
        if !*dirty {
            return;
        }
        static_nums.clear();
        static_meta.clear();
        static_data.clear();
        for (i, e) in statics.iter().enumerate() {
            if !e.present || e.modelindex == 0 {
                continue;
            }
            static_nums.push(60000 + i as u32);
            static_meta.extend_from_slice(&[e.modelindex, e.frame, e.skin, e.effects]);
            static_data.extend_from_slice(&e.origin);
            static_data.extend_from_slice(&e.angles);
        }
        *dirty = false;
    };
    let flush_frame = |ents: &Vec<EntState>,
                        time: f32,
                        frame_times: &mut Vec<f32>,
                        frame_counts: &mut Vec<u32>,
                        ent_nums: &mut Vec<u32>,
                        ent_meta: &mut Vec<u8>,
                        ent_data: &mut Vec<f32>,
                        frame_health: &mut Vec<i32>,
                        frame_armor: &mut Vec<i32>,
                        frame_weaponframe: &mut Vec<i32>,
                        frame_secrets: &mut Vec<i32>,
                        frame_monsters: &mut Vec<i32>,
                        health: i32,
                        armor: i32,
                        weaponframe: i32,
                        stats: &[i32; 32]| {
        frame_times.push(time);
        let mut count = 0u32;
        for (num, e) in ents.iter().enumerate() {
            if !e.present || e.modelindex == 0 {
                continue;
            }
            count += 1;
            ent_nums.push(num as u32);
            ent_meta.extend_from_slice(&[e.modelindex, e.frame, e.skin, e.effects]);
            ent_data.extend_from_slice(&e.origin);
            ent_data.extend_from_slice(&e.angles);
        }
        frame_counts.push(count);
        frame_health.push(health);
        frame_armor.push(armor);
        frame_weaponframe.push(weaponframe);
        frame_secrets.push(stats[13]);
        frame_monsters.push(stats[14]);
    };

    while pos + 4 <= data.len() {
        let len = i32::from_le_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]);
        if len <= 0 || pos + 16 + len as usize > data.len() {
            warnings.push("demo ended with a partial block".into());
            break;
        }
        let viewangles = [
            f32::from_le_bytes([data[pos + 4], data[pos + 5], data[pos + 6], data[pos + 7]]),
            f32::from_le_bytes([data[pos + 8], data[pos + 9], data[pos + 10], data[pos + 11]]),
            f32::from_le_bytes([data[pos + 12], data[pos + 13], data[pos + 14], data[pos + 15]]),
        ];
        let msg = &data[pos + 16..pos + 16 + len as usize];
        pos += 16 + len as usize;
        info.num_blocks += 1;
        last_viewangles = viewangles;

        // When serverinfo appears in a block, everything before it is garbage
        // from a previous level; reset state like the client does.
        let mut m = MsgReader::new(msg);
        let mut block_time: Option<f32> = None;
        let mut block_has_update = false;

        loop {
            let cmd = m.u8();
            if cmd == -1 {
                break;
            }
            if m.badread {
                warnings.push("truncated message in block".into());
                break;
            }
            if cmd & 128 != 0 {
                // fast entity update
                block_has_update = true;
                let mut bits = (cmd & 127) as u32;
                if bits & U_MOREBITS != 0 {
                    bits |= (m.u8() as u32) << 8;
                }
                let num = if bits & U_LONGENTITY != 0 {
                    m.i16()
                } else {
                    m.u8()
                };
                if m.badread || num < 0 || num >= 65536 {
                    warnings.push("bad entity update in demo".into());
                    entity_replay = false;
                    m.badread = true;
                    break;
                }
                let num = num as usize;
                if ents.len() <= num {
                    ents.resize(num + 1, EntState::default());
                }
                let e = &mut ents[num];
                e.present = true;
                if bits & U_MODEL != 0 {
                    e.modelindex = m.u8().max(0) as u8;
                }
                if bits & U_FRAME != 0 {
                    e.frame = m.u8().max(0) as u8;
                }
                if bits & U_COLORMAP != 0 {
                    e.colormap = m.u8().max(0) as u8;
                }
                if bits & U_SKIN != 0 {
                    e.skin = m.u8().max(0) as u8;
                }
                if bits & U_EFFECTS != 0 {
                    e.effects = m.u8().max(0) as u8;
                }
                if bits & U_ORIGIN1 != 0 {
                    e.origin[0] = m.coord();
                }
                if bits & U_ANGLE1 != 0 {
                    e.angles[0] = m.angle();
                }
                if bits & U_ORIGIN2 != 0 {
                    e.origin[1] = m.coord();
                }
                if bits & U_ANGLE2 != 0 {
                    e.angles[1] = m.angle();
                }
                if bits & U_ORIGIN3 != 0 {
                    e.origin[2] = m.coord();
                }
                if bits & U_ANGLE3 != 0 {
                    e.angles[2] = m.angle();
                }
                continue;
            }
            match cmd as u8 {
                SVC_NOP => {}
                SVC_DISCONNECT => {
                    events.push(DemoEvent { time, kind: "disconnect".into(), text: String::new() });
                }
                SVC_UPDATESTAT => {
                    let s = m.u8();
                    let v = m.i32();
                    if (0..32).contains(&s) {
                        stats[s as usize] = v;
                    }
                }
                SVC_SETVIEW => {
                    view_entity = m.i16().max(0) as u32;
                }
                SVC_SOUND => {
                    let flags = m.u8() as u32;
                    if flags & SND_VOLUME != 0 {
                        m.u8();
                    }
                    if flags & SND_ATTENUATION != 0 {
                        m.u8();
                    }
                    m.i16(); // entity + channel
                    m.u8(); // sound number
                    m.coord();
                    m.coord();
                    m.coord();
                }
                SVC_TIME => {
                    block_time = Some(m.f32());
                    if saw_time {
                        // new frame boundary: flush the previous one
                        flush_statics(
                            &statics, &mut static_nums, &mut static_meta, &mut static_data,
                            &mut statics_dirty,
                        );
                        flush_frame(
                            &ents, time,
                            &mut frame_times, &mut frame_counts, &mut ent_nums,
                            &mut ent_meta, &mut ent_data,
                            &mut frame_health, &mut frame_armor, &mut frame_weaponframe,
                            &mut frame_secrets, &mut frame_monsters,
                            health, armor, weaponframe, &stats,
                        );
                        frame_viewangles.push(viewangles);
                    }
                    saw_time = true;
                    if let Some(t) = block_time {
                        time = t;
                        if t > info.duration {
                            info.duration = t;
                        }
                    }
                }
                SVC_PRINT => {
                    let s = m.string();
                    events.push(DemoEvent { time, kind: "print".into(), text: s });
                }
                SVC_STUFFTEXT => {
                    let s = m.string();
                    if !s.trim().is_empty() {
                        events.push(DemoEvent { time, kind: "cmd".into(), text: s });
                    }
                }
                SVC_SETANGLE => {
                    m.u8();
                    m.u8();
                    m.u8();
                }
                SVC_SERVERINFO => {
                    saw_serverinfo = true;
                    info.protocol = m.i32();
                    info.maxclients = m.u8().max(0) as u32;
                    info.gametype = m.u8().max(0) as u32;
                    info.levelname = m.string();
                    info.models.clear();
                    loop {
                        let s = m.string();
                        if s.is_empty() || m.badread {
                            break;
                        }
                        info.models.push(s);
                    }
                    info.sounds.clear();
                    loop {
                        let s = m.string();
                        if s.is_empty() || m.badread {
                            break;
                        }
                        info.sounds.push(s);
                    }
                    // reset world state for the new level
                    ents.clear();
                    statics.clear();
                    players.clear();
                    saw_time = false;
                    time = 0.0;
                    events.push(DemoEvent {
                        time: 0.0,
                        kind: "map".into(),
                        text: format!(
                            "{} — {}",
                            info.levelname,
                            info.models.first().cloned().unwrap_or_default()
                        ),
                    });
                }
                SVC_LIGHTSTYLE => {
                    m.u8();
                    m.string();
                }
                SVC_UPDATENAME => {
                    let slot = m.u8().max(0) as usize;
                    let name = m.string();
                    while players.len() <= slot {
                        players.push(DemoPlayer {
                            name: String::new(),
                            frags: 0,
                            colors: 0,
                            shirt: 0,
                            pants: 0,
                        });
                    }
                    players[slot].name = name;
                }
                SVC_UPDATEFRAGS => {
                    let slot = m.u8().max(0) as usize;
                    let frags = m.i16();
                    while players.len() <= slot {
                        players.push(DemoPlayer {
                            name: String::new(),
                            frags: 0,
                            colors: 0,
                            shirt: 0,
                            pants: 0,
                        });
                    }
                    players[slot].frags = frags;
                }
                SVC_CLIENTDATA => {
                    let bits = m.i16() as u32;
                    if bits & SU_VIEWHEIGHT != 0 {
                        m.i8();
                    }
                    if bits & SU_IDEALPITCH != 0 {
                        m.i8();
                    }
                    for b in [SU_PUNCH1, SU_PUNCH2, SU_PUNCH3] {
                        if bits & b != 0 {
                            m.i8();
                        }
                    }
                    for b in [SU_VELOCITY1, SU_VELOCITY2, SU_VELOCITY3] {
                        if bits & b != 0 {
                            m.i8();
                        }
                    }
                    if bits & SU_ITEMS != 0 {
                        m.i32();
                    }
                    if bits & SU_WEAPONFRAME != 0 {
                        weaponframe = m.u8();
                    }
                    if bits & SU_ARMOR != 0 {
                        armor = m.u8();
                    }
                    if bits & SU_WEAPON != 0 {
                        m.u8();
                    }
                    health = m.i16();
                    m.u8(); // current ammo
                    m.u8(); // shells
                    m.u8(); // nails
                    m.u8(); // rockets
                    m.u8(); // cells
                    m.u8(); // active weapon
                }
                SVC_STOPSOUND => {
                    m.i16();
                }
                SVC_UPDATECOLORS => {
                    let slot = m.u8().max(0) as usize;
                    let colors = m.u8().max(0) as u32;
                    while players.len() <= slot {
                        players.push(DemoPlayer {
                            name: String::new(),
                            frags: 0,
                            colors: 0,
                            shirt: 0,
                            pants: 0,
                        });
                    }
                    players[slot].colors = colors;
                    players[slot].shirt = colors >> 4;
                    players[slot].pants = colors & 0x0f;
                }
                SVC_PARTICLE => {
                    m.coord();
                    m.coord();
                    m.coord();
                    let count = m.u8().max(0) as usize;
                    for _ in 0..(count * 3) {
                        m.coord();
                    }
                }
                SVC_DAMAGE => {
                    m.u8();
                    m.u8();
                    m.u8();
                    m.u8();
                    m.u8();
                }
                SVC_SPAWNSTATIC => {
                    let mi = m.u8().max(0) as u8;
                    let fr = m.u8().max(0) as u8;
                    let _cm = m.u8();
                    let sk = m.u8().max(0) as u8;
                    let mut e = EntState {
                        present: true,
                        modelindex: mi,
                        frame: fr,
                        skin: sk,
                        ..Default::default()
                    };
                    for k in 0..3 {
                        e.origin[k] = m.coord();
                        e.angles[k] = m.angle();
                    }
                    statics.push(e);
                    statics_dirty = true;
                }
                SVC_SPAWNBASELINE => {
                    let num = m.i16();
                    if m.badread || num < 0 || num >= 65536 {
                        break;
                    }
                    let num = num as usize;
                    if ents.len() <= num {
                        ents.resize(num + 1, EntState::default());
                    }
                    let mi = m.u8().max(0) as u8;
                    let fr = m.u8().max(0) as u8;
                    let cm = m.u8().max(0) as u8;
                    let sk = m.u8().max(0) as u8;
                    let e = &mut ents[num];
                    e.present = true;
                    e.modelindex = mi;
                    e.frame = fr;
                    e.colormap = cm;
                    e.skin = sk;
                    for k in 0..3 {
                        e.origin[k] = m.coord();
                        e.angles[k] = m.angle();
                    }
                }
                SVC_TEMPENTITY => {
                    let t = m.u8().max(0) as u8;
                    match t {
                        // 3-coord effects
                        0..=4 | 7 | 8 | 10 | 11 => {
                            m.coord();
                            m.coord();
                            m.coord();
                        }
                        // beams: entity + start + end
                        5 | 6 | 9 | 13 => {
                            m.i16();
                            for _ in 0..6 {
                                m.coord();
                            }
                        }
                        // color-mapped explosion
                        12 => {
                            m.coord();
                            m.coord();
                            m.coord();
                            m.u8();
                            m.u8();
                        }
                        other => {
                            warnings.push(format!("unknown temp entity {other}, stopping entity replay"));
                            entity_replay = false;
                            m.badread = true;
                        }
                    }
                }
                SVC_SETPAUSE => {
                    m.u8();
                }
                SVC_SIGNONNUM => {
                    m.u8();
                }
                SVC_CENTERPRINT => {
                    let s = m.string();
                    events.push(DemoEvent { time, kind: "centerprint".into(), text: s });
                }
                SVC_KILLEDMONSTER => {
                    stats[14] += 1;
                }
                SVC_FOUNDSECRET => {
                    stats[13] += 1;
                }
                SVC_SPAWNSTATICSOUND => {
                    m.coord();
                    m.coord();
                    m.coord();
                    m.u8();
                    m.u8();
                    m.u8();
                }
                SVC_INTERMISSION => {
                    events.push(DemoEvent { time, kind: "intermission".into(), text: String::new() });
                }
                SVC_FINALE => {
                    let s = m.string();
                    events.push(DemoEvent { time, kind: "finale".into(), text: s });
                }
                SVC_CDTRACK => {
                    m.u8();
                    m.u8();
                }
                SVC_SELLSCREEN | SVC_CUTSCENE => {}
                other => {
                    warnings.push(format!(
                        "unknown message {other} at time {time:.1}; stopping entity replay (old-format demo?)"
                    ));
                    entity_replay = false;
                    m.badread = true;
                }
            }
            if m.badread {
                break;
            }
        }
        let _ = block_has_update;
    }

    if saw_time {
        flush_statics(
            &statics, &mut static_nums, &mut static_meta, &mut static_data,
            &mut statics_dirty,
        );
        flush_frame(
            &ents, time,
            &mut frame_times, &mut frame_counts, &mut ent_nums,
            &mut ent_meta, &mut ent_data,
            &mut frame_health, &mut frame_armor, &mut frame_weaponframe,
            &mut frame_secrets, &mut frame_monsters,
            health, armor, weaponframe, &stats,
        );
        frame_viewangles.push(last_viewangles);
    }
    info.num_frames = frame_times.len() as u32;

    if !saw_serverinfo {
        warnings.push("no serverinfo found; not a Quake demo?".into());
    }
    if !entity_replay {
        warnings.push(
            "entity replay disabled for this demo (unsupported/ancient message format); metadata, log and scoreboard are still available".into(),
        );
    }

    Ok(Demo {
        info,
        players,
        events,
        view_entity,
        frame_times,
        frame_counts,
        ent_nums,
        ent_meta,
        ent_data,
        static_nums,
        static_meta,
        static_data,
        frame_viewangles,
        frame_health,
        frame_armor,
        frame_weaponframe,
        frame_secrets,
        frame_monsters,
        warnings,
        entity_replay,
    })
}
