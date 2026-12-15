use crate::census::{catalog, Totals};
use crate::decide::{decide, Limits, Verdict};
use crate::line::{distinct, Line};
use crate::machine::Table;
use rayon::prelude::*;

pub fn lines_up_to(room: usize) -> Vec<Line> {
    catalog(room)
}

pub fn totals(lmax: usize, limits: &Limits) -> Vec<Totals> {
    let all = lines_up_to(lmax);
    let rows = all
        .par_iter()
        .map(|first| {
            let mut rows: Vec<Totals> = (0..=lmax)
                .map(|l| Totals {
                    length: l,
                    ..Totals::default()
                })
                .collect();
            let mut stack = vec![*first];

            fn rec(
                all: &[Line],
                room: usize,
                stack: &mut Vec<Line>,
                rows: &mut [Totals],
                limits: &Limits,
            ) {
                let l: usize = stack.iter().map(Line::width).sum();
                let row = &mut rows[l];
                row.strings += 1;
                if distinct(stack) {
                    row.machines += 1;
                    let table = Table::new(stack).expect("distinct");
                    match decide(&table, limits).0 {
                        Verdict::Satisfactory => row.satisfactory += 1,
                        Verdict::Stuck => row.stuck += 1,
                        Verdict::Silent => row.silent += 1,
                        Verdict::Unknown => row.unknown += 1,
                    }
                }
                for line in all {
                    if line.width() <= room {
                        stack.push(*line);
                        rec(all, room - line.width(), stack, rows, limits);
                        stack.pop();
                    }
                }
            }

            rec(&all, lmax - first.width(), &mut stack, &mut rows, limits);
            rows
        })
        .reduce(
            || {
                (0..=lmax)
                    .map(|l| Totals {
                        length: l,
                        ..Totals::default()
                    })
                    .collect()
            },
            |mut a, b| {
                for (x, y) in a.iter_mut().zip(b) {
                    x.strings += y.strings;
                    x.machines += y.machines;
                    x.satisfactory += y.satisfactory;
                    x.stuck += y.stuck;
                    x.silent += y.silent;
                    x.unknown += y.unknown;
                }
                a
            },
        );
    let mut rows = rows;
    rows[0].strings = 1;
    rows[0].machines = 1;
    rows[0].stuck = 1;
    rows
}

pub fn rank(target: &[Line], limits: &Limits) -> (u64, bool) {
    let total: usize = target.iter().map(Line::width).sum();
    let goal = crate::line::digits(target);
    let all = lines_up_to(total);

    fn rec(
        all: &[Line],
        room: usize,
        stack: &mut Vec<Line>,
        goal: &str,
        limits: &Limits,
        below: &mut u64,
    ) {
        if distinct(stack) {
            let dn = crate::line::digits(stack);
            if (dn.len(), dn.as_str()) < (goal.len(), goal) {
                let table = Table::new(stack).expect("distinct");
                if decide(&table, limits).0 == Verdict::Satisfactory {
                    *below += 1;
                }
            }
        }
        for line in all {
            if line.width() <= room {
                stack.push(*line);
                rec(all, room - line.width(), stack, goal, limits, below);
                stack.pop();
            }
        }
    }

    let below = all
        .par_iter()
        .filter(|first| first.width() <= total)
        .map(|first| {
            let mut below = 0u64;
            let mut stack = vec![*first];
            rec(
                &all,
                total - first.width(),
                &mut stack,
                &goal,
                limits,
                &mut below,
            );
            below
        })
        .sum();
    let own = Table::new(target).is_some_and(|t| decide(&t, limits).0 == Verdict::Satisfactory);
    (below, own)
}
