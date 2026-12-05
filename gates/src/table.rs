use serde::{Deserialize, Serialize};
use std::fmt;

pub const MAX_INPUTS: u8 = 6;

const VAR_MASK: [u64; 6] = [
    0xAAAA_AAAA_AAAA_AAAA,
    0xCCCC_CCCC_CCCC_CCCC,
    0xF0F0_F0F0_F0F0_F0F0,
    0xFF00_FF00_FF00_FF00,
    0xFFFF_0000_FFFF_0000,
    0xFFFF_FFFF_0000_0000,
];

#[inline]
fn flip_input(bits: u64, index: u8) -> u64 {
    let m = VAR_MASK[index as usize];
    let shift = 1u32 << index;

    ((bits & m) >> shift) | ((bits & !m) << shift)
}

#[inline]
fn swap_inputs(bits: u64, i: u8, j: u8) -> u64 {
    if i == j {
        return bits;
    }

    let (lo, hi) = if i < j { (i, j) } else { (j, i) };
    let shift = (1u32 << hi) - (1u32 << lo);
    let m10 = VAR_MASK[lo as usize] & !VAR_MASK[hi as usize];
    let delta = ((bits >> shift) ^ bits) & m10;

    bits ^ delta ^ (delta << shift)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Table {
    pub inputs: u8,
    pub bits: u64,
}

impl Table {
    pub fn new(inputs: u8, bits: u64) -> Self {
        assert!(inputs <= MAX_INPUTS, "at most {MAX_INPUTS} inputs");

        Table {
            inputs,
            bits: bits & mask(inputs),
        }
    }

    pub fn from_fn(inputs: u8, f: impl Fn(u32) -> bool) -> Self {
        let bits = (0..1u32 << inputs)
            .filter(|&row| f(row))
            .fold(0u64, |bits, row| bits | 1 << row);

        Table::new(inputs, bits)
    }

    pub fn input(inputs: u8, index: u8) -> Self {
        assert!(inputs <= MAX_INPUTS, "at most {MAX_INPUTS} inputs");
        assert!(index < inputs, "input {index} out of range");

        Table::new(inputs, VAR_MASK[index as usize])
    }

    pub fn rows(&self) -> u32 {
        1 << self.inputs
    }

    pub fn get(&self, row: u32) -> bool {
        self.bits >> row & 1 == 1
    }

    pub fn not(&self) -> Self {
        Table::new(self.inputs, !self.bits)
    }

    pub fn ones(&self) -> u32 {
        self.bits.count_ones()
    }

    pub fn free(&self) -> Option<Free> {
        if self.bits == 0 {
            return Some(Free::Constant(false));
        }

        if self.bits == mask(self.inputs) {
            return Some(Free::Constant(true));
        }

        (0..self.inputs).find_map(|index| {
            let input = Table::input(self.inputs, index);

            if *self == input {
                Some(Free::Input {
                    index,
                    negated: false,
                })
            } else if *self == input.not() {
                Some(Free::Input {
                    index,
                    negated: true,
                })
            } else {
                None
            }
        })
    }

    pub fn depends_on(&self, index: u8) -> bool {
        if index >= self.inputs {
            return false;
        }

        let m = VAR_MASK[index as usize] & mask(self.inputs);
        let shift = 1u32 << index;

        ((self.bits & !m) << shift) != (self.bits & m)
    }

    pub fn support(&self) -> u8 {
        (0..self.inputs).filter(|&i| self.depends_on(i)).count() as u8
    }

    pub fn essential(&self) -> Self {
        let deps: Vec<u8> = (0..self.inputs)
            .filter(|&index| self.depends_on(index))
            .collect();

        if deps.len() == self.inputs as usize {
            return *self;
        }

        Table::from_fn(deps.len() as u8, |row| {
            let full = deps
                .iter()
                .enumerate()
                .fold(0u32, |full, (to, &from)| full | ((row >> to & 1) << from));

            self.get(full)
        })
    }

    pub fn swap(&self, i: u8, j: u8) -> Self {
        assert!(i < self.inputs && j < self.inputs, "input out of range");

        Table {
            inputs: self.inputs,
            bits: swap_inputs(self.bits, i, j),
        }
    }

    pub fn symmetric_pairs(&self) -> Vec<(usize, usize)> {
        let mut pairs = Vec::new();

        for i in 0..self.inputs {
            if !self.depends_on(i) {
                continue;
            }

            for j in i + 1..self.inputs {
                if self.depends_on(j) && self.swap(i, j) == *self {
                    pairs.push((i as usize, j as usize));
                }
            }
        }

        pairs
    }

    pub fn adjacent_symmetric_pairs(&self) -> Vec<(usize, usize)> {
        let mut pairs = Vec::new();
        let mut seen = [false; MAX_INPUTS as usize];

        for i in 0..self.inputs {
            if seen[i as usize] || !self.depends_on(i) {
                continue;
            }

            let mut prev = i;
            seen[i as usize] = true;

            for j in i + 1..self.inputs {
                if !seen[j as usize] && self.depends_on(j) && self.swap(i, j) == *self {
                    pairs.push((prev as usize, j as usize));
                    seen[j as usize] = true;
                    prev = j;
                }
            }
        }

        pairs
    }

    pub fn automorphisms(&self) -> Vec<[u8; MAX_INPUTS as usize]> {
        let n = self.inputs as usize;
        let mut found = Vec::new();
        let mut c = [0usize; MAX_INPUTS as usize];
        let mut perm = [0u8, 1, 2, 3, 4, 5];
        let mut cur = self.bits;

        found.push(perm);

        let mut i = 0usize;
        while i < n {
            if c[i] < i {
                let a = if i.is_multiple_of(2) { 0 } else { c[i] };

                cur = swap_inputs(cur, a as u8, i as u8);
                perm.swap(a, i);

                if cur == self.bits {
                    found.push(perm);
                }

                c[i] += 1;
                i = 0;
            } else {
                c[i] = 0;
                i += 1;
            }
        }

        found
    }

    pub fn gate0_orbit_blocked(&self) -> Vec<(usize, usize)> {
        if self.inputs < 2 {
            return Vec::new();
        }

        let auts = self.automorphisms();

        if auts.len() <= 1 {
            return Vec::new();
        }

        let n = self.inputs as usize;
        let mut blocked = Vec::new();

        for a in 0..n {
            for b in a + 1..n {
                let smaller = auts.iter().any(|perm| {
                    let pa = perm[a] as usize;
                    let pb = perm[b] as usize;
                    let (x, y) = if pa < pb { (pa, pb) } else { (pb, pa) };

                    (y, x) < (b, a)
                });

                if smaller {
                    blocked.push((a, b));
                }
            }
        }

        blocked
    }

    pub fn complement_symmetric(&self) -> bool {
        if self.inputs == 0 {
            return true;
        }

        let m = mask(self.inputs);
        let flipped = self.bits.reverse_bits() >> (64 - self.rows());

        flipped == self.bits || flipped == (!self.bits & m)
    }

    pub fn transform(&self, order: &[u8], flips: u32, negate: bool) -> Self {
        Table::from_fn(self.inputs, |row| {
            let source = order.iter().enumerate().fold(0u32, |source, (to, &from)| {
                source | ((row >> to & 1) ^ (flips >> to & 1)) << from
            });

            self.get(source) ^ negate
        })
    }

    pub fn npn(&self) -> Self {
        if self.inputs == 0 {
            return Table::new(0, 0);
        }

        let n = self.inputs as usize;
        let m = mask(self.inputs);
        let flips = 1u32 << self.inputs;
        let mut best = self.bits.min(!self.bits & m);

        let check_flips = |base: u64, best: &mut u64| {
            let mut flipped = base;
            let mut local = flipped.min(!flipped & m);

            for step in 1..flips {
                flipped = flip_input(flipped, step.trailing_zeros() as u8);

                let candidate = flipped.min(!flipped & m);

                if candidate < local {
                    local = candidate;
                }
            }

            if local < *best {
                *best = local;
            }
        };

        let mut c = [0usize; MAX_INPUTS as usize];
        let mut cur = self.bits;

        check_flips(cur, &mut best);

        let mut i = 0usize;
        while i < n {
            if c[i] < i {
                let a = if i.is_multiple_of(2) { 0 } else { c[i] };

                cur = swap_inputs(cur, a as u8, i as u8);
                check_flips(cur, &mut best);

                c[i] += 1;
                i = 0;
            } else {
                c[i] = 0;
                i += 1;
            }
        }

        Table {
            inputs: self.inputs,
            bits: best,
        }
    }

    pub fn restrict(&self, index: u8, value: bool) -> Self {
        assert!(index < self.inputs, "input {index} out of range");

        let low = (1u32 << index) - 1;

        Table::from_fn(self.inputs - 1, |row| {
            let full = (row & low) | (u32::from(value) << index) | ((row & !low) << 1);

            self.get(full)
        })
    }

    pub fn hex(&self) -> String {
        let width = (self.rows() as usize).div_ceil(4);

        format!("{:0width$x}", self.bits, width = width)
    }
}

impl fmt::Display for Table {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}", self.inputs, self.hex())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Free {
    Constant(bool),
    Input { index: u8, negated: bool },
}

pub fn mask(inputs: u8) -> u64 {
    if inputs >= 6 {
        u64::MAX
    } else {
        (1u64 << (1u32 << inputs)) - 1
    }
}

pub fn permutations(n: u8) -> Vec<Vec<u8>> {
    let mut all = vec![Vec::new()];

    for next in 0..n {
        all = all
            .into_iter()
            .flat_map(|order: Vec<u8>| {
                (0..=order.len()).map(move |at| {
                    let mut grown = order.clone();

                    grown.insert(at, next);
                    grown
                })
            })
            .collect();
    }

    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inputs_read_their_own_bit() {
        let x1 = Table::input(3, 1);

        assert_eq!(x1.bits, 0b1100_1100);
        assert_eq!(
            x1.free(),
            Some(Free::Input {
                index: 1,
                negated: false
            })
        );
        assert_eq!(
            x1.not().free(),
            Some(Free::Input {
                index: 1,
                negated: true
            })
        );
    }

    #[test]
    fn constants_and_masks() {
        assert_eq!(Table::new(2, u64::MAX).bits, 0xf);
        assert_eq!(Table::new(2, 0xf).free(), Some(Free::Constant(true)));
        assert_eq!(Table::new(6, u64::MAX).ones(), 64);
    }

    #[test]
    fn permutations_count_factorials() {
        assert_eq!(permutations(4).len(), 24);
        assert_eq!(permutations(5).len(), 120);
    }

    #[test]
    fn npn_merges_and_with_its_relatives() {
        let and = Table::from_fn(2, |row| row == 3);
        let nor = Table::from_fn(2, |row| row == 0);
        let or = Table::from_fn(2, |row| row != 0);
        let xor = Table::from_fn(2, |row| row == 1 || row == 2);

        assert_eq!(and.npn(), nor.npn());
        assert_eq!(and.npn(), or.npn());
        assert_ne!(and.npn(), xor.npn());
    }

    #[test]
    fn restriction_fixes_one_input() {
        let majority = Table::from_fn(3, |row| row.count_ones() >= 2);

        assert_eq!(
            majority.restrict(1, false),
            Table::from_fn(2, |row| row == 3)
        );
        assert_eq!(
            majority.restrict(1, true),
            Table::from_fn(2, |row| row != 0)
        );

        let mod3 = Table::from_fn(5, |row| row.count_ones() % 3 == 0);

        for index in 0..5 {
            assert_eq!(
                mod3.restrict(index, true),
                Table::from_fn(4, |row| (row.count_ones() + 1) % 3 == 0)
            );
        }
    }

    #[test]
    fn support_ignores_dummy_inputs() {
        let x0_and_x2 = Table::from_fn(3, |row| row & 0b101 == 0b101);

        assert_eq!(x0_and_x2.support(), 2);
        assert!(!x0_and_x2.depends_on(1));
        assert_eq!(x0_and_x2.essential(), Table::from_fn(2, |row| row == 3));

        let product6 = Table::from_fn(6, |row| ((row & 7) * (row >> 3)) >> 2 & 1 == 1);
        assert_eq!(product6.restrict(0, false).essential().inputs, 4);
        assert_eq!(product6.restrict(3, false).essential().inputs, 4);
    }

    #[test]
    fn symmetric_pairs_finds_transpositions() {
        let mod3 = Table::from_fn(4, |row| row.count_ones() % 3 == 0);
        assert_eq!(mod3.symmetric_pairs().len(), 6);
        assert_eq!(
            mod3.adjacent_symmetric_pairs(),
            vec![(0, 1), (1, 2), (2, 3)]
        );

        let x0_and_x1 = Table::from_fn(3, |row| row & 0b011 == 0b011);
        assert_eq!(x0_and_x1.symmetric_pairs(), vec![(0, 1)]);
        assert_eq!(x0_and_x1.adjacent_symmetric_pairs(), vec![(0, 1)]);
    }

    #[test]
    fn fast_npn_matches_exhaustive_transform() {
        let brute = |table: Table| {
            let orders = permutations(table.inputs);
            let mut best = table;
            for order in &orders {
                for flips in 0..1u32 << table.inputs {
                    for negate in [false, true] {
                        let cand = table.transform(order, flips, negate);
                        if cand.bits < best.bits {
                            best = cand;
                        }
                    }
                }
            }
            best
        };

        for sample in [
            Table::new(2, 0b0110),
            Table::new(3, 0xca),
            Table::new(4, 0x6996),
            Table::new(4, 0x17e8),
            Table::from_fn(5, |row| row.count_ones() % 3 == 0),
            Table::from_fn(5, |row| {
                [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31].contains(&row)
            }),
        ] {
            assert_eq!(sample.npn(), brute(sample), "{sample}");
        }
    }

    #[test]
    fn automorphisms_and_complement_symmetry_capture_non_transposition_structure() {
        let edges: [(u32, u32); 6] = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)];
        let edge = |row: u32, a: u32, b: u32| {
            let at = edges
                .iter()
                .position(|&(x, y)| (x, y) == (a.min(b), a.max(b)))
                .unwrap();
            row >> at & 1 == 1
        };
        let triangle = Table::from_fn(6, |row| {
            [(0, 1, 2), (0, 1, 3), (0, 2, 3), (1, 2, 3)]
                .iter()
                .any(|&(a, b, c)| edge(row, a, b) && edge(row, b, c) && edge(row, a, c))
        });

        assert!(triangle.symmetric_pairs().is_empty());
        assert_eq!(triangle.automorphisms().len(), 24);
        assert_eq!(triangle.gate0_orbit_blocked().len(), 13);

        let mod3_6 = Table::from_fn(6, |row| row.count_ones() % 3 == 0);
        let mod3_5 = Table::from_fn(5, |row| row.count_ones() % 3 == 0);
        let maj5 = Table::from_fn(5, |row| row.count_ones() >= 3);

        assert!(mod3_6.complement_symmetric());
        assert!(!mod3_5.complement_symmetric());
        assert!(maj5.complement_symmetric());
    }
}
