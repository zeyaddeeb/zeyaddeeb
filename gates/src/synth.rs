use crate::{
    circuit::{Circuit, Gate, Op, Output},
    lrat::{Checked, Checker, ProofSink},
    method::{Breaks, Method, Preset},
    table::{Free, Table},
};
use rustsat::{
    solvers::{ControlSignal, Solve, SolverResult, Terminate},
    types::{Cl, Lit, TernaryVal},
};
use rustsat_cadical::{CaDiCaL, CaDiCaLClause, ClauseId, Config, TraceProof};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

#[derive(Clone, Copy)]
enum Wire {
    Constant(bool),
    Variable(i32),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cut {
    pub input: usize,
    pub fanout: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairCut {
    pub first: usize,
    pub second: usize,
    pub fanout: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SideCut {
    pub input: usize,
    pub value: bool,
    pub fanout: usize,
}

pub fn cuts(gates: usize, restricted: &[usize]) -> Vec<Cut> {
    restricted
        .iter()
        .enumerate()
        .filter(|&(_, &lower)| lower > 0)
        .map(|(input, &lower)| Cut {
            input,
            fanout: gates.saturating_sub(lower),
        })
        .collect()
}

pub fn side_cuts(gates: usize, restricted_sides: &[(usize, usize)]) -> Vec<SideCut> {
    let mut out = Vec::new();

    for (input, &(lo, hi)) in restricted_sides.iter().enumerate() {
        if lo > 0 {
            out.push(SideCut {
                input,
                value: false,
                fanout: gates.saturating_sub(lo),
            });
        }

        if hi > 0 {
            out.push(SideCut {
                input,
                value: true,
                fanout: gates.saturating_sub(hi),
            });
        }
    }

    out
}

pub fn pair_cuts(
    gates: usize,
    restricted: &[usize],
    restricted_pairs: &[(usize, usize, usize)],
) -> Vec<PairCut> {
    restricted_pairs
        .iter()
        .filter_map(|&(first, second, lower)| {
            if lower == 0 {
                return None;
            }

            let fanout = gates.saturating_sub(lower);
            let f1 = restricted
                .get(first)
                .copied()
                .filter(|&l| l > 0)
                .map(|l| gates.saturating_sub(l));
            let f2 = restricted
                .get(second)
                .copied()
                .filter(|&l| l > 0)
                .map(|l| gates.saturating_sub(l));

            if let (Some(a), Some(b)) = (f1, f2) {
                if a.saturating_add(b) <= fanout {
                    return None;
                }
            }

            Some(PairCut {
                first,
                second,
                fanout,
            })
        })
        .collect()
}

pub struct Encoding {
    pub table: Table,
    pub gates: usize,
    pub negated: bool,
    pub clauses: Vec<Vec<i32>>,
    pub variables: i32,
    selectors: Vec<Vec<(usize, usize, i32)>>,
    ops: Vec<[i32; 3]>,
    values: Vec<Vec<i32>>,
    reads: Vec<Vec<i32>>,
}

impl Encoding {
    pub fn new(table: Table, gates: usize) -> Self {
        Encoding::with_cuts(table, gates, &[])
    }

    pub fn with_cuts(table: Table, gates: usize, cuts: &[Cut]) -> Self {
        Encoding::build(table, gates, cuts, &Breaks::default())
    }

    pub fn build(table: Table, gates: usize, cuts: &[Cut], breaks: &Breaks) -> Self {
        Encoding::build_with_pairs(table, gates, cuts, &[], breaks)
    }

    pub fn build_with_pairs(
        table: Table,
        gates: usize,
        cuts: &[Cut],
        pair_cuts: &[PairCut],
        breaks: &Breaks,
    ) -> Self {
        Encoding::build_full(table, gates, cuts, &[], pair_cuts, breaks)
    }

    pub fn build_full(
        table: Table,
        gates: usize,
        cuts: &[Cut],
        side_cuts: &[SideCut],
        pair_cuts: &[PairCut],
        breaks: &Breaks,
    ) -> Self {
        assert!(gates >= 1, "an encoding needs at least one gate");

        let inputs = table.inputs as usize;
        let rows = table.rows() as usize;
        let negated = table.get(0);
        let target = if negated { table.not() } else { table };

        let mut encoding = Encoding {
            table,
            gates,
            negated,
            clauses: Vec::new(),
            variables: 0,
            selectors: Vec::with_capacity(gates),
            ops: Vec::with_capacity(gates),
            values: Vec::with_capacity(gates),
            reads: vec![vec![0; inputs]; gates],
        };

        for gate in 0..gates {
            let node = inputs + gate;
            let is_last = gate + 1 == gates;

            let pairs = if gates >= 2 && is_last {
                let prev = inputs + gates - 2;
                (0..prev).map(|a| (a, prev, encoding.fresh())).collect()
            } else {
                (0..node)
                    .flat_map(|a| (a + 1..node).map(move |b| (a, b)))
                    .map(|(a, b)| (a, b, encoding.fresh()))
                    .collect()
            };

            let ops = [encoding.fresh(), encoding.fresh(), encoding.fresh()];
            let values = if is_last {
                Vec::new()
            } else {
                (0..rows)
                    .map(|row| if row == 0 { 0 } else { encoding.fresh() })
                    .collect()
            };

            encoding.selectors.push(pairs);
            encoding.ops.push(ops);
            encoding.values.push(values);
        }

        for gate in 0..gates {
            encoding.gate(gate, rows, target);
        }

        for gate in 0..gates.saturating_sub(2) {
            encoding.used(gate);
        }

        let mut need_reads = vec![false; inputs];
        for (input, needed) in need_reads.iter_mut().enumerate() {
            if table.depends_on(input as u8) {
                *needed = true;
            }
        }
        for cut in cuts {
            if cut.input < inputs {
                need_reads[cut.input] = true;
            }
        }
        if breaks.cascade_cuts {
            for cut in side_cuts {
                if cut.input < inputs {
                    need_reads[cut.input] = true;
                }
            }
        }
        if breaks.pair_cuts {
            for cut in pair_cuts {
                if cut.first < inputs {
                    need_reads[cut.first] = true;
                }
                if cut.second < inputs {
                    need_reads[cut.second] = true;
                }
            }
        }

        encoding.build_reads(&need_reads);
        encoding.input_used();

        if breaks.amo {
            encoding.amo();
        }

        if breaks.distinct {
            encoding.distinct();
        }

        if breaks.colex {
            encoding.colex();
        }

        if breaks.op_order {
            encoding.op_order(breaks.distinct);
        }

        if breaks.reapply {
            encoding.reapply();
        }

        if breaks.symmetry {
            encoding.symmetry();
        }

        if breaks.automorphism {
            encoding.automorphism();
        }

        if breaks.dual_op {
            encoding.dual_op();
        }

        let cascaded = breaks.cascade_cuts && !side_cuts.is_empty() && gates >= 2;

        for cut in cuts {
            if cascaded
                && side_cuts
                    .iter()
                    .any(|sc| sc.input == cut.input && sc.fanout <= cut.fanout)
            {
                continue;
            }

            let readers = encoding.input_readers(cut.input);
            encoding.at_most(&readers, cut.fanout);
        }

        if cascaded {
            encoding.cascade_cuts(side_cuts, breaks.reapply);
        }

        if breaks.pair_cuts {
            encoding.encode_pair_cuts(pair_cuts);
        }

        encoding
    }

    fn build_reads(&mut self, needed: &[bool]) {
        for (input, &need) in needed.iter().enumerate() {
            if !need {
                continue;
            }

            for gate in 0..self.gates {
                let sels: Vec<i32> = self.selectors[gate]
                    .iter()
                    .filter(|&&(a, b, _)| a == input || b == input)
                    .map(|&(_, _, selector)| selector)
                    .collect();

                if sels.is_empty() {
                    continue;
                }

                if sels.len() == 1 {
                    self.reads[gate][input] = sels[0];
                    continue;
                }

                let var = self.fresh();

                for &selector in &sels {
                    self.clauses.push(vec![-selector, var]);
                }

                let mut reverse = Vec::with_capacity(1 + sels.len());
                reverse.push(-var);
                reverse.extend_from_slice(&sels);
                self.clauses.push(reverse);

                self.reads[gate][input] = var;
            }
        }
    }

    fn input_readers(&self, input: usize) -> Vec<i32> {
        (0..self.gates)
            .filter_map(|gate| {
                let var = self.reads[gate][input];
                (var != 0).then_some(var)
            })
            .collect()
    }

    fn input_used(&mut self) {
        for input in 0..self.table.inputs as usize {
            if !self.table.depends_on(input as u8) {
                continue;
            }

            let readers = self.input_readers(input);

            if !readers.is_empty() {
                self.clauses.push(readers);
            }
        }
    }

    fn encode_pair_cuts(&mut self, pair_cuts: &[PairCut]) {
        for cut in pair_cuts {
            if cut.fanout == 0 {
                for input in [cut.first, cut.second] {
                    for var in self.input_readers(input) {
                        self.clauses.push(vec![-var]);
                    }
                }
                continue;
            }

            let mut readers = Vec::with_capacity(self.gates);

            for gate in 0..self.gates {
                let r1 = self.reads[gate][cut.first];
                let r2 = self.reads[gate][cut.second];

                match (r1 != 0, r2 != 0) {
                    (false, false) => {}
                    (true, false) => readers.push(r1),
                    (false, true) => readers.push(r2),
                    (true, true) => {
                        let both = self.fresh();
                        self.clauses.push(vec![-r1, both]);
                        self.clauses.push(vec![-r2, both]);
                        readers.push(both);
                    }
                }
            }

            self.at_most(&readers, cut.fanout);
        }
    }

    fn cascade_cuts(&mut self, side_cuts: &[SideCut], has_reapply: bool) {
        let inputs = self.table.inputs as usize;

        if !has_reapply {
            for first in 0..self.gates - 1 {
                let node = inputs + first;

                for second in first + 1..self.gates {
                    for &(x, y, later) in &self.selectors[second].clone() {
                        let other = if x == node {
                            y
                        } else if y == node {
                            x
                        } else {
                            continue;
                        };

                        if other >= inputs {
                            continue;
                        }

                        for &(a, b, earlier) in &self.selectors[first].clone() {
                            if a == other || b == other {
                                self.clauses.push(vec![-earlier, -later]);
                            }
                        }
                    }
                }
            }
        }

        for cut in side_cuts {
            let mut readers = self.input_readers(cut.input);

            if cut.fanout == 0 {
                self.at_most(&readers, 0);
                continue;
            }

            let cascade = self.fresh();

            for gate in 0..self.gates - 1 {
                let [on01, on10, on11] = self.ops[gate];

                for &(a, b, selector) in &self.selectors[gate].clone() {
                    if !cut.value {
                        if a == cut.input {
                            self.clauses.push(vec![-selector, on01, cascade]);
                        }
                        if b == cut.input {
                            self.clauses.push(vec![-selector, on10, cascade]);
                        }
                    } else {
                        if a == cut.input {
                            self.clauses.push(vec![-selector, on10, on11, cascade]);
                            self.clauses.push(vec![-selector, -on10, -on11, cascade]);
                        }
                        if b == cut.input {
                            self.clauses.push(vec![-selector, on01, on11, cascade]);
                            self.clauses.push(vec![-selector, -on01, -on11, cascade]);
                        }
                    }
                }
            }

            readers.push(cascade);
            self.at_most(&readers, cut.fanout);
        }
    }

    fn at_most(&mut self, literals: &[i32], bound: usize) {
        let count = literals.len();

        if bound >= count {
            return;
        }

        if bound == 0 {
            for &literal in literals {
                self.clauses.push(vec![-literal]);
            }

            return;
        }

        let counter: Vec<Vec<i32>> = (0..count - 1)
            .map(|_| (0..bound).map(|_| self.fresh()).collect())
            .collect();

        self.clauses.push(vec![-literals[0], counter[0][0]]);

        for &above in &counter[0][1..] {
            self.clauses.push(vec![-above]);
        }

        for at in 1..count - 1 {
            self.clauses.push(vec![-literals[at], counter[at][0]]);
            self.clauses.push(vec![-counter[at - 1][0], counter[at][0]]);

            for level in 1..bound {
                self.clauses.push(vec![
                    -literals[at],
                    -counter[at - 1][level - 1],
                    counter[at][level],
                ]);
                self.clauses
                    .push(vec![-counter[at - 1][level], counter[at][level]]);
            }

            self.clauses
                .push(vec![-literals[at], -counter[at - 1][bound - 1]]);
        }

        self.clauses
            .push(vec![-literals[count - 1], -counter[count - 2][bound - 1]]);
    }

    fn fresh(&mut self) -> i32 {
        self.variables += 1;
        self.variables
    }

    fn wire(&self, node: usize, row: usize) -> Wire {
        let inputs = self.table.inputs as usize;

        if node < inputs {
            Wire::Constant(row >> node & 1 == 1)
        } else if row == 0 {
            Wire::Constant(false)
        } else {
            Wire::Variable(self.values[node - inputs][row])
        }
    }

    fn gate(&mut self, gate: usize, rows: usize, target: Table) {
        let [on01, on10, on11] = self.ops[gate];
        let is_last = gate + 1 == self.gates;

        self.clauses.push(vec![on01, on10, on11]);
        self.clauses.push(vec![on01, -on10, -on11]);
        self.clauses.push(vec![-on01, on10, -on11]);

        let pairs = self.selectors[gate].clone();

        self.clauses
            .push(pairs.iter().map(|&(_, _, selector)| selector).collect());

        for (a, b, selector) in pairs {
            for row in 1..rows {
                let out = if is_last {
                    Wire::Constant(target.get(row as u32))
                } else {
                    Wire::Variable(self.values[gate][row])
                };

                for (p, q) in [(false, false), (false, true), (true, false), (true, true)] {
                    let mut premise = vec![-selector];

                    let fits = [(self.wire(a, row), p), (self.wire(b, row), q)]
                        .into_iter()
                        .all(|(wire, wanted)| match wire {
                            Wire::Constant(value) => value == wanted,
                            Wire::Variable(variable) => {
                                premise.push(if wanted { -variable } else { variable });

                                true
                            }
                        });

                    if !fits {
                        continue;
                    }

                    let op = match (p, q) {
                        (false, false) => None,
                        (false, true) => Some(on01),
                        (true, false) => Some(on10),
                        (true, true) => Some(on11),
                    };

                    match (op, out) {
                        (None, Wire::Variable(out)) => {
                            premise.push(-out);
                            self.clauses.push(premise);
                        }
                        (None, Wire::Constant(true)) => {
                            self.clauses.push(premise);
                        }
                        (None, Wire::Constant(false)) => {}
                        (Some(bit), Wire::Variable(out)) => {
                            let mut high = premise.clone();
                            let mut low = premise;

                            high.extend([-out, bit]);
                            low.extend([out, -bit]);
                            self.clauses.push(high);
                            self.clauses.push(low);
                        }
                        (Some(bit), Wire::Constant(wanted)) => {
                            premise.push(if wanted { bit } else { -bit });
                            self.clauses.push(premise);
                        }
                    }
                }
            }
        }
    }

    fn distinct(&mut self) {
        const NORMAL: [[bool; 3]; 5] = [
            [false, false, true],
            [false, true, false],
            [true, false, false],
            [true, true, false],
            [true, true, true],
        ];

        for first in 0..self.gates {
            for second in first + 1..self.gates {
                for &(a, b, earlier) in &self.selectors[first].clone() {
                    let Some(&(_, _, later)) = self.selectors[second]
                        .iter()
                        .find(|&&(x, y, _)| (x, y) == (a, b))
                    else {
                        continue;
                    };

                    for bits in NORMAL {
                        let mut clause = vec![-earlier, -later];

                        for gate in [first, second] {
                            for (bit, &on) in self.ops[gate].iter().zip(&bits) {
                                clause.push(if on { -bit } else { *bit });
                            }
                        }

                        self.clauses.push(clause);
                    }
                }
            }
        }
    }

    fn colex(&mut self) {
        let inputs = self.table.inputs as usize;

        for first in 0..self.gates.saturating_sub(2) {
            let node = inputs + first;

            for &(a, b, earlier) in &self.selectors[first].clone() {
                for &(x, y, later) in &self.selectors[first + 1].clone() {
                    if x == node || y == node {
                        continue;
                    }

                    if (y, x) < (b, a) {
                        self.clauses.push(vec![-earlier, -later]);
                    }
                }
            }
        }
    }

    fn reapply(&mut self) {
        let inputs = self.table.inputs as usize;

        for first in 0..self.gates {
            let node = inputs + first;

            for second in first + 1..self.gates {
                for &(x, y, later) in &self.selectors[second].clone() {
                    let other = if x == node {
                        y
                    } else if y == node {
                        x
                    } else {
                        continue;
                    };

                    for &(a, b, earlier) in &self.selectors[first].clone() {
                        if a == other || b == other {
                            self.clauses.push(vec![-earlier, -later]);
                        }
                    }
                }
            }
        }
    }

    fn amo(&mut self) {
        for gate in 0..self.gates {
            let selectors: Vec<i32> = self.selectors[gate]
                .iter()
                .map(|&(_, _, selector)| selector)
                .collect();

            if selectors.len() <= 6 {
                for i in 0..selectors.len() {
                    for j in i + 1..selectors.len() {
                        self.clauses.push(vec![-selectors[i], -selectors[j]]);
                    }
                }
            } else {
                self.at_most(&selectors, 1);
            }
        }
    }

    fn op_order(&mut self, has_distinct: bool) {
        const NORMAL: [[bool; 3]; 5] = [
            [false, false, true],
            [false, true, false],
            [true, false, false],
            [true, true, false],
            [true, true, true],
        ];

        for first in 0..self.gates.saturating_sub(2) {
            for &(a, b, earlier) in &self.selectors[first].clone() {
                let Some(&(_, _, later)) = self.selectors[first + 1]
                    .iter()
                    .find(|&&(x, y, _)| (x, y) == (a, b))
                else {
                    continue;
                };

                for (p, earlier_bits) in NORMAL.iter().enumerate() {
                    let limit = if has_distinct { p } else { p + 1 };

                    for later_bits in NORMAL.iter().take(limit) {
                        let mut clause = vec![-earlier, -later];

                        for (bit, &on) in self.ops[first].iter().zip(earlier_bits) {
                            clause.push(if on { -bit } else { *bit });
                        }

                        for (bit, &on) in self.ops[first + 1].iter().zip(later_bits) {
                            clause.push(if on { -bit } else { *bit });
                        }

                        self.clauses.push(clause);
                    }
                }
            }
        }
    }

    fn symmetry(&mut self) {
        let pairs = self.table.adjacent_symmetric_pairs();

        if pairs.is_empty() {
            return;
        }

        let inputs = self.table.inputs as usize;
        let mut seen: Vec<Option<Vec<i32>>> = vec![None; inputs];

        for (i, j) in pairs {
            if self.gates > 1 && seen[i].is_none() {
                let mut prefix = Vec::with_capacity(self.gates - 1);

                prefix.push(self.reads[0][i]);

                for gate in 1..self.gates - 1 {
                    let prev = prefix[gate - 1];
                    let cur = self.reads[gate][i];

                    let next = match (prev != 0, cur != 0) {
                        (false, false) => 0,
                        (true, false) => prev,
                        (false, true) => cur,
                        (true, true) => {
                            let s = self.fresh();
                            self.clauses.push(vec![-prev, s]);
                            self.clauses.push(vec![-cur, s]);
                            self.clauses.push(vec![-s, prev, cur]);
                            s
                        }
                    };

                    prefix.push(next);
                }

                seen[i] = Some(prefix);
            }

            for gate in 0..self.gates {
                let prev_seen = if gate == 0 {
                    0
                } else {
                    seen[i].as_ref().map_or(0, |prefix| prefix[gate - 1])
                };

                for &(x, y, selector) in &self.selectors[gate].clone() {
                    let reads_j = x == j || y == j;
                    let reads_i = x == i || y == i;

                    if reads_j && !reads_i {
                        if prev_seen == 0 {
                            self.clauses.push(vec![-selector]);
                        } else {
                            self.clauses.push(vec![-selector, prev_seen]);
                        }
                    }
                }
            }
        }
    }

    fn automorphism(&mut self) {
        let blocked = self.table.gate0_orbit_blocked();

        if blocked.is_empty() {
            return;
        }

        for &(a, b, selector) in &self.selectors[0].clone() {
            if blocked.contains(&(a, b)) {
                self.clauses.push(vec![-selector]);
            }
        }
    }

    fn dual_op(&mut self) {
        if !self.table.complement_symmetric() {
            return;
        }

        let [on01, on10, on11] = self.ops[0];

        self.clauses.push(vec![-on01, on10]);
        self.clauses.push(vec![-on01, -on11]);
    }

    fn used(&mut self, gate: usize) {
        let node = self.table.inputs as usize + gate;

        let readers = self.selectors[gate + 1..]
            .iter()
            .flatten()
            .filter(|&&(a, b, _)| a == node || b == node)
            .map(|&(_, _, selector)| selector)
            .collect();

        self.clauses.push(readers);
    }

    fn circuit(&self, solver: &CaDiCaL) -> anyhow::Result<Circuit> {
        let truth = |variable: i32| -> anyhow::Result<bool> {
            Ok(solver.lit_val(Lit::from_ipasir(variable)?)? == TernaryVal::True)
        };

        let mut gates = Vec::with_capacity(self.gates);

        for gate in 0..self.gates {
            let &(a, b, _) = self.selectors[gate]
                .iter()
                .find(|&&(_, _, selector)| truth(selector).unwrap_or(false))
                .ok_or_else(|| anyhow::anyhow!("gate {gate} has no inputs"))?;

            let [on01, on10, on11] = self.ops[gate];
            let op = Op::from_bits(truth(on01)?, truth(on10)?, truth(on11)?)
                .ok_or_else(|| anyhow::anyhow!("gate {gate} is trivial"))?;

            gates.push(Gate { a, b, op });
        }

        Ok(Circuit {
            inputs: self.table.inputs,
            output: Output::Node {
                node: self.table.inputs as usize + self.gates - 1,
                negated: self.negated,
            },
            gates,
        })
    }
}

pub const KEEP_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct Budget {
    pub limit: Duration,
    pub cancel: Arc<AtomicBool>,
    pub progress: Arc<AtomicU64>,
    pub proofs: PathBuf,
}

impl Budget {
    pub fn new(limit: Duration, proofs: impl AsRef<Path>) -> Self {
        Budget {
            limit,
            cancel: Arc::new(AtomicBool::new(false)),
            progress: Arc::new(AtomicU64::new(0)),
            proofs: proofs.as_ref().to_path_buf(),
        }
    }
}

struct Capped {
    inner: BufWriter<File>,
    written: u64,
    overflowed: bool,
}

impl Write for Capped {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if self.overflowed || self.written + buf.len() as u64 > KEEP_BYTES {
            self.overflowed = true;

            return Ok(buf.len());
        }

        self.written += buf.len() as u64;
        self.inner.write_all(buf)?;

        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

impl ProofSink for Capped {
    fn overflowed(&self) -> bool {
        self.overflowed
    }
}

pub const PROOF_FAILED: &str = "the solver said no, but its proof failed:";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Outcome {
    Found { circuit: Circuit },
    Impossible { proof: Proof },
    Unknown { reason: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proof {
    pub lemmas: u64,
    pub hints: u64,
    pub bytes: u64,
    pub check_millis: u64,
    pub file: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub gates: usize,
    pub variables: i32,
    pub clauses: usize,
    pub millis: u64,
    pub outcome: Outcome,
    #[serde(default)]
    pub cuts: Vec<Cut>,
    #[serde(default)]
    pub pair_cuts: Vec<PairCut>,
    #[serde(default = "first_method")]
    pub method: u64,
}

fn first_method() -> u64 {
    1
}

fn literal(variable: i32) -> anyhow::Result<Lit> {
    Ok(Lit::from_ipasir(variable)?)
}

static WRITING: AtomicU64 = AtomicU64::new(0);

struct Tracer {
    checker: Checker<Capped>,
    progress: Arc<AtomicU64>,
    lit_buf: Vec<i32>,
    hint_buf: Vec<i64>,
}

impl Tracer {
    fn fill_literals(&mut self, clause: &CaDiCaLClause) {
        self.lit_buf.clear();
        self.lit_buf
            .extend(clause.iter().map(|literal| literal.to_ipasir()));
    }
}

impl TraceProof for Tracer {
    fn add_original_clause(
        &mut self,
        id: ClauseId,
        _redundant: bool,
        clause: &CaDiCaLClause,
        _restored: bool,
    ) {
        self.fill_literals(clause);
        self.checker.original(id.0, &self.lit_buf);
    }

    fn add_derived_clause(
        &mut self,
        id: ClauseId,
        _redundant: bool,
        clause: &CaDiCaLClause,
        antecedents: &[ClauseId],
    ) {
        self.fill_literals(clause);
        self.hint_buf.clear();
        self.hint_buf.extend(antecedents.iter().map(|hint| hint.0));

        self.checker.derived(id.0, &self.lit_buf, &self.hint_buf);
        self.progress.fetch_add(1, Ordering::Relaxed);
    }

    fn delete_clause(&mut self, id: ClauseId, _redundant: bool, _clause: &CaDiCaLClause) {
        self.checker.delete(id.0);
    }
}

pub fn dimacs(encoding: &Encoding, path: &Path) -> std::io::Result<()> {
    let mut out = BufWriter::new(File::create(path)?);

    writeln!(
        out,
        "p cnf {} {}",
        encoding.variables,
        encoding.clauses.len()
    )?;

    for clause in &encoding.clauses {
        for literal in clause {
            write!(out, "{literal} ")?;
        }

        writeln!(out, "0")?;
    }

    out.flush()
}

pub fn attempt(table: Table, gates: usize, budget: &Budget, keep: bool) -> anyhow::Result<Attempt> {
    attempt_with(table, gates, budget, keep, &[], &Method::default())
}

fn configuration(preset: Preset) -> Config {
    match preset {
        Preset::Default => Config::Default,
        Preset::Plain => Config::Plain,
        Preset::Sat => Config::Sat,
        Preset::Unsat => Config::Unsat,
    }
}

pub fn attempt_with(
    table: Table,
    gates: usize,
    budget: &Budget,
    keep: bool,
    cuts: &[Cut],
    method: &Method,
) -> anyhow::Result<Attempt> {
    attempt_with_pairs(table, gates, budget, keep, cuts, &[], method)
}

pub fn attempt_with_pairs(
    table: Table,
    gates: usize,
    budget: &Budget,
    keep: bool,
    cuts: &[Cut],
    pair_cuts: &[PairCut],
    method: &Method,
) -> anyhow::Result<Attempt> {
    attempt_full(table, gates, budget, keep, cuts, &[], pair_cuts, method)
}

#[allow(clippy::too_many_arguments)]
pub fn attempt_full(
    table: Table,
    gates: usize,
    budget: &Budget,
    keep: bool,
    cuts: &[Cut],
    side_cuts: &[SideCut],
    pair_cuts: &[PairCut],
    method: &Method,
) -> anyhow::Result<Attempt> {
    let began = Instant::now();
    let applied_pairs = if method.breaks.pair_cuts {
        pair_cuts
    } else {
        &[]
    };
    let applied_sides = if method.breaks.cascade_cuts {
        side_cuts
    } else {
        &[]
    };
    let encoding = Encoding::build_full(
        table,
        gates,
        cuts,
        applied_sides,
        applied_pairs,
        &method.breaks,
    );

    let stem = format!("{}-{}-{}", table.inputs, table.hex(), gates);
    let (path, file) = if keep {
        std::fs::create_dir_all(&budget.proofs)?;

        let path = budget.proofs.join(format!(
            "{stem}.{}.partial",
            WRITING.fetch_add(1, Ordering::Relaxed)
        ));
        let file = Capped {
            inner: BufWriter::new(File::create(&path)?),
            written: 0,
            overflowed: false,
        };

        (Some(path), Some(file))
    } else {
        (None, None)
    };

    let mut clean = method.clone();

    clean.sanitize();

    let mut solver = CaDiCaL::default();

    solver.set_configuration(configuration(clean.preset))?;

    for (name, &value) in &clean.options {
        solver.set_option(name, value)?;
    }

    let handle = solver.connect_proof_tracer(
        Tracer {
            checker: Checker::new(&encoding.clauses, file),
            progress: budget.progress.clone(),
            lit_buf: Vec::with_capacity(64),
            hint_buf: Vec::with_capacity(64),
        },
        true,
    );

    let mut clause_buf: Vec<Lit> = Vec::with_capacity(64);

    for clause in &encoding.clauses {
        clause_buf.clear();

        for &variable in clause {
            clause_buf.push(literal(variable)?);
        }

        solver.add_clause_ref(Cl::new(&clause_buf))?;
    }

    let deadline = began + budget.limit;
    let cancel = budget.cancel.clone();

    solver.attach_terminator(move || {
        if cancel.load(Ordering::Relaxed) || Instant::now() >= deadline {
            ControlSignal::Terminate
        } else {
            ControlSignal::Continue
        }
    });

    let result = solver.solve()?;
    let circuit = match result {
        SolverResult::Sat => Some(encoding.circuit(&solver)?),
        _ => None,
    };

    let tracer = solver
        .disconnect_proof_tracer(handle)
        .map_err(|_| anyhow::anyhow!("the proof tracer was not connected"))?;

    drop(solver);

    let flushing = Instant::now();
    let (checked, out) = tracer.checker.finish_with_output();
    let checked: Result<Checked, String> = checked;
    let complete = out.is_some_and(|out| !out.overflowed);
    let flush_millis = flushing.elapsed().as_millis() as u64;

    let outcome = match result {
        SolverResult::Sat => {
            if let Some(path) = &path {
                let _ = std::fs::remove_file(path);
            }

            let circuit = circuit.expect("a satisfiable result has a circuit");

            if circuit.evaluate() != table || !circuit.well_formed() {
                anyhow::bail!("the solver's circuit does not compute {table}");
            }

            Outcome::Found { circuit }
        }
        SolverResult::Unsat => match checked {
            Ok(checked) => {
                let (bytes, file) = match (&path, complete) {
                    (Some(path), true) => {
                        let bytes = std::fs::metadata(path)?.len();

                        std::fs::rename(path, budget.proofs.join(format!("{stem}.lrat")))?;
                        dimacs(&encoding, &budget.proofs.join(format!("{stem}.cnf")))?;

                        (bytes, Some(stem.clone()))
                    }
                    (Some(path), false) => {
                        let _ = std::fs::remove_file(path);

                        (0, None)
                    }
                    (None, _) => (0, None),
                };

                Outcome::Impossible {
                    proof: Proof {
                        lemmas: checked.lemmas,
                        hints: checked.hints,
                        bytes,
                        check_millis: checked.check_millis.saturating_add(flush_millis),
                        file,
                    },
                }
            }
            Err(error) => {
                if let Some(path) = &path {
                    let _ = std::fs::remove_file(path);
                }

                Outcome::Unknown {
                    reason: format!("{PROOF_FAILED} {error}"),
                }
            }
        },
        SolverResult::Interrupted => {
            if let Some(path) = &path {
                let _ = std::fs::remove_file(path);
            }

            Outcome::Unknown {
                reason: if budget.cancel.load(Ordering::Relaxed) {
                    "cancelled".into()
                } else {
                    format!("no answer within {} s", budget.limit.as_secs())
                },
            }
        }
    };

    Ok(Attempt {
        gates,
        variables: encoding.variables,
        clauses: encoding.clauses.len(),
        millis: began.elapsed().as_millis() as u64,
        outcome,
        cuts: cuts.to_vec(),
        pair_cuts: applied_pairs.to_vec(),
        method: method.version,
    })
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Exact {
    pub table: Table,
    pub free: Option<Free>,
    pub size: Option<usize>,
    pub lower: usize,
    pub circuit: Option<Circuit>,
    pub attempts: Vec<Attempt>,
}

pub fn exact(table: Table, budget: &Budget, ceiling: usize) -> anyhow::Result<Exact> {
    exact_with(table, budget, ceiling, &[], &Method::default())
}

pub fn exact_with(
    table: Table,
    budget: &Budget,
    ceiling: usize,
    restricted: &[usize],
    method: &Method,
) -> anyhow::Result<Exact> {
    let mut exact = Exact {
        table,
        free: table.free(),
        size: None,
        lower: 0,
        circuit: None,
        attempts: Vec::new(),
    };

    if let Some(free) = exact.free {
        exact.size = Some(0);
        exact.circuit = Some(Circuit {
            inputs: table.inputs,
            gates: Vec::new(),
            output: match free {
                Free::Constant(value) => Output::Constant { value },
                Free::Input { index, negated } => Output::Node {
                    node: index as usize,
                    negated,
                },
            },
        });

        return Ok(exact);
    }

    exact.lower = 1;

    for gates in 1..=ceiling {
        let tried = attempt_with(
            table,
            gates,
            budget,
            false,
            &cuts(gates, restricted),
            method,
        )?;
        let outcome = tried.outcome.clone();

        exact.attempts.push(tried);

        match outcome {
            Outcome::Impossible { .. } => exact.lower = gates + 1,
            Outcome::Found { circuit } => {
                exact.size = Some(gates);
                exact.circuit = Some(circuit);

                break;
            }
            Outcome::Unknown { .. } => break,
        }
    }

    Ok(exact)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn budget() -> Budget {
        Budget::new(
            Duration::from_secs(60),
            std::env::temp_dir().join(format!("gates-synth-{}", std::process::id())),
        )
    }

    fn size(table: Table) -> usize {
        exact(table, &budget(), 9).unwrap().size.unwrap()
    }

    #[test]
    fn xor_of_n_needs_n_minus_one() {
        for n in 2..=4 {
            assert_eq!(
                size(Table::from_fn(n, |row| row.count_ones() % 2 == 1)),
                n as usize - 1
            );
        }
    }

    #[test]
    fn and_of_n_needs_n_minus_one() {
        for n in 2..=4 {
            let all = (1u32 << n) - 1;

            assert_eq!(size(Table::from_fn(n, |row| row == all)), n as usize - 1);
        }
    }

    #[test]
    fn majority_of_three_needs_four() {
        assert_eq!(size(Table::from_fn(3, |row| row.count_ones() >= 2)), 4);
    }

    #[test]
    fn negated_outputs_are_free() {
        let nand = Table::from_fn(2, |row| row != 3);

        assert_eq!(size(nand), 1);
    }

    #[test]
    fn every_no_carries_a_checked_proof() {
        let majority = Table::from_fn(3, |row| row.count_ones() >= 2);
        let found = exact(majority, &budget(), 9).unwrap();

        assert_eq!(found.attempts.len(), 4);

        for attempt in &found.attempts[..3] {
            assert!(
                matches!(&attempt.outcome, Outcome::Impossible { proof } if proof.lemmas > 0),
                "{attempt:?}"
            );
        }

        assert_eq!(found.circuit.unwrap().evaluate(), majority);
    }

    fn satisfiable(clauses: &[Vec<i32>], variables: i32) -> bool {
        (0u64..1 << variables).any(|bits| {
            clauses.iter().all(|clause| {
                clause.iter().any(|&literal| {
                    let value = bits >> (literal.unsigned_abs() - 1) & 1 == 1;

                    value == (literal > 0)
                })
            })
        })
    }

    #[test]
    fn the_counter_allows_exactly_the_bound() {
        for count in 1..=5usize {
            for bound in 0..=count {
                for pattern in 0u32..1 << count {
                    let mut encoding = Encoding::new(Table::from_fn(2, |row| row == 3), 1);
                    let start = encoding.variables;

                    encoding.clauses.clear();

                    let literals: Vec<i32> = (1..=count as i32).map(|i| start + i).collect();

                    encoding.variables = start + count as i32;
                    encoding.at_most(&literals, bound);

                    for (at, &literal) in literals.iter().enumerate() {
                        encoding.clauses.push(vec![if pattern >> at & 1 == 1 {
                            literal
                        } else {
                            -literal
                        }]);
                    }

                    let shifted: Vec<Vec<i32>> = encoding
                        .clauses
                        .iter()
                        .map(|clause| {
                            clause
                                .iter()
                                .map(|&l| l.signum() * (l.abs() - start))
                                .collect()
                        })
                        .collect();

                    assert_eq!(
                        satisfiable(&shifted, encoding.variables - start),
                        pattern.count_ones() as usize <= bound,
                        "count {count}, bound {bound}, pattern {pattern:b}"
                    );
                }
            }
        }
    }

    #[test]
    fn restriction_cuts_keep_every_answer() {
        let budget = budget();

        for table in [
            Table::from_fn(4, |row| row.count_ones() % 3 == 0),
            Table::from_fn(4, |row| [2, 3, 5, 7, 11, 13].contains(&row)),
            Table::from_fn(4, |row| row.count_ones() >= 2),
        ] {
            let restricted: Vec<usize> = (0..4)
                .map(|input| {
                    [false, true]
                        .iter()
                        .map(|&value| size(table.restrict(input, value)))
                        .max()
                        .unwrap_or(0)
                })
                .collect();

            let plain = exact(table, &budget, 9).unwrap();
            let cut = exact_with(table, &budget, 9, &restricted, &Method::default()).unwrap();

            assert_eq!(plain.size, cut.size, "{table}");
            assert_eq!(cut.circuit.unwrap().evaluate(), table);
        }
    }

    #[test]
    fn a_kept_proof_rechecks_from_its_file() {
        let budget = budget();
        let majority = Table::from_fn(3, |row| row.count_ones() >= 2);
        let tried = attempt(majority, 3, &budget, true).unwrap();

        let Outcome::Impossible { proof } = tried.outcome else {
            panic!("three gates should not be enough: {tried:?}");
        };

        let stem = proof.file.unwrap();
        let encoding = Encoding::new(majority, 3);
        let text = std::fs::read(budget.proofs.join(format!("{stem}.lrat"))).unwrap();
        let rechecked = crate::lrat::check(&encoding.clauses, text.as_slice()).unwrap();

        assert_eq!(rechecked.lemmas, proof.lemmas);
        assert!(budget.proofs.join(format!("{stem}.cnf")).exists());
    }

    #[test]
    fn pair_cuts_and_new_breaks_keep_every_answer() {
        let budget = budget();
        let method = Method {
            breaks: Breaks {
                distinct: true,
                colex: true,
                reapply: true,
                amo: true,
                op_order: true,
                symmetry: true,
                pair_cuts: true,
                automorphism: true,
                dual_op: true,
                cascade_cuts: true,
            },
            ..Method::default()
        };

        for table in [
            Table::from_fn(4, |row| row.count_ones() % 3 == 0),
            Table::from_fn(4, |row| [2, 3, 5, 7, 11, 13].contains(&row)),
            Table::from_fn(4, |row| row.count_ones() >= 2),
        ] {
            let plain = exact(table, &budget, 9).unwrap();
            let mut sides = Vec::new();
            let mut pairs = Vec::new();

            for i in 0..4u8 {
                let lo = exact(table.restrict(i, false), &budget, 9)
                    .unwrap()
                    .size
                    .unwrap_or(0);
                let hi = exact(table.restrict(i, true), &budget, 9)
                    .unwrap()
                    .size
                    .unwrap_or(0);
                sides.push((lo, hi));
            }

            for i in 0..4u8 {
                for j in i + 1..4u8 {
                    let mut lower = 0;

                    for vi in [false, true] {
                        for vj in [false, true] {
                            let size = exact(table.restrict(j, vj).restrict(i, vi), &budget, 9)
                                .unwrap()
                                .size
                                .unwrap_or(0);

                            lower = lower.max(size);
                        }
                    }

                    if lower > 0 {
                        pairs.push((i as usize, j as usize, lower));
                    }
                }
            }

            let restricted: Vec<usize> = sides.iter().map(|&(lo, hi)| lo.max(hi)).collect();
            let target = plain.size.unwrap();
            let c = cuts(target, &restricted);
            let sc = side_cuts(target, &sides);
            let pcuts = pair_cuts(target, &restricted, &pairs);
            let found =
                attempt_full(table, target, &budget, false, &c, &sc, &pcuts, &method).unwrap();

            assert!(
                matches!(found.outcome, Outcome::Found { ref circuit } if circuit.evaluate() == table),
                "{table}: {found:?}"
            );

            if target > 1 {
                let c = cuts(target - 1, &restricted);
                let sc = side_cuts(target - 1, &sides);
                let smaller = pair_cuts(target - 1, &restricted, &pairs);
                let nope = attempt_full(
                    table,
                    target - 1,
                    &budget,
                    false,
                    &c,
                    &sc,
                    &smaller,
                    &method,
                )
                .unwrap();

                assert!(
                    matches!(nope.outcome, Outcome::Impossible { .. }),
                    "{table} at {}: {nope:?}",
                    target - 1
                );
            }
        }
    }

    #[test]
    fn factor_enabled_unsat_proofs_verify_and_recheck() {
        let budget = budget();
        let mut method = Method::default();
        method.options.insert("factor".into(), 1);

        let mod3 = Table::from_fn(4, |row| row.count_ones() % 3 == 0);
        let tried = attempt_with(mod3, 5, &budget, true, &[], &method).unwrap();

        let Outcome::Impossible { proof } = tried.outcome else {
            panic!("mod3-4 cannot fit in 5 gates: {tried:?}");
        };

        let stem = proof.file.unwrap();
        let encoding = Encoding::new(mod3, 5);
        let text = std::fs::read(budget.proofs.join(format!("{stem}.lrat"))).unwrap();
        let rechecked = crate::lrat::check(&encoding.clauses, text.as_slice()).unwrap();

        assert_eq!(rechecked.lemmas, proof.lemmas);
    }
}
