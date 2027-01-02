pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed ^ 0x9e37_79b9_7f4a_7c15)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    pub fn below(&mut self, n: u64) -> u64 {
        self.next_u64() % n
    }

    pub fn word(&mut self) -> u32 {
        self.next_u64() as u32
    }

    pub fn value(&mut self) -> u64 {
        match self.below(8) {
            0 => [0, 1, u64::MAX, 0x7fff_ffff_ffff_ffff, 0x8000_0000_0000_0000]
                [self.below(5) as usize],
            1 => [0x7fff_ffff, 0x8000_0000, 0xffff_ffff, 0x1_0000_0000][self.below(4) as usize],
            2 => self.below(256),
            3 => (self.below(256) as i64 - 128) as u64,
            4 => self.next_u64() & 0xffff_ffff,
            _ => self.next_u64(),
        }
    }
}
