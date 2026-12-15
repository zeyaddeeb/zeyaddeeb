use super::count::{profile, Counter, Profile};
use super::decide::{closed, explore, Limits, Outcome, Proof, Verdict};
use super::line::{length, Key, Line, Move};
use super::machine::{Config, Table};
use serde::Serialize;
use std::collections::HashMap;

pub struct Leaf<'a> {
    pub lines: &'a [Line],
    pub missing: Option<Key>,
    pub verdict: Verdict,
    pub proof: Option<Proof>,
}

impl Leaf<'_> {
    pub fn forbidden(&self) -> Vec<Key> {
        let mut keys: Vec<Key> = self.lines.iter().map(Line::key).collect();
        keys.extend(self.missing);
        keys
    }

    pub fn profile(&self) -> Profile {
        profile(self.forbidden().into_iter().map(Key::cost))
    }
}

pub trait Visitor: Send + Sized {
    fn leaf(&mut self, leaf: &Leaf);

    fn merge(self, other: Self) -> Self;
}

pub const ROOT: Key = Key { state: 1, read: 0 };

pub fn root<V: Visitor>(v: &mut V) {
    v.leaf(&Leaf {
        lines: &[],
        missing: Some(ROOT),
        verdict: Verdict::Stuck,
        proof: Some(Proof::Stuck { time: 0 }),
    });
}

pub fn branch<V: Visitor>(first: Line, lmax: usize, limits: &Limits, v: &mut V) {
    let mut lines = Vec::with_capacity(lmax / 8 + 1);
    visit(&mut lines, 0, &Config::start(), first, lmax, limits, v);
}

pub fn walk<V: Visitor>(lmax: usize, limits: &Limits, v: &mut V) {
    root(v);
    for first in actions(ROOT, lmax) {
        branch(first, lmax, limits, v);
    }
}

pub fn catalog(room: usize) -> Vec<Line> {
    let mut out = Vec::new();
    for state in 1..=room {
        for read in 0..=room {
            let key = Key {
                state: state as u16,
                read: read as u16,
            };
            if 6 + key.cost() < room {
                out.extend(actions(key, room));
            }
        }
    }
    out.sort_by(|a, b| a.cmp_digits(b));
    out
}

pub fn actions(key: Key, room: usize) -> Vec<Line> {
    let base = 6 + key.cost();
    let mut out = Vec::new();
    if base + 1 > room {
        return out;
    }
    for print in 0..=(room - base - 1) {
        for next in 1..=(room - base - print) {
            for step in Move::ALL {
                out.push(Line {
                    state: key.state,
                    read: key.read,
                    print: print as u16,
                    step,
                    next: next as u16,
                });
            }
        }
    }
    out
}

fn visit<V: Visitor>(
    lines: &mut Vec<Line>,
    used: usize,
    config: &Config,
    line: Line,
    lmax: usize,
    limits: &Limits,
    v: &mut V,
) {
    let mut c = config.clone();
    c.apply(&line);
    lines.push(line);
    let used = used + line.width();
    let table = Table::new(lines).expect("tree lines have distinct keys");
    match explore(&table, &mut c, limits) {
        Outcome::Missing(key) => {
            v.leaf(&Leaf {
                lines,
                missing: Some(key),
                verdict: Verdict::Stuck,
                proof: Some(Proof::Stuck { time: c.time }),
            });
            for child in actions(key, lmax - used) {
                visit(lines, used, &c, child, lmax, limits, v);
            }
        }
        Outcome::Loops { proof, figures } => v.leaf(&Leaf {
            lines,
            missing: None,
            verdict: if figures > 0 {
                Verdict::Satisfactory
            } else {
                Verdict::Silent
            },
            proof: Some(proof),
        }),
        Outcome::Unknown => match closed(&table) {
            Some((verdict, proof)) => v.leaf(&Leaf {
                lines,
                missing: None,
                verdict,
                proof: Some(proof),
            }),
            None => v.leaf(&Leaf {
                lines,
                missing: None,
                verdict: Verdict::Unknown,
                proof: None,
            }),
        },
    }
    lines.pop();
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Group {
    pub verdict: Verdict,
    pub lines: u8,
    pub length: u8,
    pub profile: Profile,
}

#[derive(Default)]
pub struct Tally {
    pub groups: HashMap<Group, u64>,
    pub holdouts: Vec<Vec<Line>>,
    pub leaves: u64,
}

impl Visitor for Tally {
    fn leaf(&mut self, leaf: &Leaf) {
        self.leaves += 1;
        let group = Group {
            verdict: leaf.verdict,
            lines: leaf.lines.len() as u8,
            length: length(leaf.lines) as u8,
            profile: leaf.profile(),
        };
        *self.groups.entry(group).or_default() += 1;
        if leaf.verdict == Verdict::Unknown {
            self.holdouts.push(leaf.lines.to_vec());
        }
    }

    fn merge(mut self, other: Self) -> Self {
        for (g, n) in other.groups {
            *self.groups.entry(g).or_default() += n;
        }
        self.holdouts.extend(other.holdouts);
        self.leaves += other.leaves;
        self
    }
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
pub struct Totals {
    pub length: usize,
    pub strings: i128,
    pub machines: i128,
    pub satisfactory: i128,
    pub stuck: i128,
    pub silent: i128,
    pub unknown: i128,
}

pub fn totals(tally: &Tally, counter: &Counter) -> Vec<Totals> {
    let strings = counter.strings();
    let machines = counter.machines();
    let mut out: Vec<Totals> = (0..=counter.lmax)
        .map(|l| Totals {
            length: l,
            strings: strings[l],
            machines: machines[l],
            ..Totals::default()
        })
        .collect();
    for (g, &n) in &tally.groups {
        for (l, row) in out.iter_mut().enumerate().skip(g.length as usize) {
            let count =
                n as i128 * counter.arranged(&g.profile, g.lines as usize, l - g.length as usize);
            match g.verdict {
                Verdict::Satisfactory => row.satisfactory += count,
                Verdict::Stuck => row.stuck += count,
                Verdict::Silent => row.silent += count,
                Verdict::Unknown => row.unknown += count,
            }
        }
    }
    out
}
