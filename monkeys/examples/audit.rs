use monkeys::census::{Leaf, Visitor};
use monkeys::decide::{Limits, Proof, Verdict};
use monkeys::machine::{Config, Table};
use monkeys::walk::walk;
use std::collections::BTreeMap;

#[derive(Default)]
struct Audit {
    by: BTreeMap<String, u64>,
    bad: Vec<String>,
}

impl Visitor for Audit {
    fn leaf(&mut self, leaf: &Leaf) {
        let kind = match leaf.proof {
            Some(Proof::Stuck { .. }) => "stuck",
            Some(Proof::Cycle { .. }) => "cycle",
            Some(Proof::Shift { .. }) => "shift",
            Some(Proof::Closed { .. }) => "closed",
            None => "none",
        };
        *self
            .by
            .entry(format!("{kind} {:?}", leaf.verdict))
            .or_default() += 1;
        if leaf.missing.is_some() {
            return;
        }
        let table = Table::new(leaf.lines).unwrap();
        let mut c = Config::start();
        let mut late = 0u64;
        for t in 0..200_000u64 {
            if c.step(&table).is_some() {
                self.bad.push(format!(
                    "{} halts at {t} but was {:?}",
                    monkeys::line::digits(leaf.lines),
                    leaf.verdict
                ));
                return;
            }
            if t == 100_000 {
                late = c.figures;
            }
        }
        let grew = c.figures > late;
        if leaf.verdict == Verdict::Satisfactory && !grew {
            self.bad.push(format!(
                "{} satisfactory but printed nothing late",
                monkeys::line::digits(leaf.lines)
            ));
        }
        if leaf.verdict == Verdict::Silent && grew {
            self.bad.push(format!(
                "{} silent but still printing",
                monkeys::line::digits(leaf.lines)
            ));
        }
    }

    fn merge(mut self, o: Self) -> Self {
        for (k, v) in o.by {
            *self.by.entry(k).or_default() += v;
        }
        self.bad.extend(o.bad);
        self
    }
}

fn main() {
    let max: usize = std::env::args()
        .nth(1)
        .map(|s| s.parse().unwrap())
        .unwrap_or(47);
    let a = walk(max, &Limits::default(), Audit::default);
    for (k, v) in &a.by {
        println!("{k:>28} {v}");
    }
    println!("{} problems", a.bad.len());
    for b in a.bad.iter().take(20) {
        println!("  {b}");
    }
}
