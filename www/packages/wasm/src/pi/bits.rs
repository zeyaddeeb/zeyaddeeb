pub const N: u8 = 8;
pub const Z: u8 = 4;
pub const C: u8 = 2;
pub const V: u8 = 1;

pub fn ones(n: u32) -> u64 {
    if n >= 64 {
        u64::MAX
    } else {
        (1u64 << n) - 1
    }
}

pub fn field(word: u32, low: u32, len: u32) -> u32 {
    (word >> low) & (ones(len) as u32)
}

pub fn bit(word: u32, at: u32) -> bool {
    (word >> at) & 1 == 1
}

pub fn sign_extend(value: u64, bits: u32) -> i64 {
    let shift = 64 - bits;
    ((value << shift) as i64) >> shift
}

pub fn width(sf: bool) -> u32 {
    if sf {
        64
    } else {
        32
    }
}

pub fn truncate(value: u64, sf: bool) -> u64 {
    if sf {
        value
    } else {
        value & 0xffff_ffff
    }
}

pub fn ror(value: u64, amount: u32, size: u32) -> u64 {
    let mask = ones(size);
    let value = value & mask;
    let amount = amount % size;
    if amount == 0 {
        value
    } else {
        ((value >> amount) | (value << (size - amount))) & mask
    }
}

pub fn replicate(value: u64, esize: u32, size: u32) -> u64 {
    let mut out = 0u64;
    let mut at = 0;
    while at < size {
        out |= value << at;
        at += esize;
    }
    out
}

pub fn bit_masks(n: bool, imms: u32, immr: u32, immediate: bool, size: u32) -> Option<(u64, u64)> {
    let combined = ((n as u32) << 6) | (!imms & 0x3f);
    if combined == 0 {
        return None;
    }
    let len = 31 - combined.leading_zeros();
    if len < 1 {
        return None;
    }
    let levels = ones(len) as u32;
    if immediate && (imms & levels) == levels {
        return None;
    }
    let esize = 1u32 << len;
    if esize > size {
        return None;
    }
    let s = imms & levels;
    let r = immr & levels;
    let d = s.wrapping_sub(r) & levels;
    let welem = ones(s + 1);
    let telem = ones(d + 1);
    let wmask = replicate(ror(welem, r, esize), esize, size);
    let tmask = replicate(telem, esize, size);
    Some((wmask, tmask))
}

pub fn add_with_carry(x: u64, y: u64, carry: bool, sf: bool) -> (u64, u8) {
    if sf {
        let (partial, c1) = x.overflowing_add(y);
        let (result, c2) = partial.overflowing_add(carry as u64);
        let overflow = ((x ^ result) & (y ^ result)) >> 63 == 1;
        (
            result,
            flags(result >> 63 == 1, result == 0, c1 || c2, overflow),
        )
    } else {
        let x = x & 0xffff_ffff;
        let y = y & 0xffff_ffff;
        let sum = x + y + carry as u64;
        let result = sum & 0xffff_ffff;
        let overflow = ((x ^ result) & (y ^ result)) >> 31 & 1 == 1;
        (
            result,
            flags(result >> 31 == 1, result == 0, sum >> 32 != 0, overflow),
        )
    }
}

pub fn flags(n: bool, z: bool, c: bool, v: bool) -> u8 {
    (n as u8) << 3 | (z as u8) << 2 | (c as u8) << 1 | v as u8
}

pub fn logic_flags(result: u64, sf: bool) -> u8 {
    let top = if sf { 63 } else { 31 };
    flags(result >> top & 1 == 1, result == 0, false, false)
}

pub fn condition_holds(cond: u8, nzcv: u8) -> bool {
    let n = nzcv & N != 0;
    let z = nzcv & Z != 0;
    let c = nzcv & C != 0;
    let v = nzcv & V != 0;
    let base = match cond >> 1 {
        0 => z,
        1 => c,
        2 => n,
        3 => v,
        4 => c && !z,
        5 => n == v,
        6 => n == v && !z,
        _ => true,
    };
    if cond & 1 == 1 && cond != 15 {
        !base
    } else {
        base
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shift {
    Lsl,
    Lsr,
    Asr,
    Ror,
}

impl Shift {
    pub fn from_bits(bits: u32) -> Shift {
        match bits & 3 {
            0 => Shift::Lsl,
            1 => Shift::Lsr,
            2 => Shift::Asr,
            _ => Shift::Ror,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Shift::Lsl => "lsl",
            Shift::Lsr => "lsr",
            Shift::Asr => "asr",
            Shift::Ror => "ror",
        }
    }

    pub fn apply(self, value: u64, amount: u32, sf: bool) -> u64 {
        let size = width(sf);
        let value = truncate(value, sf);
        let amount = amount % size;
        match self {
            Shift::Lsl => truncate(value << amount, sf),
            Shift::Lsr => value >> amount,
            Shift::Asr => truncate((sign_extend(value, size) >> amount) as u64, sf),
            Shift::Ror => ror(value, amount, size),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Extend {
    Uxtb,
    Uxth,
    Uxtw,
    Uxtx,
    Sxtb,
    Sxth,
    Sxtw,
    Sxtx,
}

impl Extend {
    pub fn from_bits(bits: u32) -> Extend {
        match bits & 7 {
            0 => Extend::Uxtb,
            1 => Extend::Uxth,
            2 => Extend::Uxtw,
            3 => Extend::Uxtx,
            4 => Extend::Sxtb,
            5 => Extend::Sxth,
            6 => Extend::Sxtw,
            _ => Extend::Sxtx,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Extend::Uxtb => "uxtb",
            Extend::Uxth => "uxth",
            Extend::Uxtw => "uxtw",
            Extend::Uxtx => "uxtx",
            Extend::Sxtb => "sxtb",
            Extend::Sxth => "sxth",
            Extend::Sxtw => "sxtw",
            Extend::Sxtx => "sxtx",
        }
    }

    pub fn is_64(self) -> bool {
        matches!(self, Extend::Uxtx | Extend::Sxtx)
    }

    pub fn apply(self, value: u64, shift: u32, sf: bool) -> u64 {
        let extended = match self {
            Extend::Uxtb => value & 0xff,
            Extend::Uxth => value & 0xffff,
            Extend::Uxtw => value & 0xffff_ffff,
            Extend::Uxtx => value,
            Extend::Sxtb => sign_extend(value & 0xff, 8) as u64,
            Extend::Sxth => sign_extend(value & 0xffff, 16) as u64,
            Extend::Sxtw => sign_extend(value & 0xffff_ffff, 32) as u64,
            Extend::Sxtx => value,
        };
        truncate(extended << shift, sf)
    }
}

pub const CONDITIONS: [&str; 16] = [
    "eq", "ne", "hs", "lo", "mi", "pl", "vs", "vc", "hi", "ls", "ge", "lt", "gt", "le", "al", "nv",
];
