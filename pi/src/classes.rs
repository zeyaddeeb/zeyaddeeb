use crate::rng::Rng;

pub struct Class {
    pub name: &'static str,
    pub mask: u32,
    pub value: u32,
}

const fn class(name: &'static str, mask: u32, value: u32) -> Class {
    Class { name, mask, value }
}

pub const CLASSES: &[Class] = &[
    class("pc-relative", 0x1f00_0000, 0x1000_0000),
    class("add immediate", 0x1f80_0000, 0x1100_0000),
    class("logic immediate", 0x1f80_0000, 0x1200_0000),
    class("move wide", 0x1f80_0000, 0x1280_0000),
    class("bitfield", 0x1f80_0000, 0x1300_0000),
    class("extract", 0x1f80_0000, 0x1380_0000),
    class("branch", 0x7c00_0000, 0x1400_0000),
    class("compare branch", 0x7e00_0000, 0x3400_0000),
    class("test branch", 0x7e00_0000, 0x3600_0000),
    class("conditional branch", 0xff00_0010, 0x5400_0000),
    class("exception", 0xff00_0000, 0xd400_0000),
    class("hint", 0xffff_f01f, 0xd503_201f),
    class("barrier", 0xffff_f01f, 0xd503_301f),
    class("pstate", 0xfff8_f01f, 0xd500_401f),
    class("system", 0xffc0_0000, 0xd500_0000),
    class("register branch", 0xfe00_0000, 0xd600_0000),
    class("exclusive", 0x3f00_0000, 0x0800_0000),
    class("literal", 0x3f00_0000, 0x1800_0000),
    class("pair", 0x3e00_0000, 0x2800_0000),
    class("single", 0x3f00_0000, 0x3800_0000),
    class("single unsigned", 0x3f00_0000, 0x3900_0000),
    class("logic shifted", 0x1f00_0000, 0x0a00_0000),
    class("add shifted", 0x1f20_0000, 0x0b00_0000),
    class("add extended", 0x1f20_0000, 0x0b20_0000),
    class("carry", 0x1fe0_0000, 0x1a00_0000),
    class("conditional compare", 0x1fe0_0000, 0x1a40_0000),
    class("conditional select", 0x1fe0_0000, 0x1a80_0000),
    class("data one/two source", 0x1fe0_0000, 0x1ac0_0000),
    class("data three source", 0x1f00_0000, 0x1b00_0000),
];

pub fn sample(rng: &mut Rng, class: &Class) -> u32 {
    (rng.word() & !class.mask) | class.value
}

pub fn words(rng: &mut Rng, per_class: usize, random: usize) -> Vec<(&'static str, u32)> {
    let mut out = Vec::with_capacity(CLASSES.len() * per_class + random);
    for class in CLASSES {
        for _ in 0..per_class {
            out.push((class.name, sample(rng, class)));
        }
    }
    for _ in 0..random {
        out.push(("random", rng.word()));
    }
    out
}
