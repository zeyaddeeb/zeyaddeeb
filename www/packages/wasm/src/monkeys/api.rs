use super::census::{walk, Totals};
use super::decide::{decide, Limits, Proof, Side, Verdict};
use super::line::{distinct, Line, Move};
use super::machine::{Config, Table};
use super::rank::{Cores, Index};
use super::rows::{first_figures, stream, Stream};
use serde::Serialize;
use wasm_bindgen::prelude::*;

const SAMPLE: usize = 64;
const SAMPLE_STEPS: u64 = 4_000_000;
const FIGURE_CAP: u64 = 4_000_000;
const SCAN: usize = 4096;

fn proof_name(proof: &Proof) -> &'static str {
    match proof {
        Proof::Cycle { .. } => "cycle",
        Proof::Shift { .. } => "shift",
        Proof::Closed { .. } => "closed",
        Proof::Stuck { .. } => "stuck",
    }
}

fn normalize(input: &str) -> Result<String, usize> {
    input
        .chars()
        .filter(|c| !c.is_whitespace())
        .enumerate()
        .map(|(i, c)| match c.to_ascii_uppercase() {
            d @ '1'..='7' => Ok(d),
            'A' => Ok('1'),
            'C' => Ok('2'),
            'D' => Ok('3'),
            'L' => Ok('4'),
            'R' => Ok('5'),
            'N' => Ok('6'),
            ';' => Ok('7'),
            _ => Err(i),
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Part {
    Start,
    State,
    Read,
    Print,
    Step,
    Next,
}

#[derive(Serialize)]
struct Partial {
    part: Part,
    state: usize,
    read: usize,
    print: usize,
    step: Option<char>,
    next: usize,
    digits: String,
}

#[derive(Serialize)]
struct LineView {
    state: u16,
    read: u16,
    print: u16,
    step: char,
    next: u16,
    digits: String,
    figure: bool,
}

#[derive(Serialize)]
struct Reading {
    digits: String,
    letters: String,
    lines: Vec<LineView>,
    partial: Option<Partial>,
    complete: bool,
    machine: bool,
    clash: Option<[usize; 2]>,
    allowed: String,
    error: Option<usize>,
}

fn step_char(step: Move) -> char {
    match step {
        Move::Left => 'L',
        Move::Right => 'R',
        Move::Stay => 'N',
    }
}

fn view(line: &Line) -> LineView {
    LineView {
        state: line.state,
        read: line.read,
        print: line.print,
        step: step_char(line.step),
        next: line.next,
        digits: String::from_utf8(line.digits()).unwrap_or_default(),
        figure: line.prints_figure(),
    }
}

struct Reader {
    part: Part,
    broken: bool,
    counts: [usize; 4],
    step: Option<char>,
    start: usize,
}

impl Reader {
    fn new() -> Reader {
        Reader {
            part: Part::Start,
            broken: false,
            counts: [0; 4],
            step: None,
            start: 0,
        }
    }

    fn allowed(&self) -> &'static str {
        match self.part {
            Part::Start | Part::Step => "3",
            Part::State if self.counts[0] == 0 => "1",
            Part::State => "13",
            Part::Read => "23",
            Part::Print => "2456",
            Part::Next if self.counts[3] == 0 => "1",
            Part::Next => "17",
        }
    }

    fn feed(&mut self, d: char, at: usize) -> Option<Line> {
        match (self.part, d) {
            (Part::Start, '3') => {
                self.part = Part::State;
                self.counts = [0; 4];
                self.step = None;
                self.start = at;
            }
            (Part::State, '1') => self.counts[0] += 1,
            (Part::State, '3') if self.counts[0] > 0 => self.part = Part::Read,
            (Part::Read, '2') => self.counts[1] += 1,
            (Part::Read, '3') => self.part = Part::Print,
            (Part::Print, '2') => self.counts[2] += 1,
            (Part::Print, '4' | '5' | '6') => {
                self.step = Some(match d {
                    '4' => 'L',
                    '5' => 'R',
                    _ => 'N',
                });
                self.part = Part::Step;
            }
            (Part::Step, '3') => self.part = Part::Next,
            (Part::Next, '1') => self.counts[3] += 1,
            (Part::Next, '7') if self.counts[3] > 0 => {
                self.part = Part::Start;
                let step = match self.step {
                    Some('L') => Move::Left,
                    Some('R') => Move::Right,
                    _ => Move::Stay,
                };
                return Some(Line {
                    state: self.counts[0] as u16,
                    read: self.counts[1] as u16,
                    print: self.counts[2] as u16,
                    step,
                    next: self.counts[3] as u16,
                });
            }
            _ => {
                self.broken = true;
                return None;
            }
        }
        None
    }
}

#[wasm_bindgen]
pub fn monkeys_read(input: &str) -> String {
    let digits = match normalize(input) {
        Ok(d) => d,
        Err(at) => {
            return serde_json::to_string(&Reading {
                digits: String::new(),
                letters: String::new(),
                lines: Vec::new(),
                partial: None,
                complete: false,
                machine: false,
                clash: None,
                allowed: String::new(),
                error: Some(at),
            })
            .unwrap_or_default();
        }
    };
    let mut reader = Reader::new();
    let mut lines = Vec::new();
    let mut error = None;
    for (i, d) in digits.chars().enumerate() {
        if let Some(line) = reader.feed(d, i) {
            lines.push(line);
        }
        if reader.broken {
            error = Some(i);
            break;
        }
    }
    let partial = (reader.part != Part::Start && error.is_none()).then(|| Partial {
        part: reader.part,
        state: reader.counts[0],
        read: reader.counts[1],
        print: reader.counts[2],
        step: reader.step,
        next: reader.counts[3],
        digits: digits[reader.start..].to_string(),
    });
    let complete = error.is_none() && partial.is_none() && !lines.is_empty();
    let clash = (0..lines.len()).find_map(|j| {
        (0..j)
            .find(|&i| lines[i].key() == lines[j].key())
            .map(|i| [i, j])
    });
    let reading = Reading {
        letters: super::line::letters(&digits),
        lines: lines.iter().map(view).collect(),
        partial,
        complete,
        machine: complete && clash.is_none(),
        clash,
        allowed: if error.is_some() {
            String::new()
        } else {
            reader.allowed().to_string()
        },
        error,
        digits,
    };
    serde_json::to_string(&reading).unwrap_or_default()
}

fn machine(input: &str) -> Option<Vec<Line>> {
    let digits = normalize(input).ok()?;
    let lines = super::line::parse(&digits).ok()?;
    distinct(&lines).then_some(lines)
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum ProofView {
    Stuck {
        time: u64,
        state: u16,
        read: u16,
    },
    Cycle {
        start: u64,
        period: u64,
    },
    Shift {
        start: u64,
        period: u64,
        side: char,
        width: u64,
    },
    Closed {
        width: u64,
    },
}

#[derive(Serialize)]
struct Judgement {
    verdict: Verdict,
    proof: Option<ProofView>,
    figures: String,
    prefix: Option<String>,
    block: Option<String>,
}

fn sample(table: &Table, stream: Option<&Stream>, count: usize) -> Vec<u8> {
    if let Some(Stream::Periodic { prefix, block }) = stream {
        return prefix
            .iter()
            .chain(block.iter().cycle())
            .take(count)
            .copied()
            .collect();
    }
    let mut c = Config::start();
    let mut out = Vec::with_capacity(count);
    while out.len() < count && c.time < SAMPLE_STEPS {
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

fn bits(v: &[u8]) -> String {
    v.iter().map(|&b| if b == 0 { '0' } else { '1' }).collect()
}

#[wasm_bindgen]
pub fn monkeys_judge(input: &str) -> String {
    let Some(lines) = machine(input) else {
        return String::new();
    };
    let Some(table) = Table::new(&lines) else {
        return String::new();
    };
    let (verdict, proof) = decide(&table, &Limits::default());
    let view = proof.map(|p| match p {
        Proof::Stuck { time } => {
            let mut c = Config::start();
            for _ in 0..time {
                c.step(&table);
            }
            ProofView::Stuck {
                time,
                state: c.state,
                read: c.read() as u16,
            }
        }
        Proof::Cycle { start, period } => ProofView::Cycle { start, period },
        Proof::Shift {
            start,
            period,
            side,
            width,
        } => ProofView::Shift {
            start,
            period,
            side: match side {
                Side::Left => 'L',
                Side::Right => 'R',
            },
            width,
        },
        Proof::Closed { width } => ProofView::Closed { width },
    });
    let stream = proof.map(|p| stream(&table, &p));
    let figures = bits(&sample(&table, stream.as_ref(), SAMPLE));
    let (prefix, block) = match stream {
        Some(Stream::Periodic { prefix, block }) if verdict != Verdict::Stuck => {
            (Some(bits(&prefix)), Some(bits(&block)))
        }
        _ => (None, None),
    };
    serde_json::to_string(&Judgement {
        verdict,
        proof: view,
        figures,
        prefix,
        block,
    })
    .unwrap_or_default()
}

fn figure_at(table: &Table, s: &Stream, k: u64) -> Option<u8> {
    match s {
        Stream::Periodic { prefix, block } => {
            if k as usize <= prefix.len() {
                prefix.get(k as usize - 1).copied()
            } else if block.is_empty() {
                None
            } else {
                Some(block[((k - 1 - prefix.len() as u64) % block.len() as u64) as usize])
            }
        }
        Stream::Running => {
            if k > FIGURE_CAP {
                return None;
            }
            first_figures(table, k as usize)
                .get(k as usize - 1)
                .copied()
        }
    }
}

#[wasm_bindgen]
pub fn monkeys_figure(input: &str, k: &str) -> String {
    let (Some(lines), Ok(k)) = (machine(input), k.parse::<u64>()) else {
        return String::new();
    };
    if k == 0 {
        return String::new();
    }
    let Some(table) = Table::new(&lines) else {
        return String::new();
    };
    match decide(&table, &Limits::default()) {
        (Verdict::Satisfactory, Some(proof)) => figure_at(&table, &stream(&table, &proof), k)
            .map(|f| f.to_string())
            .unwrap_or_default(),
        _ => String::new(),
    }
}

#[wasm_bindgen]
pub struct MonkeysRun {
    table: Table,
    config: Config,
    stuck: bool,
    printed: Vec<u8>,
}

#[wasm_bindgen]
impl MonkeysRun {
    #[wasm_bindgen(constructor)]
    pub fn new(input: &str) -> Result<MonkeysRun, JsValue> {
        let lines = machine(input).ok_or_else(|| JsValue::from_str("not a machine"))?;
        let table = Table::new(&lines).ok_or_else(|| JsValue::from_str("not a machine"))?;
        Ok(MonkeysRun {
            table,
            config: Config::start(),
            stuck: false,
            printed: Vec::new(),
        })
    }

    pub fn step(&mut self, n: u32) -> u32 {
        let mut done = 0;
        while done < n && !self.stuck {
            let Some(&line) = self.table.get(self.config.state, self.config.read()) else {
                self.stuck = true;
                break;
            };
            if line.prints_figure() {
                self.printed.push((line.print - 1) as u8);
                if self.printed.len() > 4096 {
                    self.printed.drain(..2048);
                }
            }
            self.config.apply(&line);
            done += 1;
        }
        done
    }

    pub fn time(&self) -> f64 {
        self.config.time as f64
    }

    pub fn figures(&self) -> f64 {
        self.config.figures as f64
    }

    pub fn state(&self) -> u16 {
        self.config.state
    }

    pub fn head(&self) -> f64 {
        self.config.head as f64
    }

    pub fn reading(&self) -> u8 {
        self.config.read()
    }

    pub fn stuck(&self) -> bool {
        self.stuck || self.config.missing(&self.table).is_some()
    }

    pub fn lo(&self) -> f64 {
        self.config.lo as f64
    }

    pub fn hi(&self) -> f64 {
        self.config.hi as f64
    }

    pub fn cells(&self, from: f64, count: u32) -> Vec<u8> {
        let mut out = vec![0u8; count as usize];
        self.config.window(from as i64, &mut out);
        out
    }

    pub fn line(&self) -> i32 {
        self.table
            .lines()
            .iter()
            .position(|l| l.state == self.config.state && l.read == self.config.read() as u16)
            .map(|i| i as i32)
            .unwrap_or(-1)
    }

    pub fn last_figures(&self, count: u32) -> String {
        let n = self.printed.len().min(count as usize);
        bits(&self.printed[self.printed.len() - n..])
    }
}

#[derive(Serialize)]
struct RowView {
    row: String,
    digits: String,
    proof: &'static str,
    cells: String,
}

#[derive(Serialize)]
struct LengthView {
    length: usize,
    strings: String,
    machines: String,
    satisfactory: String,
    stuck: String,
    silent: String,
}

fn length_view(t: &Totals) -> LengthView {
    LengthView {
        length: t.length,
        strings: t.strings.to_string(),
        machines: t.machines.to_string(),
        satisfactory: t.satisfactory.to_string(),
        stuck: t.stuck.to_string(),
        silent: t.silent.to_string(),
    }
}

#[wasm_bindgen]
pub struct MonkeysList {
    index: Index,
}

#[wasm_bindgen]
impl MonkeysList {
    #[wasm_bindgen(constructor)]
    pub fn new(lmax: usize) -> MonkeysList {
        let lmax = lmax.clamp(9, 47);
        let mut found = Cores::default();
        walk(lmax, &Limits::default(), &mut found);
        MonkeysList {
            index: Index::new(lmax, found),
        }
    }

    pub fn depth(&self) -> usize {
        self.index.lmax
    }

    pub fn rows(&self) -> String {
        self.index.before[self.index.lmax + 1].to_string()
    }

    pub fn totals(&self) -> String {
        let rows: Vec<LengthView> = self.index.totals.iter().skip(1).map(length_view).collect();
        serde_json::to_string(&rows).unwrap_or_default()
    }

    pub fn below(&self, input: &str) -> String {
        machine(input)
            .and_then(|lines| self.index.below(&lines))
            .map(|n| n.to_string())
            .unwrap_or_default()
    }

    pub fn at(&self, row: &str) -> String {
        row.parse::<i128>()
            .ok()
            .and_then(|r| self.index.row_of(r))
            .map(|lines| super::line::digits(&lines))
            .unwrap_or_default()
    }

    fn satisfactory(seq: &[Line]) -> Option<(Table, Proof)> {
        let table = Table::new(seq)?;
        match decide(&table, &Limits::default()) {
            (Verdict::Satisfactory, Some(proof)) => Some((table, proof)),
            _ => None,
        }
    }

    fn next_row(&self, seq: &[Line], row: i128) -> Option<(Vec<Line>, Table, Proof)> {
        let mut current = seq.to_vec();
        for _ in 0..SCAN {
            current = self.index.after(&current)?;
            if let Some((table, proof)) = Self::satisfactory(&current) {
                return Some((current, table, proof));
            }
        }
        let jumped = self.index.row_of(row)?;
        let (table, proof) = Self::satisfactory(&jumped)?;
        Some((jumped, table, proof))
    }

    pub fn window(&self, row: &str, count: u32, column: &str, columns: u32) -> String {
        let (Ok(first), Ok(column)) = (row.parse::<i128>(), column.parse::<u64>()) else {
            return String::new();
        };
        let first = first.max(1);
        let column = column.max(1);
        let mut out = Vec::new();
        let mut current = self.index.row_of(first).and_then(|seq| {
            let (table, proof) = Self::satisfactory(&seq)?;
            Some((seq, table, proof))
        });
        let mut r = first;
        while let Some((seq, table, proof)) = current {
            let s = stream(&table, &proof);
            let cells = (0..columns as u64)
                .map(|i| match figure_at(&table, &s, column + i) {
                    Some(0) => '0',
                    Some(_) => '1',
                    None => '?',
                })
                .collect();
            out.push(RowView {
                row: r.to_string(),
                digits: super::line::digits(&seq),
                proof: proof_name(&proof),
                cells,
            });
            if out.len() >= count as usize {
                break;
            }
            r += 1;
            current = self.next_row(&seq, r);
        }
        serde_json::to_string(&out).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const TURING_I: &str = "31332531173113353111731113322531111731111335317";

    fn read(input: &str) -> Value {
        serde_json::from_str(&monkeys_read(input)).expect("json")
    }

    #[test]
    fn reads_turings_letters_as_his_number() {
        let r = read("DADDCRDAA;DAADDRDAAA;DAAADDCCRDAAAA;DAAAADDRDA;");
        assert_eq!(r["digits"], TURING_I);
        assert_eq!(r["lines"].as_array().map(Vec::len), Some(4));
        assert_eq!(r["complete"], true);
        assert_eq!(r["machine"], true);
        assert_eq!(r["allowed"], "3");
    }

    #[test]
    fn allows_only_keys_that_keep_the_grammar() {
        let steps = [
            ("", "3"),
            ("3", "1"),
            ("31", "13"),
            ("313", "23"),
            ("3133", "2456"),
            ("31334", "3"),
            ("313343", "1"),
            ("3133431", "17"),
            ("31334317", "3"),
        ];
        for (input, allowed) in steps {
            assert_eq!(read(input)["allowed"], allowed, "after {input:?}");
        }
        let broken = read("32");
        assert_eq!(broken["error"], 1);
        assert_eq!(broken["allowed"], "");
    }

    #[test]
    fn two_lines_for_one_key_are_not_a_machine() {
        let r = read("3133431731335317");
        assert_eq!(r["complete"], true);
        assert_eq!(r["machine"], false);
        assert_eq!(r["clash"], serde_json::json!([0, 1]));
        assert_eq!(monkeys_judge("3133431731335317"), "");
    }

    #[test]
    fn judges_turings_machine_circle_free_with_a_shift() {
        let j: Value = serde_json::from_str(&monkeys_judge(TURING_I)).expect("json");
        assert_eq!(j["verdict"], "satisfactory");
        assert_eq!(j["proof"]["kind"], "shift");
        assert!(j["figures"].as_str().is_some_and(|f| f.starts_with("0101")));
        assert_eq!(monkeys_figure(TURING_I, "1989134199"), "0");
        assert_eq!(monkeys_figure(TURING_I, "1989134200"), "1");
    }

    #[test]
    fn names_halting_and_silent_machines() {
        let halts: Value = serde_json::from_str(&monkeys_judge("3133253117")).expect("json");
        assert_eq!(halts["verdict"], "stuck");
        assert_eq!(halts["proof"]["state"], 2);
        let silent: Value = serde_json::from_str(&monkeys_judge("31334317")).expect("json");
        assert_eq!(silent["verdict"], "silent");
        assert_eq!(silent["figures"], "");
        assert_eq!(silent["block"], "");
    }

    #[test]
    fn small_list_matches_the_first_rows() {
        let list = MonkeysList::new(20);
        assert_eq!(list.at("1"), "313324317");
        assert_eq!(list.at("4"), "3133225317");
        assert_eq!(list.at("5"), "311334317313324317");
        assert_eq!(list.below("311334317313324317"), "4");
        let rows: Value = serde_json::from_str(&list.window("1", 6, "1", 6)).expect("json");
        let cells: Vec<&str> = rows
            .as_array()
            .expect("rows")
            .iter()
            .map(|r| r["cells"].as_str().expect("cells"))
            .collect();
        assert_eq!(cells[0], "000000");
        assert_eq!(cells[2], "111111");
        assert_eq!(rows[5]["row"], "6");
    }

    #[test]
    fn runs_a_machine_step_by_step() {
        let mut run = MonkeysRun::new(TURING_I).expect("machine");
        assert_eq!(run.line(), 0);
        assert_eq!(run.step(8), 8);
        assert_eq!(run.figures(), 4.0);
        assert_eq!(run.last_figures(4), "0101");
        assert!(!run.stuck());
    }
}
