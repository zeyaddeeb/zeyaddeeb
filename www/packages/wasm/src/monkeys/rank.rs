use super::census::{catalog, totals, Leaf, Tally, Totals, Visitor};
use super::count::{profile, Counter, Profile};
use super::decide::{Proof, Verdict};
use super::line::{length, Key, Line};
use std::cmp::Ordering;
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Core {
    pub lines: Vec<Line>,
    pub length: usize,
    pub proof: Option<Proof>,
}

#[derive(Default)]
pub struct Cores {
    pub tally: Tally,
    pub cores: Vec<Core>,
}

impl Visitor for Cores {
    fn leaf(&mut self, leaf: &Leaf) {
        self.tally.leaf(leaf);
        if leaf.verdict == Verdict::Satisfactory {
            self.cores.push(Core {
                lines: leaf.lines.to_vec(),
                length: length(leaf.lines),
                proof: leaf.proof,
            });
        }
    }

    fn merge(mut self, other: Self) -> Self {
        self.tally = self.tally.merge(other.tally);
        self.cores.extend(other.cores);
        self
    }
}

pub struct Index {
    pub lmax: usize,
    pub counter: Counter,
    pub cores: Vec<Core>,
    pub totals: Vec<Totals>,
    pub before: Vec<i128>,
    pub catalog: Vec<Line>,
    digits: Vec<Vec<u8>>,
}

pub struct Level {
    extra: Vec<Vec<i128>>,
    blocked: HashMap<(Key, usize), i128>,
    own: HashMap<Line, i128>,
}

impl Level {
    pub fn count(&self, y: &Line) -> i128 {
        let c = y.key().cost();
        let l = y.width();
        let extra = self
            .extra
            .get(c)
            .and_then(|row| row.get(l))
            .copied()
            .unwrap_or(0);
        let blocked = self.blocked.get(&(y.key(), l)).copied().unwrap_or(0);
        extra - blocked + self.own.get(y).copied().unwrap_or(0)
    }
}

impl Index {
    pub fn new(lmax: usize, found: Cores) -> Index {
        let counter = Counter::new(lmax);
        let totals = totals(&found.tally, &counter);
        let mut before = vec![0i128; lmax + 2];
        for l in 1..=lmax {
            before[l + 1] = before[l] + totals[l].satisfactory;
        }
        let catalog = catalog(lmax);
        let digits = catalog.iter().map(Line::digits).collect();
        Index {
            lmax,
            counter,
            cores: found.cores,
            totals,
            before,
            catalog,
            digits,
        }
    }

    pub fn level(&self, prefix: &[Line], total: usize) -> Level {
        let used = length(prefix);
        let mut groups: HashMap<(Profile, usize, usize), i128> = HashMap::new();
        let mut blocked: HashMap<(Key, Profile, usize, usize), i128> = HashMap::new();
        let mut own: HashMap<Line, i128> = HashMap::new();
        for core in &self.cores {
            let mut extra_keys: Vec<Key> = Vec::new();
            let mut placed = 0usize;
            let mut placed_len = 0usize;
            let mut fits = true;
            for x in prefix {
                match core.lines.iter().find(|l| l.key() == x.key()) {
                    Some(l) if l == x => {
                        placed += 1;
                        placed_len += x.width();
                    }
                    Some(_) => {
                        fits = false;
                        break;
                    }
                    None => extra_keys.push(x.key()),
                }
            }
            if !fits {
                continue;
            }
            let rest_len = core.length - placed_len;
            if used + rest_len > total {
                continue;
            }
            let room = total - used - rest_len;
            let r = core.lines.len() - placed;
            let keys: Vec<Key> = core
                .lines
                .iter()
                .map(Line::key)
                .chain(extra_keys.iter().copied())
                .collect();
            let p = profile(keys.iter().map(|k| k.cost()));
            if r > 0 {
                let w = self.counter.arranged(&p, r - 1, room);
                if w != 0 {
                    for y in core.lines.iter().filter(|l| !prefix.contains(l)) {
                        *own.entry(*y).or_default() += w;
                    }
                }
            }
            *groups.entry((p.clone(), r, room)).or_default() += 1;
            for k in keys {
                *blocked.entry((k, p.clone(), r, room)).or_default() += 1;
            }
        }
        let cmax = total.saturating_sub(7);
        let mut extra = vec![vec![0i128; total + 1]; cmax + 1];
        for ((p, r, room), n) in &groups {
            for (c, row) in extra.iter_mut().enumerate().skip(1) {
                if 7 + c > *room {
                    break;
                }
                let mut with = p.clone();
                with.push(c as u8);
                with.sort_unstable();
                let table = self.counter.table(&with);
                for (l, cell) in row.iter_mut().enumerate().take(room + 1).skip(7 + c) {
                    *cell += n * self.counter.arranged_in(&table, *r, room - l);
                }
            }
        }
        let mut by_key: HashMap<(Key, usize), i128> = HashMap::new();
        for ((k, p, r, room), n) in &blocked {
            let c = k.cost();
            if 7 + c > *room {
                continue;
            }
            let mut with = p.clone();
            with.push(c as u8);
            with.sort_unstable();
            let table = self.counter.table(&with);
            for l in (7 + c)..=*room {
                *by_key.entry((*k, l)).or_default() +=
                    n * self.counter.arranged_in(&table, *r, room - l);
            }
        }
        Level {
            extra,
            blocked: by_key,
            own,
        }
    }

    fn position(&self, line: &Line) -> usize {
        let d = line.digits();
        self.digits.partition_point(|x| *x < d)
    }

    pub fn below(&self, target: &[Line]) -> Option<i128> {
        let total = length(target);
        if total > self.lmax || total == 0 {
            return None;
        }
        let mut sum = self.before[total];
        for q in 0..target.len() {
            let prefix = &target[..q];
            let room = total - length(prefix);
            let level = self.level(prefix, total);
            let end = self.position(&target[q]);
            for y in &self.catalog[..end] {
                if y.width() <= room {
                    sum += level.count(y);
                }
            }
        }
        Some(sum)
    }

    pub fn row_of(&self, row: i128) -> Option<Vec<Line>> {
        if row < 1 {
            return None;
        }
        let total = (1..=self.lmax).find(|&l| self.before[l + 1] >= row)?;
        let mut k = row - self.before[total];
        let mut prefix: Vec<Line> = Vec::new();
        while length(&prefix) < total {
            let room = total - length(&prefix);
            let level = self.level(&prefix, total);
            let mut chosen = None;
            for y in &self.catalog {
                if y.width() > room {
                    continue;
                }
                let n = level.count(y);
                if n <= 0 {
                    continue;
                }
                if k <= n {
                    chosen = Some(*y);
                    break;
                }
                k -= n;
            }
            prefix.push(chosen?);
        }
        Some(prefix)
    }

    fn smallest(&self, room: usize) -> Option<Vec<Line>> {
        let mut out = Vec::new();
        let mut left = room;
        while left > 0 {
            let y = self
                .catalog
                .iter()
                .find(|y| y.width() == left || (y.width() + 8 <= left))?;
            left -= y.width();
            out.push(*y);
        }
        Some(out)
    }

    pub fn after(&self, seq: &[Line]) -> Option<Vec<Line>> {
        let total = length(seq);
        for depth in (0..seq.len()).rev() {
            let used = length(&seq[..depth]);
            let room = total - used;
            let start = self.position(&seq[depth]) + 1;
            for y in &self.catalog[start.min(self.catalog.len())..] {
                let l = y.width();
                if l == room || (l < room && room - l >= 8) {
                    let mut out = seq[..depth].to_vec();
                    out.push(*y);
                    out.extend(self.smallest(room - l)?);
                    return Some(out);
                }
            }
        }
        if total < self.lmax {
            return self
                .smallest(total + 1)
                .or_else(|| (total + 2..=self.lmax).find_map(|l| self.smallest(l)));
        }
        None
    }
}

pub fn compare(a: &[Line], b: &[Line]) -> Ordering {
    let da = super::line::digits(a);
    let db = super::line::digits(b);
    (da.len(), da).cmp(&(db.len(), db))
}
