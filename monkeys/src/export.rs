use crate::census::catalog;
use crate::count::profile;
use crate::decide::{decide, Limits, Proof, Verdict};
use crate::fast::{Burst, Fast};
use crate::line::{self, digits, length, Key, Line, Move};
use crate::machine::Table;
use crate::rank::{Cores, Index};
use crate::rows::{figure, stream};
use crate::walk::walk;
use anyhow::{bail, ensure, Context, Result};
use rayon::prelude::*;
use serde::Serialize;
use std::time::Instant;

pub const TURING_I: &str = "31332531173113353111731113322531111731111335317";
pub const ANTIHYDRA: &str = "1RB1RA_0LC1LE_1LD1LC_1LA0LB_1LF1RE_---0RA";
const LIST: usize = 47;
const FIRST: i128 = 64;
const REACH: u64 = 10;
const BUDGET: u64 = 400_000_000_000;
const AGREE: u64 = 20_000;

#[derive(Serialize)]
struct LengthRow {
    length: usize,
    strings: String,
    machines: String,
    satisfactory: String,
    stuck: String,
    silent: String,
    unknown: String,
    rows: String,
}

#[derive(Serialize)]
struct FirstRow {
    row: i128,
    dn: String,
    proof: &'static str,
    figures: String,
    figure: u8,
    digit: u8,
}

#[derive(Serialize)]
struct Kinds {
    cycle: String,
    shift: String,
    closed: String,
}

#[derive(Serialize)]
struct Closed {
    first: String,
    dn: String,
    rows: String,
}

#[derive(Serialize)]
pub struct Far {
    pub row: String,
    pub dn: String,
    pub figures: String,
    pub digit: u8,
}

#[derive(Serialize)]
struct Turing {
    dn: String,
    letters: String,
    row: String,
    shorter: String,
    same: String,
    proof: &'static str,
}

#[derive(Serialize)]
struct Wall {
    length: usize,
    dn: String,
    letters: String,
    lines: Vec<String>,
    known: String,
    undecided: String,
    cores: usize,
}

#[derive(Serialize)]
struct Hydra {
    code: &'static str,
    dn: String,
    length: usize,
    lines: usize,
    verdict: Verdict,
}

#[derive(Serialize)]
struct Data {
    depth: usize,
    list: usize,
    steps: u64,
    leaves: u64,
    lengths: Vec<LengthRow>,
    kinds: Kinds,
    closed: Closed,
    first: Vec<FirstRow>,
    turing: Turing,
    wall: Wall,
    antihydra: Hydra,
}

fn proof_name(proof: &Proof) -> &'static str {
    match proof {
        Proof::Stuck { .. } => "stuck",
        Proof::Cycle { .. } => "cycle",
        Proof::Shift { .. } => "shift",
        Proof::Closed { .. } => "closed",
    }
}

fn sorted(lines: &[Line]) -> Vec<Line> {
    let mut out = lines.to_vec();
    out.sort_by(|a, b| a.cmp_digits(b));
    out
}

pub fn bbchallenge(code: &str) -> Result<Vec<Line>> {
    let mut out = Vec::new();
    for (s, part) in code.split('_').enumerate() {
        let bytes = part.as_bytes();
        ensure!(bytes.len() == 6, "state {} is not two transitions", s + 1);
        for (read, t) in bytes.chunks(3).enumerate() {
            if t == b"---" {
                continue;
            }
            let print = match t[0] {
                b'0' => 0,
                b'1' => 1,
                other => bail!("symbol {}", other as char),
            };
            let step = match t[1] {
                b'L' => Move::Left,
                b'R' => Move::Right,
                other => bail!("move {}", other as char),
            };
            ensure!(t[2].is_ascii_uppercase(), "state {}", t[2] as char);
            out.push(Line {
                state: s as u16 + 1,
                read: read as u16,
                print,
                step,
                next: (t[2] - b'A') as u16 + 1,
            });
        }
    }
    Ok(sorted(&out))
}

fn orderings(lines: &[Line], out: &mut Vec<Vec<Line>>) {
    fn rec(rest: &mut Vec<Line>, seq: &mut Vec<Line>, out: &mut Vec<Vec<Line>>) {
        if rest.is_empty() {
            out.push(seq.clone());
            return;
        }
        for i in 0..rest.len() {
            let line = rest.remove(i);
            seq.push(line);
            rec(rest, seq, out);
            seq.pop();
            rest.insert(i, line);
        }
    }

    rec(&mut lines.to_vec(), &mut Vec::new(), out);
}

fn completions(core: &[Line], lmax: usize, all: &[Line]) -> Vec<Vec<Line>> {
    fn rec(
        start: usize,
        room: usize,
        taken: &mut Vec<Line>,
        all: &[Line],
        out: &mut Vec<Vec<Line>>,
    ) {
        orderings(taken, out);
        for (i, line) in all.iter().enumerate().skip(start) {
            if line.width() <= room && taken.iter().all(|t| t.key() != line.key()) {
                taken.push(*line);
                rec(i + 1, room - line.width(), taken, all, out);
                taken.pop();
            }
        }
    }

    let mut out = Vec::new();
    let mut taken = core.to_vec();
    rec(0, lmax - length(core), &mut taken, all, &mut out);
    out
}

struct Wanted {
    from: u64,
    to: u64,
    slot: usize,
}

fn windows(table: &Table, wanted: &mut [Wanted], budget: u64) -> (Vec<Vec<u8>>, u64, bool) {
    wanted.sort_by_key(|w| w.from);
    let mut out = vec![Vec::new(); wanted.len()];
    let last = wanted.iter().map(|w| w.to).max().unwrap_or(0);
    let mut m = Fast::new(table);
    let mut open = 0usize;
    let fill = |from: u64, to: u64, value: u8, open: &mut usize, out: &mut Vec<Vec<u8>>| {
        while *open < wanted.len() && wanted[*open].to < from {
            *open += 1;
        }
        for w in wanted[*open..].iter().take_while(|w| w.from <= to) {
            let lo = from.max(w.from);
            let hi = to.min(w.to);
            if lo <= hi {
                out[w.slot].extend(std::iter::repeat_n(value, (hi - lo + 1) as usize));
            }
        }
    };
    while m.figures < last {
        if m.time >= budget {
            return (out, m.time, false);
        }
        let before = m.figures;
        match m.advance() {
            Burst::Figures { value, count } => {
                fill(before + 1, before + count, value, &mut open, &mut out);
            }
            Burst::Forever { value } => {
                fill(before + 1, last, value, &mut open, &mut out);
                return (out, m.time, true);
            }
            Burst::Quiet => {}
            Burst::Halted | Burst::Stalled => return (out, m.time, false),
        }
    }
    (out, m.time, true)
}

pub fn far(index: &Index, lmax: usize) -> Result<(Vec<Far>, u64)> {
    let all = catalog(lmax);
    let cores: Vec<&crate::rank::Core> = index
        .cores
        .iter()
        .filter(|c| c.length <= lmax && matches!(c.proof, Some(Proof::Closed { .. })))
        .collect();
    let t = Instant::now();
    let ranked: Vec<Vec<(i128, Vec<Line>)>> = cores
        .par_iter()
        .map(|core| {
            completions(&core.lines, lmax, &all)
                .into_iter()
                .map(|seq| (index.below(&seq).map_or(0, |b| b + 1), seq))
                .collect()
        })
        .collect();
    eprintln!(
        "{} closed machines, {} rows ranked: {:.1}s",
        cores.len(),
        ranked.iter().map(Vec::len).sum::<usize>(),
        t.elapsed().as_secs_f64()
    );
    let results: Vec<(Vec<Far>, u64, bool)> = cores
        .par_iter()
        .zip(ranked.par_iter())
        .map(|(core, rows)| {
            let table = Table::new(&core.lines).expect("core keys are distinct");
            let mut wanted: Vec<Wanted> = rows
                .iter()
                .enumerate()
                .map(|(slot, (row, _))| {
                    let k = *row as u64;
                    Wanted {
                        from: k.saturating_sub(REACH).max(1),
                        to: k + REACH,
                        slot,
                    }
                })
                .collect();
            let started = Instant::now();
            eprintln!("  start {} rows of {}", rows.len(), digits(&core.lines));
            let mut probe = vec![Wanted {
                from: 1,
                to: AGREE,
                slot: 0,
            }];
            let (quick, _, _) = windows(&table, &mut probe, BUDGET);
            let agree = quick.first().map(Vec::as_slice)
                == Some(crate::rows::first_figures(&table, AGREE as usize).as_slice());
            let values: std::collections::BTreeSet<u8> = core
                .lines
                .iter()
                .filter(|l| l.prints_figure())
                .map(|l| (l.print - 1) as u8)
                .collect();
            let (figures, steps, done) = match values.iter().next() {
                Some(&only) if values.len() == 1 => {
                    let mut out = vec![Vec::new(); wanted.len()];
                    for w in &wanted {
                        out[w.slot] = vec![only; (w.to - w.from + 1) as usize];
                    }
                    (out, 0, true)
                }
                _ => windows(&table, &mut wanted, BUDGET),
            };
            eprintln!(
                "  {} rows of {}: {steps} steps, {:.1}s{}",
                rows.len(),
                digits(&core.lines),
                started.elapsed().as_secs_f64(),
                if done { "" } else { " UNFINISHED" }
            );
            assert!(
                agree,
                "run-length simulator disagrees on {}",
                digits(&core.lines)
            );
            let far = rows
                .iter()
                .zip(figures)
                .map(|((row, seq), f)| {
                    let k = *row as u64;
                    let from = k.saturating_sub(REACH).max(1);
                    Far {
                        row: row.to_string(),
                        dn: digits(seq),
                        digit: f.get((k - from) as usize).map_or(2, |x| 1 - x),
                        figures: f.iter().map(|x| (b'0' + x) as char).collect(),
                    }
                })
                .collect();
            (far, steps, done)
        })
        .collect();
    let unfinished = results.iter().filter(|r| !r.2).count();
    ensure!(
        unfinished == 0,
        "{unfinished} closed machines did not reach their rows"
    );
    let steps = results.iter().map(|r| r.1).max().unwrap_or(0);
    let mut out: Vec<Far> = results.into_iter().flat_map(|r| r.0).collect();
    ensure!(
        out.iter().all(|f| f.row != "0"),
        "a closed row failed to rank"
    );
    out.sort_by_key(|f| f.row.parse::<i128>().unwrap_or_default());
    Ok((out, steps))
}

pub fn run_far(out: &str) -> Result<()> {
    let t = Instant::now();
    let list = Index::new(LIST, walk(LIST, &Limits::default(), Cores::default));
    let (rows, steps) = far(&list, LIST)?;
    eprintln!(
        "{} closed rows simulated to their own figure, longest {steps} steps: {:.1}s",
        rows.len(),
        t.elapsed().as_secs_f64()
    );
    let compact = serde_json::json!({
        "reach": REACH,
        "steps": steps,
        "rows": rows.iter().map(|f| f.row.parse::<u64>().unwrap_or_default()).collect::<Vec<_>>(),
        "bits": rows.iter().map(|f| f.figures.clone()).collect::<Vec<_>>(),
    });
    std::fs::write(
        out,
        format!(
            "export const FAR: {{\n\treach: number;\n\tsteps: number;\n\trows: number[];\n\tbits: string[];\n}} = {};\n",
            serde_json::to_string(&compact)?
        ),
    )?;
    Ok(())
}

fn satisfactory(seq: &[Line], limits: &Limits) -> Option<(Table, Proof)> {
    let table = Table::new(seq)?;
    match decide(&table, limits) {
        (Verdict::Satisfactory, Some(p)) => Some((table, p)),
        _ => None,
    }
}

pub fn run(depth: usize, out: &str) -> Result<()> {
    let limits = Limits::default();
    let t = Instant::now();
    let found = walk(depth, &limits, Cores::default);
    let holdouts = found.tally.holdouts.clone();
    let leaves = found.tally.leaves;
    let index = Index::new(depth, found);
    eprintln!(
        "census and index to {depth} digits: {:.1}s",
        t.elapsed().as_secs_f64()
    );

    let mut mismatched = 0usize;
    for core in &index.cores {
        let table = Table::new(&core.lines).context("core lines are distinct")?;
        if decide(&table, &limits) != (Verdict::Satisfactory, core.proof) {
            mismatched += 1;
        }
    }
    ensure!(
        mismatched == 0,
        "{mismatched} cores decide differently from the census"
    );
    eprintln!(
        "every satisfactory core decides the same alone: {:.1}s",
        t.elapsed().as_secs_f64()
    );

    let lengths: Vec<LengthRow> = index
        .totals
        .iter()
        .skip(1)
        .map(|r| LengthRow {
            length: r.length,
            strings: r.strings.to_string(),
            machines: r.machines.to_string(),
            satisfactory: r.satisfactory.to_string(),
            stuck: r.stuck.to_string(),
            silent: r.silent.to_string(),
            unknown: r.unknown.to_string(),
            rows: index.before[r.length + 1].to_string(),
        })
        .collect();

    let list = Index::new(LIST, walk(LIST, &limits, Cores::default));
    eprintln!(
        "list index to {LIST} digits: {:.1}s",
        t.elapsed().as_secs_f64()
    );
    let mut kinds = [0i128; 3];
    let mut closed_rows = 0i128;
    let mut closed_first: Option<(i128, Vec<Line>)> = None;
    for core in list.cores.iter() {
        let keys: Vec<Key> = core.lines.iter().map(Line::key).collect();
        let p = profile(keys.iter().map(|k| k.cost()));
        let n: i128 = (core.length..=LIST)
            .map(|l| list.counter.arranged(&p, core.lines.len(), l - core.length))
            .sum();
        let slot = match core.proof {
            Some(Proof::Cycle { .. }) => 0,
            Some(Proof::Shift { .. }) => 1,
            Some(Proof::Closed { .. }) => 2,
            other => bail!("satisfactory core with proof {other:?}"),
        };
        kinds[slot] += n;
        if slot == 2 {
            closed_rows += n;
            let smallest = sorted(&core.lines);
            let row = list.below(&smallest).context("rank")? + 1;
            if closed_first.as_ref().is_none_or(|(r, _)| row < *r) {
                closed_first = Some((row, smallest));
            }
        }
    }
    let (closed_row, closed_dn) = closed_first.context("no closed proofs")?;
    let mut first = Vec::new();
    for row in 1..=FIRST {
        let seq = list.row_of(row).context("row")?;
        let (table, proof) = satisfactory(&seq, &limits).context("listed rows are satisfactory")?;
        let s = stream(&table, &proof);
        let f = figure(&table, &s, row as u64);
        first.push(FirstRow {
            row,
            dn: digits(&seq),
            proof: proof_name(&proof),
            figures: (1..=FIRST as u64)
                .map(|k| (b'0' + figure(&table, &s, k)) as char)
                .collect(),
            figure: f,
            digit: 1 - f,
        });
    }

    let turing = line::parse(TURING_I)?;
    let (_, proof) =
        satisfactory(&turing, &limits).context("Turing's machine I is satisfactory")?;
    let below = list.below(&turing).context("rank")?;
    let shorter = index.before[TURING_I.len()];
    let turing = Turing {
        dn: TURING_I.into(),
        letters: line::letters(TURING_I),
        row: (below + 1).to_string(),
        shorter: shorter.to_string(),
        same: (below - shorter).to_string(),
        proof: proof_name(&proof),
    };

    ensure!(!holdouts.is_empty(), "no holdouts to {depth} digits");
    ensure!(
        holdouts.iter().all(|h| length(h) == depth),
        "holdouts shorter than {depth} digits"
    );
    let wall = holdouts
        .iter()
        .map(|h| sorted(h))
        .min_by(|a, b| digits(a).cmp(&digits(b)))
        .context("wall")?;
    let wall_dn = digits(&wall);
    let known = index.below(&wall).context("rank of the wall")?;
    let wall = Wall {
        length: depth,
        letters: line::letters(&wall_dn),
        lines: wall
            .iter()
            .map(|l| digits(std::slice::from_ref(l)))
            .collect(),
        dn: wall_dn,
        known: known.to_string(),
        undecided: index.totals[depth].unknown.to_string(),
        cores: holdouts.len(),
    };

    let hydra = bbchallenge(ANTIHYDRA)?;
    let hydra_table = Table::new(&hydra).context("Antihydra keys are distinct")?;
    let antihydra = Hydra {
        code: ANTIHYDRA,
        dn: digits(&hydra),
        length: length(&hydra),
        lines: hydra.len(),
        verdict: decide(&hydra_table, &limits).0,
    };

    let data = Data {
        depth,
        list: LIST,
        steps: limits.steps,
        leaves,
        lengths,
        kinds: Kinds {
            cycle: kinds[0].to_string(),
            shift: kinds[1].to_string(),
            closed: kinds[2].to_string(),
        },
        closed: Closed {
            first: closed_row.to_string(),
            dn: digits(&closed_dn),
            rows: closed_rows.to_string(),
        },
        first,
        turing,
        wall,
        antihydra,
    };
    let json = serde_json::to_string_pretty(&data)?;
    std::fs::write(out, format!("export const CENSUS = {json} as const;\n"))?;
    eprintln!("wrote {out}: {:.1}s", t.elapsed().as_secs_f64());
    println!("{json}");
    Ok(())
}
