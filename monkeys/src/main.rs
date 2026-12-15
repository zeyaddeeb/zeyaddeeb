use anyhow::{bail, Context, Result};
use monkeys::census::{totals, Tally, Totals};
use monkeys::count::Counter;
use monkeys::decide::{decide, Limits};
use monkeys::rank::{Cores, Index};
use monkeys::walk::{walk, Checked};
use monkeys::{brute, line};
use std::time::Instant;

struct Args {
    command: String,
    max: usize,
    steps: u64,
    verify: bool,
    rest: Vec<String>,
}

fn args() -> Result<Args> {
    let mut it = std::env::args().skip(1);
    let command = it
        .next()
        .context("usage: monkeys <census|brute|validate> [--max N]")?;
    let mut out = Args {
        command,
        max: 30,
        steps: Limits::default().steps,
        verify: false,
        rest: Vec::new(),
    };
    while let Some(a) = it.next() {
        match a.as_str() {
            "--max" => out.max = it.next().context("--max N")?.parse()?,
            "--steps" => out.steps = it.next().context("--steps N")?.parse()?,
            "--check" => out.verify = true,
            _ => out.rest.push(a),
        }
    }
    Ok(out)
}

fn print(rows: &[Totals]) {
    println!(
        "{:>3} {:>16} {:>16} {:>16} {:>16} {:>16} {:>8}",
        "len", "strings", "machines", "satisfactory", "stuck", "silent", "unknown"
    );
    for r in rows.iter().skip(1) {
        if r.strings == 0 {
            continue;
        }
        println!(
            "{:>3} {:>16} {:>16} {:>16} {:>16} {:>16} {:>8}",
            r.length, r.strings, r.machines, r.satisfactory, r.stuck, r.silent, r.unknown
        );
    }
}

fn census(a: &Args) -> Result<(Tally, Vec<Totals>)> {
    let limits = Limits {
        steps: a.steps,
        ..Limits::default()
    };
    let t = Instant::now();
    let (tally, checked, failures) = if a.verify {
        let c = walk(a.max, &limits, Checked::default);
        (c.tally, c.checked, c.failures)
    } else {
        (walk(a.max, &limits, Tally::default), 0, Vec::new())
    };
    let counter = Counter::new(a.max);
    let rows = totals(&tally, &counter);
    eprintln!(
        "census to {} digits: {} leaves, {} groups, {} holdouts, {} checked, {} failures, {:.1}s",
        a.max,
        tally.leaves,
        tally.groups.len(),
        tally.holdouts.len(),
        checked,
        failures.len(),
        t.elapsed().as_secs_f64()
    );
    for (lines, why) in failures.iter().take(10) {
        eprintln!("  failed {}: {why}", line::digits(lines));
    }
    Ok((tally, rows))
}

fn main() -> Result<()> {
    let a = args()?;
    match a.command.as_str() {
        "census" => {
            let (tally, rows) = census(&a)?;
            print(&rows);
            for h in &tally.holdouts {
                println!("holdout {}", line::digits(h));
            }
        }
        "brute" => {
            let limits = Limits {
                steps: a.steps,
                ..Limits::default()
            };
            print(&brute::totals(a.max, &limits));
        }
        "validate" => {
            let (_, rows) = census(&a)?;
            let limits = Limits {
                steps: a.steps,
                ..Limits::default()
            };
            let t = Instant::now();
            let direct = brute::totals(a.max, &limits);
            eprintln!("brute force: {:.1}s", t.elapsed().as_secs_f64());
            let mut bad = 0;
            for (x, y) in rows.iter().zip(&direct).skip(1) {
                if x != y {
                    bad += 1;
                    println!("census {x:?}\nbrute  {y:?}");
                }
            }
            if bad > 0 {
                bail!("{bad} lengths disagree");
            }
            println!(
                "census agrees with brute force at every length up to {}",
                a.max
            );
            print(&rows);
        }
        "rank" | "row" | "after" => {
            let limits = Limits {
                steps: a.steps,
                ..Limits::default()
            };
            let t = Instant::now();
            let index = Index::new(a.max, walk(a.max, &limits, Cores::default));
            eprintln!(
                "index to {} digits: {} satisfactory cores, {:.1}s",
                a.max,
                index.cores.len(),
                t.elapsed().as_secs_f64()
            );
            for arg in &a.rest {
                let t = Instant::now();
                match a.command.as_str() {
                    "rank" => {
                        let lines = line::parse(arg)?;
                        let below = index.below(&lines).context("longer than the index")?;
                        let own =
                            monkeys::machine::Table::new(&lines).map(|t| decide(&t, &limits).0);
                        println!(
                            "{arg} below={below} verdict={own:?} ({:.2}s)",
                            t.elapsed().as_secs_f64()
                        );
                    }
                    "row" => {
                        let row: i128 = arg.parse()?;
                        let lines = index.row_of(row).context("row beyond the index")?;
                        println!(
                            "row {row} = {} ({:.2}s)",
                            line::digits(&lines),
                            t.elapsed().as_secs_f64()
                        );
                    }
                    _ => {
                        let mut lines = line::parse(arg)?;
                        for _ in 0..8 {
                            lines = index.after(&lines).context("end of index")?;
                            println!("{}", line::digits(&lines));
                        }
                    }
                }
            }
        }
        "brute-rank" => {
            let limits = Limits {
                steps: a.steps,
                ..Limits::default()
            };
            for dn in &a.rest {
                let lines = line::parse(dn)?;
                let (below, own) = brute::rank(&lines, &limits);
                println!("{dn} below={below} satisfactory={own}");
            }
        }
        "export" => {
            let dir = a
                .rest
                .first()
                .map(String::as_str)
                .unwrap_or("../www/apps/www/features/monkeys");
            monkeys::export::run(a.max, &format!("{dir}/census-data.ts"))?;
        }
        "far" => {
            let dir = a
                .rest
                .first()
                .map(String::as_str)
                .unwrap_or("../www/apps/www/features/monkeys");
            monkeys::export::run_far(&format!("{dir}/far-data.ts"))?;
        }
        other => bail!("unknown command {other}"),
    }
    Ok(())
}
