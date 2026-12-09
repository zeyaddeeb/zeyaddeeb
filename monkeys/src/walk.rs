use crate::census::{actions, branch, root, Leaf, Tally, Visitor, ROOT};
use crate::check::check;
use crate::decide::Limits;
use crate::line::Line;
use rayon::prelude::*;

pub fn walk<V, F>(lmax: usize, limits: &Limits, make: F) -> V
where
    V: Visitor,
    F: Fn() -> V + Sync,
{
    let mut top = make();
    root(&mut top);
    actions(ROOT, lmax)
        .into_par_iter()
        .map(|first| {
            let mut v = make();
            branch(first, lmax, limits, &mut v);
            v
        })
        .reduce(&make, V::merge)
        .merge(top)
}

#[derive(Default)]
pub struct Checked {
    pub tally: Tally,
    pub checked: u64,
    pub failures: Vec<(Vec<Line>, String)>,
}

impl Visitor for Checked {
    fn leaf(&mut self, leaf: &Leaf) {
        self.tally.leaf(leaf);
        let Some(proof) = &leaf.proof else {
            return;
        };
        self.checked += 1;
        match check(leaf.lines, proof) {
            Ok(v) if v == leaf.verdict => {}
            Ok(v) => self
                .failures
                .push((leaf.lines.to_vec(), format!("checker says {v:?}"))),
            Err(e) => self.failures.push((leaf.lines.to_vec(), e)),
        }
    }

    fn merge(mut self, other: Self) -> Self {
        self.tally = self.tally.merge(other.tally);
        self.checked += other.checked;
        self.failures.extend(other.failures);
        self
    }
}
