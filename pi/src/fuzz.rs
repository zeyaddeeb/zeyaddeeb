use crate::classes::{sample, CLASSES};
use crate::native::{Jit, SCRATCH};
use crate::rng::Rng;
use anyhow::{bail, Context, Result};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use zeyaddeeb_wasm::pi::bits::Extend;
use zeyaddeeb_wasm::pi::cpu::{Bus, Core, Fault, Outcome, SCTLR_EL1_RES1, SCTLR_M};
use zeyaddeeb_wasm::pi::decode::{decode, Address, Barrier, Exclusive, Hint, Index, Op};
use zeyaddeeb_wasm::pi::disasm::disassemble;
use zeyaddeeb_wasm::pi::sysregs::{NZCV, SCTLR_EL1};

#[derive(Clone, Debug)]
pub struct Case {
    pub word: u32,
    pub seed: u64,
    pub nzcv: u64,
    pub x: [u64; 31],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outcome64 {
    pub fault: bool,
    pub nzcv: u64,
    pub x: [u64; 31],
    pub memory: u64,
}

fn fill(scratch: &mut [u8], seed: u64) {
    let mut rng = Rng::new(seed);
    for chunk in scratch.chunks_mut(8) {
        chunk.copy_from_slice(&rng.next_u64().to_le_bytes());
    }
}

fn hash(memory: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for chunk in memory.chunks(8) {
        h ^= u64::from_le_bytes(chunk.try_into().unwrap());
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn hex_line(values: impl IntoIterator<Item = u64>) -> String {
    values
        .into_iter()
        .map(|v| format!("{v:x}"))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn worker() -> Result<()> {
    let mut jit = Jit::new()?;
    let stdout = std::io::stdout();
    let mut out = BufWriter::new(stdout.lock());
    writeln!(
        out,
        "ready {:x} {:x} {:x}",
        jit.state_address(),
        jit.scratch_address(),
        jit.slot_address()
    )?;
    out.flush()?;
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let values: Vec<u64> = line
            .split_whitespace()
            .map(|v| u64::from_str_radix(v, 16))
            .collect::<Result<_, _>>()?;
        if values.len() != 34 {
            bail!("bad case line");
        }
        fill(&mut jit.scratch.0, values[1]);
        let state = jit.state();
        state.nzcv = values[2];
        state.x.copy_from_slice(&values[3..34]);
        jit.run(values[0] as u32);
        let state = jit.state();
        let mut result = vec![state.nzcv];
        result.extend_from_slice(&state.x);
        result.push(hash(&jit.scratch.0));
        writeln!(out, "{}", hex_line(result))?;
        out.flush()?;
    }
    Ok(())
}

struct Worker {
    child: Child,
    input: BufWriter<ChildStdin>,
    output: BufReader<ChildStdout>,
    state: u64,
    scratch: u64,
    slot: u64,
}

impl Worker {
    fn spawn() -> Result<Worker> {
        let mut child = Command::new(std::env::current_exe()?)
            .arg("fuzz-worker")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let input = BufWriter::new(child.stdin.take().context("stdin")?);
        let mut output = BufReader::new(child.stdout.take().context("stdout")?);
        let mut line = String::new();
        output.read_line(&mut line)?;
        let parts: Vec<u64> = line
            .split_whitespace()
            .skip(1)
            .map(|v| u64::from_str_radix(v, 16))
            .collect::<Result<_, _>>()?;
        if parts.len() != 3 {
            bail!("worker did not start: {line}");
        }
        Ok(Worker {
            child,
            input,
            output,
            state: parts[0],
            scratch: parts[1],
            slot: parts[2],
        })
    }

    fn run(&mut self, case: &Case) -> Result<Option<Outcome64>> {
        let mut values = vec![case.word as u64, case.seed, case.nzcv];
        values.extend_from_slice(&case.x);
        writeln!(self.input, "{}", hex_line(values))?;
        self.input.flush()?;
        let mut line = String::new();
        if self.output.read_line(&mut line)? == 0 {
            let _ = self.child.wait();
            return Ok(None);
        }
        let v: Vec<u64> = line
            .split_whitespace()
            .map(|v| u64::from_str_radix(v, 16))
            .collect::<Result<_, _>>()?;
        let mut x = [0u64; 31];
        x.copy_from_slice(&v[1..32]);
        Ok(Some(Outcome64 {
            fault: false,
            nzcv: v[0],
            x,
            memory: v[32],
        }))
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct TestBus {
    base: u64,
    memory: Vec<u8>,
    slot: u64,
    word: u32,
}

impl TestBus {
    fn range(&self, addr: u64, size: u8) -> Result<usize, Fault> {
        let bytes = 1u64 << size;
        if addr < self.base || addr + bytes > self.base + self.memory.len() as u64 {
            return Err(Fault::External);
        }
        Ok((addr - self.base) as usize)
    }
}

impl Bus for TestBus {
    fn fetch(&mut self, _: u8, _: u64, addr: u64, _: bool) -> Result<(u32, u64), Fault> {
        if addr == self.slot {
            Ok((self.word, 0))
        } else {
            Err(Fault::External)
        }
    }

    fn read(&mut self, _: u8, _: u64, _: u64, addr: u64, size: u8) -> Result<(u64, u64), Fault> {
        let at = self.range(addr, size)?;
        let mut bytes = [0u8; 8];
        let n = 1usize << size;
        bytes[..n].copy_from_slice(&self.memory[at..at + n]);
        Ok((u64::from_le_bytes(bytes), 0))
    }

    fn write(
        &mut self,
        _: u8,
        _: u64,
        _: u64,
        addr: u64,
        size: u8,
        value: u64,
    ) -> Result<u64, Fault> {
        let at = self.range(addr, size)?;
        let n = 1usize << size;
        self.memory[at..at + n].copy_from_slice(&value.to_le_bytes()[..n]);
        Ok(0)
    }

    fn secure_call(&mut self, _: u8, _: u64, _: &mut [u64; 31]) -> bool {
        false
    }

    fn invalidate_instructions(&mut self, _: u8, _: u64) {}
}

fn emulate(case: &Case, state: u64, scratch: u64, slot: u64) -> Outcome64 {
    let mut memory = vec![0u8; SCRATCH];
    fill(&mut memory, case.seed);
    let mut bus = TestBus {
        base: scratch,
        memory,
        slot,
        word: case.word,
    };
    let mut core = Core::new(0);
    core.el = 0;
    core.sp_sel = false;
    core.sp_el[0] = state;
    core.x = case.x;
    core.nzcv = (case.nzcv >> 28) as u8 & 0xf;
    core.pc = slot;
    core.set_sysreg(SCTLR_EL1, SCTLR_EL1_RES1 | SCTLR_M);
    let retire = core.step(&mut bus);
    let fault = matches!(retire.outcome, Outcome::Exception { .. });
    Outcome64 {
        fault,
        nzcv: (core.nzcv as u64) << 28,
        x: core.x,
        memory: hash(&bus.memory),
    }
}

fn registers(op: &Op) -> Vec<u8> {
    match *op {
        Op::Adr { rd, .. } | Op::MoveWide { rd, .. } => vec![rd],
        Op::AddImm { rd, rn, .. } | Op::LogicImm { rd, rn, .. } | Op::Bitfield { rd, rn, .. } => {
            vec![rd, rn]
        }
        Op::OneSource { rd, rn, .. } => vec![rd, rn],
        Op::Extr { rd, rn, rm, .. }
        | Op::AddShifted { rd, rn, rm, .. }
        | Op::AddExtended { rd, rn, rm, .. }
        | Op::AddCarry { rd, rn, rm, .. }
        | Op::LogicShifted { rd, rn, rm, .. }
        | Op::Select { rd, rn, rm, .. }
        | Op::TwoSource { rd, rn, rm, .. }
        | Op::Crc { rd, rn, rm, .. } => vec![rd, rn, rm],
        Op::CondCompare {
            rn, rm, immediate, ..
        } => {
            if immediate {
                vec![rn]
            } else {
                vec![rn, rm]
            }
        }
        Op::ThreeSource { rd, rn, rm, ra, .. } => vec![rd, rn, rm, ra],
        Op::LoadStore { rt, rn, addr, .. } => match addr {
            Address::Reg { rm, .. } => vec![rt, rn, rm],
            _ => vec![rt, rn],
        },
        Op::Pair { rt, rt2, rn, .. } => vec![rt, rt2, rn],
        Op::Exclusive {
            rs, rt, rt2, rn, ..
        } => vec![rs, rt, rt2, rn],
        Op::Atomic { rs, rt, rn, .. } => vec![rs, rt, rn],
        Op::CompareSwap {
            rs, rt, rn, pair, ..
        } => {
            if pair {
                vec![rs, rs + 1, rt, rt + 1, rn]
            } else {
                vec![rs, rt, rn]
            }
        }
        Op::Mrs { rt, .. } | Op::Msr { rt, .. } => vec![rt],
        _ => vec![],
    }
}

fn testable(op: &Op) -> bool {
    if registers(op).contains(&18) {
        return false;
    }
    match *op {
        Op::AddImm { rd, s, .. } => s || rd != 31,
        Op::LogicImm { rd, op: l, .. } => l == zeyaddeeb_wasm::pi::decode::Logic::Ands || rd != 31,
        Op::AddExtended { rd, s, .. } => s || rd != 31,
        Op::Adr { .. }
        | Op::MoveWide { .. }
        | Op::Bitfield { .. }
        | Op::Extr { .. }
        | Op::AddShifted { .. }
        | Op::AddCarry { .. }
        | Op::LogicShifted { .. }
        | Op::CondCompare { .. }
        | Op::Select { .. }
        | Op::OneSource { .. }
        | Op::TwoSource { .. }
        | Op::ThreeSource { .. }
        | Op::Crc { .. } => true,
        Op::Hint(Hint::Nop | Hint::Yield) => true,
        Op::Barrier { op, .. } => op != Barrier::Clrex,
        Op::Mrs { reg, .. } | Op::Msr { reg, .. } => reg == NZCV,
        Op::LoadStore { rt, rn, addr, .. } => {
            if rn == 31 {
                return false;
            }
            match addr {
                Address::Literal { .. } => false,
                Address::Imm { index, .. } => index == Index::Offset || rt != rn,
                Address::Reg { rm, .. } => rm != rn,
            }
        }
        Op::Pair {
            load,
            rt,
            rt2,
            rn,
            index,
            ..
        } => {
            rn != 31 && !(load && rt == rt2) && (index == Index::Offset || (rt != rn && rt2 != rn))
        }
        Op::Exclusive {
            op,
            rs,
            rt,
            rt2,
            rn,
            ..
        } => {
            if rn == 31 {
                return false;
            }
            match op {
                Exclusive::Store { .. } => rs != rt && rs != rn,
                Exclusive::StorePair { .. } => rs != rt && rs != rt2 && rs != rn,
                Exclusive::LoadPair { .. } => rt != rt2,
                _ => true,
            }
        }
        Op::Atomic { rn, .. } => rn != 31,
        Op::CompareSwap { rn, .. } => rn != 31,
        _ => false,
    }
}

trait FilterIndex {
    fn filter_index(self) -> Address;
}

impl FilterIndex for Address {
    fn filter_index(self) -> Address {
        match self {
            Address::Reg { rm: 31, .. } => Address::Literal { offset: 0 },
            other => other,
        }
    }
}

fn aim(op: &Op, x: &mut [u64; 31], scratch: u64, rng: &mut Rng) {
    let middle = scratch + SCRATCH as u64 / 2;
    let base = match *op {
        Op::LoadStore { rn, addr, .. } => {
            if let Address::Reg { rm, extend, .. } = addr.filter_index() {
                let small = rng.below(512) as i64 - 256;
                let low = match extend {
                    Extend::Uxtw | Extend::Uxtx => small.unsigned_abs(),
                    _ => small as u64,
                };
                let high = if matches!(extend, Extend::Uxtw | Extend::Sxtw) {
                    rng.next_u64() & 0xffff_ffff_0000_0000
                } else {
                    0
                };
                x[rm as usize] = high | (low & if high != 0 { 0xffff_ffff } else { u64::MAX });
            }
            Some(rn)
        }
        Op::Pair { rn, .. }
        | Op::Exclusive { rn, .. }
        | Op::Atomic { rn, .. }
        | Op::CompareSwap { rn, .. } => Some(rn),
        _ => None,
    };
    if let Some(rn) = base {
        x[rn as usize] = middle - 16 * rng.below(8);
    }
}

pub struct Report {
    pub cases: usize,
    pub agree: usize,
    pub both_fault: usize,
    pub by_mnemonic: BTreeMap<String, usize>,
    pub disagreements: Vec<(Case, String, Outcome64, Outcome64)>,
}

fn case(rng: &mut Rng, scratch: u64) -> Option<(Case, Op)> {
    let class = &CLASSES[rng.below(CLASSES.len() as u64) as usize];
    let word = sample(rng, class);
    let op = decode(word);
    if !testable(&op) {
        return None;
    }
    let mut x = [0u64; 31];
    for value in x.iter_mut() {
        *value = rng.value();
    }
    aim(&op, &mut x, scratch, rng);
    Some((
        Case {
            word,
            seed: rng.next_u64(),
            nzcv: rng.below(16) << 28,
            x,
        },
        op,
    ))
}

pub fn run(seed: u64, count: usize) -> Result<Report> {
    let mut rng = Rng::new(seed);
    let mut worker = Worker::spawn()?;
    let mut report = Report {
        cases: 0,
        agree: 0,
        both_fault: 0,
        by_mnemonic: BTreeMap::new(),
        disagreements: Vec::new(),
    };
    while report.cases < count {
        let Some((case, op)) = case(&mut rng, worker.scratch) else {
            continue;
        };
        report.cases += 1;
        let ours = emulate(&case, worker.state, worker.scratch, worker.slot);
        let native = match worker.run(&case)? {
            Some(result) => result,
            None => {
                worker = Worker::spawn()?;
                Outcome64 {
                    fault: true,
                    nzcv: 0,
                    x: [0; 31],
                    memory: 0,
                }
            }
        };
        let text = disassemble(&op, case.word, worker.slot);
        let name = text.split_whitespace().next().unwrap_or("").to_string();
        *report.by_mnemonic.entry(name).or_default() += 1;
        let same = if native.fault || ours.fault {
            native.fault == ours.fault
        } else {
            let mut a = native.x;
            let mut b = ours.x;
            a[18] = 0;
            b[18] = 0;
            a == b && native.nzcv == ours.nzcv && native.memory == ours.memory
        };
        if same {
            if native.fault {
                report.both_fault += 1;
            }
            report.agree += 1;
        } else {
            report.disagreements.push((case, text, native, ours));
        }
    }
    Ok(report)
}
