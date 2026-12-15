use super::census::catalog;
use super::decide::{decide, Limits, Proof, Verdict};
use super::line::{distinct, Line};
use super::machine::{Config, Table};
use serde::Serialize;

#[derive(Clone, Debug)]
pub enum Stream {
    Periodic { prefix: Vec<u8>, block: Vec<u8> },
    Running,
}

pub fn first_figures(table: &Table, count: usize) -> Vec<u8> {
    let mut c = Config::start();
    let mut out = Vec::with_capacity(count);
    while out.len() < count {
        let Some(&line) = table.get(c.state, c.read()) else {
            break;
        };
        if line.prints_figure() {
            out.push((line.print - 1) as u8);
        }
        c.apply(&line);
    }
    out
}

pub fn stream(table: &Table, proof: &Proof) -> Stream {
    match *proof {
        Proof::Cycle { start, period } | Proof::Shift { start, period, .. } => {
            let mut c = Config::start();
            let mut prefix = Vec::new();
            let mut block = Vec::new();
            while c.time < start + period {
                let line = *table
                    .get(c.state, c.read())
                    .expect("proven loops never stop");
                if line.prints_figure() {
                    let f = (line.print - 1) as u8;
                    if c.time < start {
                        prefix.push(f);
                    } else {
                        block.push(f);
                    }
                }
                c.apply(&line);
            }
            Stream::Periodic { prefix, block }
        }
        _ => Stream::Running,
    }
}

pub fn figure(table: &Table, stream: &Stream, k: u64) -> u8 {
    match stream {
        Stream::Periodic { prefix, block } => {
            if (k as usize) <= prefix.len() {
                prefix[k as usize - 1]
            } else {
                let i = (k - 1 - prefix.len() as u64) % block.len() as u64;
                block[i as usize]
            }
        }
        Stream::Running => first_figures(table, k as usize)[k as usize - 1],
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Row {
    pub row: u64,
    pub dn: String,
    pub figure: u8,
    pub digit: u8,
}

pub fn rows(max_len: usize, max_rows: u64, limits: &Limits) -> Vec<Row> {
    let all = catalog(max_len);
    let mut out = Vec::new();
    let mut stack: Vec<Line> = Vec::new();

    fn rec(
        all: &[Line],
        room: usize,
        stack: &mut Vec<Line>,
        out: &mut Vec<Row>,
        max_rows: u64,
        limits: &Limits,
    ) {
        if out.len() as u64 >= max_rows {
            return;
        }
        if room == 0 {
            if !distinct(stack) {
                return;
            }
            let table = Table::new(stack).expect("distinct");
            if let (Verdict::Satisfactory, Some(proof)) = decide(&table, limits) {
                let row = out.len() as u64 + 1;
                let s = stream(&table, &proof);
                let f = figure(&table, &s, row);
                out.push(Row {
                    row,
                    dn: super::line::digits(stack),
                    figure: f,
                    digit: 1 - f,
                });
            }
            return;
        }
        for line in all {
            let l = line.width();
            if l > room || (room - l != 0 && room - l < 8) {
                continue;
            }
            stack.push(*line);
            rec(all, room - l, stack, out, max_rows, limits);
            stack.pop();
            if out.len() as u64 >= max_rows {
                return;
            }
        }
    }

    for len in 8..=max_len {
        rec(&all, len, &mut stack, &mut out, max_rows, limits);
    }
    out
}
