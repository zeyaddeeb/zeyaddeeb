use super::line::{Key, Line};
use super::machine::{Config, Table};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Side {
    Left,
    Right,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Proof {
    Stuck {
        time: u64,
    },
    Cycle {
        start: u64,
        period: u64,
    },
    Shift {
        start: u64,
        period: u64,
        side: Side,
        width: u64,
    },
    Closed {
        width: u64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Missing(Key),
    Loops { proof: Proof, figures: u64 },
    Unknown,
}

#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub steps: u64,
    pub warmup: u64,
    pub width: usize,
    pub keep: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            steps: 20_000,
            warmup: 48,
            width: 96,
            keep: 256,
        }
    }
}

struct Record {
    time: u64,
    state: u16,
    head: i64,
    figures: u64,
    reach: i64,
    snap: Box<[u8]>,
}

struct Edge {
    side: Side,
    records: VecDeque<Record>,
    reach: i64,
}

impl Edge {
    fn new(side: Side, head: i64) -> Edge {
        Edge {
            side,
            records: VecDeque::new(),
            reach: head,
        }
    }

    fn back(&self, a: i64, b: i64) -> i64 {
        match self.side {
            Side::Right => a.min(b),
            Side::Left => a.max(b),
        }
    }

    fn observe(&mut self, c: &Config, limits: &Limits) -> Option<(Proof, u64)> {
        self.reach = self.back(self.reach, c.head);
        let record = match self.side {
            Side::Right => c.head == c.hi && c.time > 0,
            Side::Left => c.head == c.lo && c.time > 0,
        };
        if !record {
            return None;
        }
        let fresh = match self.side {
            Side::Right => self.records.back().is_none_or(|r| c.head > r.head),
            Side::Left => self.records.back().is_none_or(|r| c.head < r.head),
        };
        if !fresh {
            return None;
        }
        let reach = self.reach;
        let side = self.side;
        if let Some(last) = self.records.back_mut() {
            last.reach = match side {
                Side::Right => reach.min(last.head),
                Side::Left => reach.max(last.head),
            };
        }
        self.reach = c.head;
        let w = limits.width;
        let mut snap = vec![0u8; w + 1].into_boxed_slice();
        match self.side {
            Side::Right => c.window(c.head - w as i64, &mut snap),
            Side::Left => c.window(c.head, &mut snap),
        }
        let mut run = c.head;
        let mut found = None;
        for r in self.records.iter().rev() {
            run = self.back(run, r.reach);
            if r.state != c.state {
                continue;
            }
            let width = match self.side {
                Side::Right => r.head - run.min(r.head),
                Side::Left => run.max(r.head) - r.head,
            } as usize;
            if width > w {
                continue;
            }
            let same = match self.side {
                Side::Right => r.snap[w - width..] == snap[w - width..],
                Side::Left => r.snap[..=width] == snap[..=width],
            };
            if same {
                found = Some((
                    Proof::Shift {
                        start: r.time,
                        period: c.time - r.time,
                        side: self.side,
                        width: width as u64,
                    },
                    c.figures - r.figures,
                ));
                break;
            }
        }
        if found.is_some() {
            return found;
        }
        self.records.push_back(Record {
            time: c.time,
            state: c.state,
            head: c.head,
            figures: c.figures,
            reach: c.head,
            snap,
        });
        if self.records.len() > limits.keep {
            self.records.pop_front();
        }
        None
    }
}

struct Brent {
    saved: Config,
    power: u64,
    lam: u64,
}

impl Brent {
    fn observe(&mut self, c: &Config) -> Option<(Proof, u64)> {
        self.lam += 1;
        if c.same(&self.saved) {
            return Some((
                Proof::Cycle {
                    start: self.saved.time,
                    period: c.time - self.saved.time,
                },
                c.figures - self.saved.figures,
            ));
        }
        if self.lam == self.power {
            self.saved = c.clone();
            self.power *= 2;
            self.lam = 0;
        }
        None
    }
}

pub fn explore(table: &Table, c: &mut Config, limits: &Limits) -> Outcome {
    let warm = limits.warmup.min(limits.steps);
    for _ in 0..warm {
        if let Some(key) = c.step(table) {
            return Outcome::Missing(key);
        }
    }
    let mut brent = Brent {
        saved: c.clone(),
        power: 1,
        lam: 0,
    };
    let mut right = Edge::new(Side::Right, c.head);
    let mut left = Edge::new(Side::Left, c.head);
    let end = c.time + (limits.steps - warm);
    while c.time < end {
        if let Some(key) = c.step(table) {
            return Outcome::Missing(key);
        }
        let found = brent
            .observe(c)
            .or_else(|| right.observe(c, limits))
            .or_else(|| left.observe(c, limits));
        if let Some((proof, figures)) = found {
            return Outcome::Loops { proof, figures };
        }
    }
    if let Some(key) = c.missing(table) {
        return Outcome::Missing(key);
    }
    Outcome::Unknown
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Stuck,
    Silent,
    Satisfactory,
    Unknown,
}

pub const WIDTHS: std::ops::RangeInclusive<usize> = 1..=6;
pub const CAP: usize = 200_000;

pub fn closed(table: &Table) -> Option<(Verdict, Proof)> {
    let (n, closure) = super::cps::prove(table, WIDTHS, CAP)?;
    let verdict = match closure {
        super::cps::Closure::Figures => Verdict::Satisfactory,
        super::cps::Closure::Silent => Verdict::Silent,
        _ => return None,
    };
    Some((verdict, Proof::Closed { width: n as u64 }))
}

pub fn decide(table: &Table, limits: &Limits) -> (Verdict, Option<Proof>) {
    let mut c = Config::start();
    let mut used: Vec<Line> = Vec::new();
    let mut key = super::census::ROOT;
    loop {
        let Some(&line) = table.get(key.state, key.read as u8) else {
            return (Verdict::Stuck, Some(Proof::Stuck { time: c.time }));
        };
        c.apply(&line);
        used.push(line);
        let seen = Table::new(&used).expect("lines of a table have distinct keys");
        match explore(&seen, &mut c, limits) {
            Outcome::Missing(next) => key = next,
            Outcome::Loops { proof, figures } if figures > 0 => {
                return (Verdict::Satisfactory, Some(proof));
            }
            Outcome::Loops { proof, .. } => return (Verdict::Silent, Some(proof)),
            Outcome::Unknown => {
                return match closed(&seen) {
                    Some((verdict, proof)) => (verdict, Some(proof)),
                    None => (Verdict::Unknown, None),
                };
            }
        }
    }
}
