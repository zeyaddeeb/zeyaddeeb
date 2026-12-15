use super::bits::{
    add_with_carry, bit_masks, condition_holds, logic_flags, ones, ror, sign_extend, truncate,
    width,
};
use super::clock::{counter_at, cycles};
use super::decode::{
    decode, Address, Atomic, Barrier, Bitfield, Exclusive, Hint, Index, Jump, Logic, Mem,
    OneSource, Op, PStateField, Select, SysReg, ThreeSource, Trap, TwoSource, Wide,
};
use super::sysregs as sr;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fault {
    External,
    Alignment,
}

pub trait Bus {
    fn fetch(&mut self, core: u8, time: u64, addr: u64, cached: bool) -> Result<(u32, u64), Fault>;

    fn read(
        &mut self,
        core: u8,
        time: u64,
        pc: u64,
        addr: u64,
        size: u8,
    ) -> Result<(u64, u64), Fault>;

    fn write(
        &mut self,
        core: u8,
        time: u64,
        pc: u64,
        addr: u64,
        size: u8,
        value: u64,
    ) -> Result<u64, Fault>;

    fn secure_call(&mut self, core: u8, time: u64, args: &mut [u64; 31]) -> bool;

    fn invalidate_instructions(&mut self, core: u8, time: u64);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Run {
    Running,
    WaitEvent,
    WaitInterrupt,
    Off,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Retired,
    Exception { class: u8, target: u8 },
    Sleep,
    SendEvent,
}

#[derive(Clone, Copy, Debug)]
pub struct Retire {
    pub pc: u64,
    pub word: u32,
    pub op: Op,
    pub ticks: u64,
    pub outcome: Outcome,
    pub store: Option<u64>,
}

#[derive(Clone, Copy, Debug)]
struct Exc {
    class: u8,
    iss: u32,
    far: Option<u64>,
    target: u8,
    return_pc: u64,
}

pub mod class {
    pub const UNKNOWN: u8 = 0x00;
    pub const ILLEGAL_STATE: u8 = 0x0e;
    pub const SVC: u8 = 0x15;
    pub const HVC: u8 = 0x16;
    pub const SMC: u8 = 0x17;
    pub const INSTRUCTION_ABORT_LOWER: u8 = 0x20;
    pub const INSTRUCTION_ABORT_SAME: u8 = 0x21;
    pub const PC_ALIGNMENT: u8 = 0x22;
    pub const DATA_ABORT_LOWER: u8 = 0x24;
    pub const DATA_ABORT_SAME: u8 = 0x25;
    pub const SP_ALIGNMENT: u8 = 0x26;
    pub const BRK: u8 = 0x3c;
}

const DFSC_EXTERNAL: u32 = 0x10;
const DFSC_ALIGNMENT: u32 = 0x21;

pub const SCTLR_M: u64 = 1;
pub const SCTLR_A: u64 = 1 << 1;
pub const SCTLR_C: u64 = 1 << 2;
pub const SCTLR_SA: u64 = 1 << 3;
pub const SCTLR_I: u64 = 1 << 12;
pub const SCTLR_EL2_RES1: u64 = 0x30c5_0830;
pub const SCTLR_EL1_RES1: u64 = 0x30d0_0800;

pub const MIDR_A76_R4P1: u64 = 0x414f_d0b1;

pub struct Timing {
    pub base: u64,
    pub multiply: u64,
    pub multiply_high: u64,
    pub divide_w: u64,
    pub divide_x: u64,
    pub barrier: u64,
    pub exception: u64,
}

pub const TIMING: Timing = Timing {
    base: 1,
    multiply: 2,
    multiply_high: 3,
    divide_w: 12,
    divide_x: 20,
    barrier: 1,
    exception: 1,
};

const CACHE_SLOTS: usize = 2048;
const ZVA_BYTES: u64 = 64;

pub struct Core {
    pub id: u8,
    pub x: [u64; 31],
    pub sp_el: [u64; 4],
    pub pc: u64,
    pub nzcv: u8,
    pub el: u8,
    pub sp_sel: bool,
    pub daif: u8,
    pub pan: bool,
    pub uao: bool,
    pub illegal: bool,
    pub event: bool,
    pub run: Run,
    pub time: u64,
    pub retired: u64,
    pub monitor: Option<(u64, u64)>,
    pub regs: BTreeMap<SysReg, u64>,
    decoded: Vec<(u64, u32, Op)>,
    elapsed: u64,
    store: Option<u64>,
}

impl Core {
    pub fn new(id: u8) -> Core {
        let mut regs = BTreeMap::new();
        for (reg, value) in [
            (sr::SCTLR_EL1, SCTLR_EL1_RES1),
            (sr::SCTLR_EL2, SCTLR_EL2_RES1),
            (sr::HCR_EL2, 0),
            (sr::CNTHCTL_EL2, 3),
            (sr::CNTKCTL_EL1, 0),
            (sr::CNTVOFF_EL2, 0),
            (sr::CNTFRQ_EL0, super::clock::COUNTER_HZ),
            (sr::VPIDR_EL2, MIDR_A76_R4P1),
            (sr::VMPIDR_EL2, mpidr(id)),
        ] {
            regs.insert(reg, value);
        }
        for reg in STORED {
            regs.entry(*reg).or_insert(0);
        }
        Core {
            id,
            x: [0; 31],
            sp_el: [0; 4],
            pc: 0,
            nzcv: 0,
            el: 2,
            sp_sel: true,
            daif: 0xf,
            pan: false,
            uao: false,
            illegal: false,
            event: false,
            run: Run::Off,
            time: 0,
            retired: 0,
            monitor: None,
            regs,
            decoded: vec![(u64::MAX, 0, Op::Undefined); CACHE_SLOTS],
            elapsed: 0,
            store: None,
        }
    }

    pub fn reg(&self, n: u8) -> u64 {
        if n == 31 {
            0
        } else {
            self.x[n as usize]
        }
    }

    pub fn sp(&self) -> u64 {
        if self.sp_sel {
            self.sp_el[self.el as usize]
        } else {
            self.sp_el[0]
        }
    }

    fn set_sp(&mut self, value: u64) {
        if self.sp_sel {
            self.sp_el[self.el as usize] = value;
        } else {
            self.sp_el[0] = value;
        }
    }

    fn reg_sp(&self, n: u8) -> u64 {
        if n == 31 {
            self.sp()
        } else {
            self.x[n as usize]
        }
    }

    fn set(&mut self, n: u8, value: u64, sf: bool) {
        if n != 31 {
            self.x[n as usize] = truncate(value, sf);
        }
    }

    fn set_sp_reg(&mut self, n: u8, value: u64, sf: bool) {
        if n == 31 {
            self.set_sp(truncate(value, sf));
        } else {
            self.x[n as usize] = truncate(value, sf);
        }
    }

    pub fn sysreg(&self, reg: SysReg) -> u64 {
        self.regs.get(&reg).copied().unwrap_or(0)
    }

    pub fn set_sysreg(&mut self, reg: SysReg, value: u64) {
        self.regs.insert(reg, value);
    }

    fn sctlr(&self) -> u64 {
        match self.el {
            2 => self.sysreg(sr::SCTLR_EL2),
            3 => self.sysreg(sr::SCTLR_EL3),
            _ => self.sysreg(sr::SCTLR_EL1),
        }
    }

    pub fn mmu_on(&self) -> bool {
        self.sctlr() & SCTLR_M != 0
    }

    pub fn icache_on(&self) -> bool {
        self.sctlr() & SCTLR_I != 0
    }

    pub fn now(&self) -> u64 {
        self.time + self.elapsed
    }

    pub fn counter(&self) -> u64 {
        counter_at(self.now())
    }

    pub fn pstate(&self) -> u64 {
        (self.nzcv as u64) << 28
            | (self.uao as u64) << 23
            | (self.pan as u64) << 22
            | (self.illegal as u64) << 20
            | (self.daif as u64) << 6
            | (self.el as u64) << 2
            | self.sp_sel as u64
    }

    pub fn power_on(&mut self, pc: u64, el: u8, time: u64) {
        self.pc = pc;
        self.el = el;
        self.sp_sel = true;
        self.daif = 0xf;
        self.run = Run::Running;
        self.time = self.time.max(time);
    }

    pub fn step<B: Bus>(&mut self, bus: &mut B) -> Retire {
        let pc = self.pc;
        self.elapsed = 0;
        self.store = None;
        let (word, op, result) = self.fetch_execute(bus, pc);
        let outcome = match result {
            Ok(outcome) => outcome,
            Err(exc) => {
                let target = exc.target;
                let class = exc.class;
                self.take(exc);
                self.elapsed += cycles(TIMING.exception);
                Outcome::Exception { class, target }
            }
        };
        let ticks = self.elapsed;
        self.time += ticks;
        self.retired += 1;
        Retire {
            pc,
            word,
            op,
            ticks,
            outcome,
            store: self.store,
        }
    }

    fn fetch_execute<B: Bus>(&mut self, bus: &mut B, pc: u64) -> (u32, Op, Result<Outcome, Exc>) {
        if self.illegal {
            return (
                0,
                Op::Undefined,
                Err(self.exception(class::ILLEGAL_STATE, 0, None)),
            );
        }
        if pc & 3 != 0 {
            return (
                0,
                Op::Undefined,
                Err(self.exception(class::PC_ALIGNMENT, 0, Some(pc))),
            );
        }
        let cached = self.icache_on();
        let word = match bus.fetch(self.id, self.now(), pc, cached) {
            Ok((word, ticks)) => {
                self.elapsed += ticks;
                word
            }
            Err(_) => {
                let class = if self.el == 0 {
                    class::INSTRUCTION_ABORT_LOWER
                } else {
                    class::INSTRUCTION_ABORT_SAME
                };
                return (
                    0,
                    Op::Undefined,
                    Err(self.exception(class, DFSC_EXTERNAL, Some(pc))),
                );
            }
        };
        let slot = ((pc >> 2) as usize) & (CACHE_SLOTS - 1);
        let op = match self.decoded[slot] {
            (at, raw, op) if at == pc && raw == word => op,
            _ => {
                let op = decode(word);
                self.decoded[slot] = (pc, word, op);
                op
            }
        };
        self.elapsed += cycles(cost(&op));
        let result = self.execute(bus, op, pc);
        (word, op, result)
    }

    fn exception(&self, class: u8, iss: u32, far: Option<u64>) -> Exc {
        Exc {
            class,
            iss,
            far,
            target: self.el.max(1),
            return_pc: self.pc,
        }
    }

    fn undefined(&self) -> Exc {
        self.exception(class::UNKNOWN, 0, None)
    }

    fn take(&mut self, exc: Exc) {
        let target = exc.target;
        let from = self.el;
        let spsr = self.pstate();
        let offset = if target == from {
            if self.sp_sel {
                0x200
            } else {
                0
            }
        } else {
            0x400
        };
        let (spsr_reg, elr_reg, esr_reg, far_reg, vbar_reg) = match target {
            1 => (
                sr::SPSR_EL1,
                sr::ELR_EL1,
                sr::ESR_EL1,
                sr::FAR_EL1,
                sr::VBAR_EL1,
            ),
            2 => (
                sr::SPSR_EL2,
                sr::ELR_EL2,
                sr::ESR_EL2,
                sr::FAR_EL2,
                sr::VBAR_EL2,
            ),
            _ => (
                sr::SPSR_EL3,
                sr::ELR_EL3,
                sr::ESR_EL3,
                sr::FAR_EL3,
                sr::VBAR_EL3,
            ),
        };
        self.set_sysreg(spsr_reg, spsr);
        self.set_sysreg(elr_reg, exc.return_pc);
        self.set_sysreg(
            esr_reg,
            (exc.class as u64) << 26 | 1 << 25 | (exc.iss as u64 & 0x1ff_ffff),
        );
        if let Some(far) = exc.far {
            self.set_sysreg(far_reg, far);
        }
        self.el = target;
        self.sp_sel = true;
        self.daif = 0xf;
        self.illegal = false;
        self.monitor = None;
        if target == 1 && self.sysreg(sr::SCTLR_EL1) & (1 << 23) == 0 {
            self.pan = true;
        }
        self.pc = (self.sysreg(vbar_reg) & !0x7ff) + offset;
    }

    fn eret(&mut self) -> Result<Outcome, Exc> {
        if self.el == 0 {
            return Err(self.undefined());
        }
        let (spsr_reg, elr_reg) = match self.el {
            1 => (sr::SPSR_EL1, sr::ELR_EL1),
            2 => (sr::SPSR_EL2, sr::ELR_EL2),
            _ => (sr::SPSR_EL3, sr::ELR_EL3),
        };
        let spsr = self.sysreg(spsr_reg);
        let elr = self.sysreg(elr_reg);
        let mode = spsr & 0x1f;
        let target = ((mode >> 2) & 3) as u8;
        let legal = mode & 0x10 == 0
            && mode & 2 == 0
            && target <= self.el
            && !(target == 0 && mode & 1 == 1);
        self.monitor = None;
        self.nzcv = ((spsr >> 28) & 0xf) as u8;
        self.daif = ((spsr >> 6) & 0xf) as u8;
        self.pan = spsr >> 22 & 1 == 1;
        self.uao = spsr >> 23 & 1 == 1;
        if legal {
            self.el = target;
            self.sp_sel = mode & 1 == 1;
            self.illegal = spsr >> 20 & 1 == 1;
        } else {
            self.illegal = true;
        }
        self.pc = elr;
        Ok(Outcome::Retired)
    }

    fn data_fault(&self, fault: Fault, addr: u64, write: bool) -> Exc {
        let dfsc = match fault {
            Fault::External => DFSC_EXTERNAL,
            Fault::Alignment => DFSC_ALIGNMENT,
        };
        let class = if self.el == 0 {
            class::DATA_ABORT_LOWER
        } else {
            class::DATA_ABORT_SAME
        };
        self.exception(class, dfsc | (write as u32) << 6, Some(addr))
    }

    fn check_alignment(&self, addr: u64, bytes: u64, write: bool) -> Result<(), Exc> {
        let strict = !self.mmu_on() || self.sctlr() & SCTLR_A != 0;
        if strict && addr & (bytes - 1) != 0 {
            return Err(self.data_fault(Fault::Alignment, addr, write));
        }
        Ok(())
    }

    fn check_sp(&self, rn: u8) -> Result<(), Exc> {
        if rn == 31 && self.sctlr() & SCTLR_SA != 0 && self.sp() & 0xf != 0 {
            return Err(self.exception(class::SP_ALIGNMENT, 0, None));
        }
        Ok(())
    }

    fn load<B: Bus>(&mut self, bus: &mut B, addr: u64, size: u8) -> Result<u64, Exc> {
        self.check_alignment(addr, 1 << size, false)?;
        match bus.read(self.id, self.now(), self.pc, addr, size) {
            Ok((value, ticks)) => {
                self.elapsed += ticks;
                Ok(value)
            }
            Err(fault) => Err(self.data_fault(fault, addr, false)),
        }
    }

    fn save<B: Bus>(&mut self, bus: &mut B, addr: u64, size: u8, value: u64) -> Result<(), Exc> {
        self.check_alignment(addr, 1 << size, true)?;
        match bus.write(self.id, self.now(), self.pc, addr, size, value) {
            Ok(ticks) => {
                self.elapsed += ticks;
                self.store = Some(addr);
                Ok(())
            }
            Err(fault) => Err(self.data_fault(fault, addr, true)),
        }
    }

    fn branch(&mut self, target: u64) {
        self.pc = target;
    }

    fn execute<B: Bus>(&mut self, bus: &mut B, op: Op, pc: u64) -> Result<Outcome, Exc> {
        let next = pc.wrapping_add(4);
        self.pc = pc;
        let outcome = match op {
            Op::Adr { rd, offset, page } => {
                let base = if page { pc & !0xfff } else { pc };
                self.set(rd, base.wrapping_add(offset as u64), true);
                Outcome::Retired
            }
            Op::AddImm {
                sf,
                sub,
                s,
                rd,
                rn,
                imm,
                shift12,
            } => {
                let imm = (imm as u64) << if shift12 { 12 } else { 0 };
                let a = self.reg_sp(rn);
                let (result, flags) = if sub {
                    add_with_carry(a, !imm, true, sf)
                } else {
                    add_with_carry(a, imm, false, sf)
                };
                if s {
                    self.nzcv = flags;
                    self.set(rd, result, sf);
                } else {
                    self.set_sp_reg(rd, result, sf);
                }
                Outcome::Retired
            }
            Op::LogicImm {
                sf,
                op,
                rd,
                rn,
                imm,
            } => {
                let a = truncate(self.reg(rn), sf);
                let result = logic(op, a, imm);
                if op == Logic::Ands {
                    self.nzcv = logic_flags(result, sf);
                    self.set(rd, result, sf);
                } else {
                    self.set_sp_reg(rd, result, sf);
                }
                Outcome::Retired
            }
            Op::MoveWide {
                sf,
                op,
                rd,
                imm,
                hw,
            } => {
                let shift = hw as u32 * 16;
                let value = (imm as u64) << shift;
                let result = match op {
                    Wide::Movz => value,
                    Wide::Movn => !value,
                    Wide::Movk => (self.reg(rd) & !(0xffffu64 << shift)) | value,
                };
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::Bitfield {
                sf,
                op,
                rd,
                rn,
                immr,
                imms,
            } => {
                let size = width(sf);
                let (wmask, tmask) = match bit_masks(sf, imms as u32, immr as u32, false, size) {
                    Some(masks) => masks,
                    None => return Err(self.undefined()),
                };
                let dst = match op {
                    Bitfield::Bfm => self.reg(rd),
                    _ => 0,
                };
                let src = truncate(self.reg(rn), sf);
                let bot = (dst & !wmask) | (ror(src, immr as u32, size) & wmask);
                let top = match op {
                    Bitfield::Sbfm => {
                        if (src >> imms) & 1 == 1 {
                            ones(size)
                        } else {
                            0
                        }
                    }
                    Bitfield::Bfm => dst,
                    Bitfield::Ubfm => 0,
                };
                let result = (top & !tmask) | (bot & tmask);
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::Extr {
                sf,
                rd,
                rn,
                rm,
                lsb,
            } => {
                let size = width(sf);
                let hi = truncate(self.reg(rn), sf);
                let lo = truncate(self.reg(rm), sf);
                let result = if lsb == 0 {
                    lo
                } else {
                    (lo >> lsb) | (hi << (size - lsb as u32))
                };
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::Branch { link, offset } => {
                if link {
                    self.x[30] = next;
                }
                self.branch(pc.wrapping_add(offset as u64));
                return Ok(Outcome::Retired);
            }
            Op::BranchCond { cond, offset } => {
                if condition_holds(cond, self.nzcv) {
                    self.branch(pc.wrapping_add(offset as u64));
                    return Ok(Outcome::Retired);
                }
                Outcome::Retired
            }
            Op::CompareBranch {
                sf,
                nonzero,
                rt,
                offset,
            } => {
                let zero = truncate(self.reg(rt), sf) == 0;
                if zero != nonzero {
                    self.branch(pc.wrapping_add(offset as u64));
                    return Ok(Outcome::Retired);
                }
                Outcome::Retired
            }
            Op::TestBranch {
                nonzero,
                bit,
                rt,
                offset,
            } => {
                let set = (self.reg(rt) >> bit) & 1 == 1;
                if set == nonzero {
                    self.branch(pc.wrapping_add(offset as u64));
                    return Ok(Outcome::Retired);
                }
                Outcome::Retired
            }
            Op::Jump { op, rn } => {
                let target = self.reg(rn);
                if op == Jump::Blr {
                    self.x[30] = next;
                }
                self.branch(target);
                return Ok(Outcome::Retired);
            }
            Op::Eret => return self.eret(),
            Op::Trap { op, imm } => return self.trap(bus, op, imm, next),
            Op::Hint(hint) => match hint {
                Hint::Wfe => {
                    if self.event {
                        self.event = false;
                        Outcome::Retired
                    } else {
                        self.run = Run::WaitEvent;
                        self.pc = next;
                        return Ok(Outcome::Sleep);
                    }
                }
                Hint::Wfi => {
                    self.run = Run::WaitInterrupt;
                    self.pc = next;
                    return Ok(Outcome::Sleep);
                }
                Hint::Sev => {
                    self.pc = next;
                    return Ok(Outcome::SendEvent);
                }
                Hint::Sevl => {
                    self.event = true;
                    Outcome::Retired
                }
                _ => Outcome::Retired,
            },
            Op::Barrier { op, .. } => {
                if op == Barrier::Clrex {
                    self.monitor = None;
                }
                Outcome::Retired
            }
            Op::PState { field, imm } => {
                if self.el == 0 {
                    return Err(self.undefined());
                }
                match field {
                    PStateField::SpSel => self.sp_sel = imm & 1 == 1,
                    PStateField::DaifSet => self.daif |= imm & 0xf,
                    PStateField::DaifClr => self.daif &= !imm & 0xf,
                    PStateField::Pan => self.pan = imm & 1 == 1,
                    PStateField::Uao => self.uao = imm & 1 == 1,
                    PStateField::Other { .. } => return Err(self.undefined()),
                }
                Outcome::Retired
            }
            Op::Mrs { reg, rt } => {
                let value = self.read_sysreg(reg)?;
                self.set(rt, value, true);
                Outcome::Retired
            }
            Op::Msr { reg, rt } => {
                let value = self.reg(rt);
                self.write_sysreg(reg, value)?;
                Outcome::Retired
            }
            Op::Sys {
                load,
                op1,
                crn,
                crm,
                op2,
                rt,
            } => {
                if load || self.el == 0 && op1 != 3 {
                    return Err(self.undefined());
                }
                self.system(bus, op1, crn, crm, op2, rt)?;
                Outcome::Retired
            }
            Op::LoadStore {
                op,
                size,
                rt,
                rn,
                addr,
            } => {
                self.load_store(bus, op, size, rt, rn, addr, pc)?;
                Outcome::Retired
            }
            Op::Pair {
                load,
                signed,
                size,
                rt,
                rt2,
                rn,
                offset,
                index,
                ..
            } => {
                self.pair(bus, load, signed, size, rt, rt2, rn, offset, index)?;
                Outcome::Retired
            }
            Op::Exclusive {
                op,
                size,
                rs,
                rt,
                rt2,
                rn,
            } => {
                self.exclusive(bus, op, size, rs, rt, rt2, rn)?;
                Outcome::Retired
            }
            Op::Atomic {
                op,
                size,
                rs,
                rt,
                rn,
                ..
            } => {
                self.atomic(bus, op, size, rs, rt, rn)?;
                Outcome::Retired
            }
            Op::CompareSwap {
                size,
                pair,
                rs,
                rt,
                rn,
                ..
            } => {
                self.compare_swap(bus, size, pair, rs, rt, rn)?;
                Outcome::Retired
            }
            Op::Crc {
                castagnoli,
                size,
                rd,
                rn,
                rm,
            } => {
                let poly = if castagnoli { 0x82f6_3b78 } else { 0xedb8_8320 };
                let mut crc = self.reg(rn) as u32;
                let value = self.reg(rm);
                for byte in 0..(1u32 << size) {
                    crc ^= (value >> (byte * 8)) as u32 & 0xff;
                    for _ in 0..8 {
                        crc = (crc >> 1) ^ if crc & 1 == 1 { poly } else { 0 };
                    }
                }
                self.set(rd, crc as u64, false);
                Outcome::Retired
            }
            Op::AddShifted {
                sf,
                sub,
                s,
                rd,
                rn,
                rm,
                shift,
                amount,
            } => {
                let b = shift.apply(self.reg(rm), amount as u32, sf);
                self.add(sf, sub, s, rd, self.reg(rn), b, false);
                Outcome::Retired
            }
            Op::AddExtended {
                sf,
                sub,
                s,
                rd,
                rn,
                rm,
                extend,
                amount,
            } => {
                let b = extend.apply(self.reg(rm), amount as u32, sf);
                let a = self.reg_sp(rn);
                self.add(sf, sub, s, rd, a, b, true);
                Outcome::Retired
            }
            Op::AddCarry {
                sf,
                sub,
                s,
                rd,
                rn,
                rm,
            } => {
                let a = self.reg(rn);
                let b = self.reg(rm);
                let carry = self.nzcv & super::bits::C != 0;
                let (result, flags) = add_with_carry(a, if sub { !b } else { b }, carry, sf);
                if s {
                    self.nzcv = flags;
                }
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::LogicShifted {
                sf,
                op,
                invert,
                rd,
                rn,
                rm,
                shift,
                amount,
            } => {
                let mut b = shift.apply(self.reg(rm), amount as u32, sf);
                if invert {
                    b = truncate(!b, sf);
                }
                let result = logic(op, truncate(self.reg(rn), sf), b);
                if op == Logic::Ands {
                    self.nzcv = logic_flags(result, sf);
                }
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::CondCompare {
                sf,
                negative,
                immediate,
                rn,
                rm,
                cond,
                nzcv,
            } => {
                if condition_holds(cond, self.nzcv) {
                    let a = self.reg(rn);
                    let b = if immediate { rm as u64 } else { self.reg(rm) };
                    let (_, flags) = if negative {
                        add_with_carry(a, b, false, sf)
                    } else {
                        add_with_carry(a, !b, true, sf)
                    };
                    self.nzcv = flags;
                } else {
                    self.nzcv = nzcv;
                }
                Outcome::Retired
            }
            Op::Select {
                sf,
                op,
                rd,
                rn,
                rm,
                cond,
            } => {
                let result = if condition_holds(cond, self.nzcv) {
                    self.reg(rn)
                } else {
                    let b = self.reg(rm);
                    match op {
                        Select::Csel => b,
                        Select::Csinc => b.wrapping_add(1),
                        Select::Csinv => !b,
                        Select::Csneg => (!b).wrapping_add(1),
                    }
                };
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::OneSource { sf, op, rd, rn } => {
                let value = truncate(self.reg(rn), sf);
                let size = width(sf);
                let result = match op {
                    OneSource::Rbit => {
                        if sf {
                            value.reverse_bits()
                        } else {
                            (value as u32).reverse_bits() as u64
                        }
                    }
                    OneSource::Rev16 => {
                        let lo = value & 0x00ff_00ff_00ff_00ff;
                        let hi = value & 0xff00_ff00_ff00_ff00;
                        (lo << 8) | (hi >> 8)
                    }
                    OneSource::Rev32 => {
                        let lo = (value as u32).swap_bytes() as u64;
                        let hi = ((value >> 32) as u32).swap_bytes() as u64;
                        lo | (hi << 32)
                    }
                    OneSource::Rev => {
                        if sf {
                            value.swap_bytes()
                        } else {
                            (value as u32).swap_bytes() as u64
                        }
                    }
                    OneSource::Clz => {
                        if sf {
                            value.leading_zeros() as u64
                        } else {
                            (value as u32).leading_zeros() as u64
                        }
                    }
                    OneSource::Cls => {
                        let signed = sign_extend(value, size);
                        let same = signed ^ (signed >> 1);
                        let zeros = if sf {
                            (same as u64).leading_zeros()
                        } else {
                            (same as u32).leading_zeros()
                        };
                        zeros as u64 - 1
                    }
                };
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::TwoSource { sf, op, rd, rn, rm } => {
                let a = truncate(self.reg(rn), sf);
                let b = truncate(self.reg(rm), sf);
                let size = width(sf);
                let result = match op {
                    TwoSource::Udiv => {
                        if b == 0 {
                            0
                        } else {
                            a / b
                        }
                    }
                    TwoSource::Sdiv => {
                        let a = sign_extend(a, size);
                        let b = sign_extend(b, size);
                        if b == 0 {
                            0
                        } else {
                            a.wrapping_div(b) as u64
                        }
                    }
                    TwoSource::Lslv => super::bits::Shift::Lsl.apply(a, b as u32 % size, sf),
                    TwoSource::Lsrv => super::bits::Shift::Lsr.apply(a, b as u32 % size, sf),
                    TwoSource::Asrv => super::bits::Shift::Asr.apply(a, b as u32 % size, sf),
                    TwoSource::Rorv => super::bits::Shift::Ror.apply(a, b as u32 % size, sf),
                };
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::ThreeSource {
                sf,
                op,
                rd,
                rn,
                rm,
                ra,
            } => {
                let a = self.reg(ra);
                let n = self.reg(rn);
                let m = self.reg(rm);
                let result = match op {
                    ThreeSource::Madd => a.wrapping_add(n.wrapping_mul(m)),
                    ThreeSource::Msub => a.wrapping_sub(n.wrapping_mul(m)),
                    ThreeSource::Smaddl => a.wrapping_add(
                        (sign_extend(n & 0xffff_ffff, 32) * sign_extend(m & 0xffff_ffff, 32))
                            as u64,
                    ),
                    ThreeSource::Smsubl => a.wrapping_sub(
                        (sign_extend(n & 0xffff_ffff, 32) * sign_extend(m & 0xffff_ffff, 32))
                            as u64,
                    ),
                    ThreeSource::Umaddl => a.wrapping_add((n & 0xffff_ffff) * (m & 0xffff_ffff)),
                    ThreeSource::Umsubl => a.wrapping_sub((n & 0xffff_ffff) * (m & 0xffff_ffff)),
                    ThreeSource::Smulh => (((n as i64 as i128) * (m as i64 as i128)) >> 64) as u64,
                    ThreeSource::Umulh => (((n as u128) * (m as u128)) >> 64) as u64,
                };
                self.set(rd, result, sf);
                Outcome::Retired
            }
            Op::Undefined => return Err(self.undefined()),
        };
        self.pc = next;
        Ok(outcome)
    }

    fn system<B: Bus>(
        &mut self,
        bus: &mut B,
        op1: u8,
        crn: u8,
        crm: u8,
        op2: u8,
        rt: u8,
    ) -> Result<(), Exc> {
        match (op1, crn, crm, op2) {
            (3, 7, 4, 1) => {
                if !self.mmu_on() {
                    let addr = self.reg(rt);
                    return Err(self.data_fault(Fault::Alignment, addr, true));
                }
                let base = self.reg(rt) & !(ZVA_BYTES - 1);
                for offset in (0..ZVA_BYTES).step_by(8) {
                    self.save(bus, base + offset, 3, 0)?;
                }
            }
            (0, 7, 1, 0) | (0, 7, 5, 0) | (3, 7, 5, 1) => {
                let now = self.now();
                bus.invalidate_instructions(self.id, now);
            }
            _ => {}
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn add(&mut self, sf: bool, sub: bool, s: bool, rd: u8, a: u64, b: u64, sp_dest: bool) {
        let (result, flags) = if sub {
            add_with_carry(a, !b, true, sf)
        } else {
            add_with_carry(a, b, false, sf)
        };
        if s {
            self.nzcv = flags;
            self.set(rd, result, sf);
        } else if sp_dest {
            self.set_sp_reg(rd, result, sf);
        } else {
            self.set(rd, result, sf);
        }
    }

    fn trap<B: Bus>(&mut self, bus: &mut B, op: Trap, imm: u16, next: u64) -> Result<Outcome, Exc> {
        let iss = imm as u32;
        let mut exc = match op {
            Trap::Svc => {
                let mut e = self.exception(class::SVC, iss, None);
                e.target = self.el.max(1);
                e
            }
            Trap::Hvc => {
                if self.el == 0 {
                    return Err(self.undefined());
                }
                let mut e = self.exception(class::HVC, iss, None);
                e.target = self.el.max(2);
                e
            }
            Trap::Smc => {
                if self.el == 0 {
                    return Err(self.undefined());
                }
                let now = self.now();
                if bus.secure_call(self.id, now, &mut self.x) {
                    self.pc = next;
                    return Ok(Outcome::Retired);
                }
                let mut e = self.exception(class::SMC, iss, None);
                e.target = 3;
                e
            }
            Trap::Brk => self.exception(class::BRK, iss, None),
            Trap::Hlt => return Err(self.undefined()),
        };
        if matches!(op, Trap::Svc | Trap::Hvc | Trap::Smc) {
            exc.return_pc = next;
        }
        Err(exc)
    }

    #[allow(clippy::too_many_arguments)]
    fn load_store<B: Bus>(
        &mut self,
        bus: &mut B,
        op: Mem,
        size: u8,
        rt: u8,
        rn: u8,
        addr: Address,
        pc: u64,
    ) -> Result<(), Exc> {
        let (address, writeback) = match addr {
            Address::Imm { offset, index, .. } => {
                self.check_sp(rn)?;
                let base = self.reg_sp(rn);
                match index {
                    Index::Offset => (base.wrapping_add(offset as u64), None),
                    Index::Pre => {
                        let a = base.wrapping_add(offset as u64);
                        (a, Some(a))
                    }
                    Index::Post => (base, Some(base.wrapping_add(offset as u64))),
                }
            }
            Address::Reg {
                rm,
                extend,
                shifted,
            } => {
                self.check_sp(rn)?;
                let amount = if shifted { size as u32 } else { 0 };
                let index = extend.apply(self.reg(rm), amount, true);
                (self.reg_sp(rn).wrapping_add(index), None)
            }
            Address::Literal { offset } => (pc.wrapping_add(offset as u64), None),
        };
        match op {
            Mem::Prefetch => {}
            Mem::Store => {
                let value = self.reg(rt);
                self.save(bus, address, size, value)?;
            }
            Mem::Load | Mem::LoadSigned64 | Mem::LoadSigned32 => {
                let raw = self.load(bus, address, size)?;
                let bits = 8u32 << size;
                let value = match op {
                    Mem::Load => raw,
                    Mem::LoadSigned64 => sign_extend(raw, bits) as u64,
                    _ => sign_extend(raw, bits) as u64 & 0xffff_ffff,
                };
                self.set(rt, value, true);
            }
        }
        if let Some(value) = writeback {
            if rn == 31 {
                self.set_sp(value);
            } else {
                self.x[rn as usize] = value;
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn pair<B: Bus>(
        &mut self,
        bus: &mut B,
        load: bool,
        signed: bool,
        size: u8,
        rt: u8,
        rt2: u8,
        rn: u8,
        offset: i64,
        index: Index,
    ) -> Result<(), Exc> {
        self.check_sp(rn)?;
        let base = self.reg_sp(rn);
        let address = match index {
            Index::Post => base,
            _ => base.wrapping_add(offset as u64),
        };
        let bytes = 1u64 << size;
        if load {
            let first = self.load(bus, address, size)?;
            let second = self.load(bus, address.wrapping_add(bytes), size)?;
            let widen = |v: u64| {
                if signed {
                    sign_extend(v, 32) as u64
                } else {
                    v
                }
            };
            self.set(rt, widen(first), true);
            self.set(rt2, widen(second), true);
        } else {
            let first = self.reg(rt);
            let second = self.reg(rt2);
            self.save(bus, address, size, first)?;
            self.save(bus, address.wrapping_add(bytes), size, second)?;
        }
        if index != Index::Offset {
            let value = base.wrapping_add(offset as u64);
            if rn == 31 {
                self.set_sp(value);
            } else {
                self.x[rn as usize] = value;
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn exclusive<B: Bus>(
        &mut self,
        bus: &mut B,
        op: Exclusive,
        size: u8,
        rs: u8,
        rt: u8,
        rt2: u8,
        rn: u8,
    ) -> Result<(), Exc> {
        self.check_sp(rn)?;
        let address = self.reg_sp(rn);
        let bytes = 1u64 << size;
        match op {
            Exclusive::Load { .. } => {
                if address & (bytes - 1) != 0 {
                    return Err(self.data_fault(Fault::Alignment, address, false));
                }
                let value = self.load(bus, address, size)?;
                self.monitor = Some((address, bytes));
                self.set(rt, value, true);
            }
            Exclusive::LoadPair { .. } => {
                if address & (bytes * 2 - 1) != 0 {
                    return Err(self.data_fault(Fault::Alignment, address, false));
                }
                let first = self.load(bus, address, size)?;
                let second = self.load(bus, address.wrapping_add(bytes), size)?;
                self.monitor = Some((address, bytes * 2));
                self.set(rt, first, true);
                self.set(rt2, second, true);
            }
            Exclusive::Store { .. } | Exclusive::StorePair { .. } => {
                let pair = matches!(op, Exclusive::StorePair { .. });
                let span = if pair { bytes * 2 } else { bytes };
                if address & (span - 1) != 0 {
                    return Err(self.data_fault(Fault::Alignment, address, true));
                }
                let held = self.monitor == Some((address, span));
                self.monitor = None;
                if held {
                    let first = self.reg(rt);
                    self.save(bus, address, size, first)?;
                    if pair {
                        let second = self.reg(rt2);
                        self.save(bus, address.wrapping_add(bytes), size, second)?;
                    }
                }
                self.set(rs, if held { 0 } else { 1 }, false);
            }
            Exclusive::StoreRelease | Exclusive::StoreLoRelease => {
                if address & (bytes - 1) != 0 {
                    return Err(self.data_fault(Fault::Alignment, address, true));
                }
                let value = self.reg(rt);
                self.save(bus, address, size, value)?;
            }
            Exclusive::LoadAcquire | Exclusive::LoadLoAcquire => {
                if address & (bytes - 1) != 0 {
                    return Err(self.data_fault(Fault::Alignment, address, false));
                }
                let value = self.load(bus, address, size)?;
                self.set(rt, value, true);
            }
        }
        Ok(())
    }

    fn atomic<B: Bus>(
        &mut self,
        bus: &mut B,
        op: Atomic,
        size: u8,
        rs: u8,
        rt: u8,
        rn: u8,
    ) -> Result<(), Exc> {
        self.check_sp(rn)?;
        let address = self.reg_sp(rn);
        let bytes = 1u64 << size;
        if address & (bytes - 1) != 0 {
            return Err(self.data_fault(Fault::Alignment, address, true));
        }
        let bits = 8 * bytes as u32;
        let mask = ones(bits);
        let old = self.load(bus, address, size)? & mask;
        let operand = self.reg(rs) & mask;
        let signed = |v: u64| sign_extend(v, bits);
        let new = match op {
            Atomic::Add => old.wrapping_add(operand),
            Atomic::Clear => old & !operand,
            Atomic::Eor => old ^ operand,
            Atomic::Set => old | operand,
            Atomic::SignedMax => {
                if signed(old) >= signed(operand) {
                    old
                } else {
                    operand
                }
            }
            Atomic::SignedMin => {
                if signed(old) <= signed(operand) {
                    old
                } else {
                    operand
                }
            }
            Atomic::UnsignedMax => old.max(operand),
            Atomic::UnsignedMin => old.min(operand),
            Atomic::Swap => operand,
        } & mask;
        self.save(bus, address, size, new)?;
        self.set(rt, old, true);
        Ok(())
    }

    fn compare_swap<B: Bus>(
        &mut self,
        bus: &mut B,
        size: u8,
        pair: bool,
        rs: u8,
        rt: u8,
        rn: u8,
    ) -> Result<(), Exc> {
        self.check_sp(rn)?;
        let address = self.reg_sp(rn);
        let bytes = 1u64 << size;
        let span = if pair { bytes * 2 } else { bytes };
        if address & (span - 1) != 0 {
            return Err(self.data_fault(Fault::Alignment, address, true));
        }
        let mask = ones(8 * bytes as u32);
        let first = self.load(bus, address, size)? & mask;
        let second = if pair {
            self.load(bus, address.wrapping_add(bytes), size)? & mask
        } else {
            0
        };
        let expected_first = self.reg(rs) & mask;
        let expected_second = if pair { self.reg(rs + 1) & mask } else { 0 };
        if first == expected_first && second == expected_second {
            let value = self.reg(rt);
            self.save(bus, address, size, value & mask)?;
            if pair {
                let value = self.reg(rt + 1);
                self.save(bus, address.wrapping_add(bytes), size, value & mask)?;
            }
        }
        self.set(rs, first, true);
        if pair {
            self.set(rs + 1, second, true);
        }
        Ok(())
    }

    fn min_el(reg: SysReg) -> u8 {
        match reg.op1() {
            3 => 0,
            4 | 5 => 2,
            6 => 3,
            _ => 1,
        }
    }

    fn read_sysreg(&self, reg: SysReg) -> Result<u64, Exc> {
        if self.el < Self::min_el(reg) && !el0_readable(reg) {
            return Err(self.undefined());
        }
        let value = match reg {
            sr::NZCV => (self.nzcv as u64) << 28,
            sr::DAIF => (self.daif as u64) << 6,
            sr::CURRENT_EL => (self.el as u64) << 2,
            sr::SPSEL => self.sp_sel as u64,
            sr::PAN => (self.pan as u64) << 22,
            sr::UAO => (self.uao as u64) << 23,
            sr::SP_EL0 if self.el > 0 => self.sp_el[0],
            sr::SP_EL1 if self.el > 1 => self.sp_el[1],
            sr::SP_EL2 if self.el > 2 => self.sp_el[2],
            sr::MIDR_EL1 => {
                if self.el == 1 {
                    self.sysreg(sr::VPIDR_EL2)
                } else {
                    MIDR_A76_R4P1
                }
            }
            sr::MPIDR_EL1 => {
                if self.el == 1 {
                    self.sysreg(sr::VMPIDR_EL2)
                } else {
                    mpidr(self.id)
                }
            }
            sr::DCZID_EL0 => ZVA_BYTES.trailing_zeros() as u64 - 2,
            sr::CNTPCT_EL0 => self.counter(),
            sr::CNTVCT_EL0 => self.counter().wrapping_sub(self.sysreg(sr::CNTVOFF_EL2)),
            sr::CNTP_TVAL_EL0 => {
                (self.sysreg(sr::CNTP_CVAL_EL0).wrapping_sub(self.counter())) & 0xffff_ffff
            }
            sr::CNTV_TVAL_EL0 => {
                let virt = self.counter().wrapping_sub(self.sysreg(sr::CNTVOFF_EL2));
                (self.sysreg(sr::CNTV_CVAL_EL0).wrapping_sub(virt)) & 0xffff_ffff
            }
            sr::CNTHP_TVAL_EL2 => {
                (self.sysreg(sr::CNTHP_CVAL_EL2).wrapping_sub(self.counter())) & 0xffff_ffff
            }
            sr::CNTP_CTL_EL0 => self.timer_ctl(sr::CNTP_CTL_EL0, sr::CNTP_CVAL_EL0, 0),
            sr::CNTV_CTL_EL0 => self.timer_ctl(
                sr::CNTV_CTL_EL0,
                sr::CNTV_CVAL_EL0,
                self.sysreg(sr::CNTVOFF_EL2),
            ),
            sr::CNTHP_CTL_EL2 => self.timer_ctl(sr::CNTHP_CTL_EL2, sr::CNTHP_CVAL_EL2, 0),
            other if STORED.contains(&other) || self.regs.contains_key(&other) => {
                self.sysreg(other)
            }
            _ => return Err(self.undefined()),
        };
        Ok(value)
    }

    fn timer_ctl(&self, ctl: SysReg, cval: SysReg, offset: u64) -> u64 {
        let control = self.sysreg(ctl) & 3;
        let count = self.counter().wrapping_sub(offset);
        let fired = control & 1 == 1 && count >= self.sysreg(cval);
        control | (fired as u64) << 2
    }

    fn write_sysreg(&mut self, reg: SysReg, value: u64) -> Result<(), Exc> {
        if self.el < Self::min_el(reg) && !el0_readable(reg) {
            return Err(self.undefined());
        }
        let read_only = sr::NAMES
            .iter()
            .any(|(r, _, access)| *r == reg && *access == sr::Access::ReadOnly);
        if read_only {
            return Err(self.undefined());
        }
        match reg {
            sr::NZCV => self.nzcv = ((value >> 28) & 0xf) as u8,
            sr::DAIF => self.daif = ((value >> 6) & 0xf) as u8,
            sr::SPSEL => self.sp_sel = value & 1 == 1,
            sr::PAN => self.pan = value >> 22 & 1 == 1,
            sr::UAO => self.uao = value >> 23 & 1 == 1,
            sr::SP_EL0 if self.el > 0 => self.sp_el[0] = value,
            sr::SP_EL1 if self.el > 1 => self.sp_el[1] = value,
            sr::SP_EL2 if self.el > 2 => self.sp_el[2] = value,
            sr::CNTP_TVAL_EL0 => {
                let target = self
                    .counter()
                    .wrapping_add(sign_extend(value & 0xffff_ffff, 32) as u64);
                self.set_sysreg(sr::CNTP_CVAL_EL0, target);
            }
            sr::CNTV_TVAL_EL0 => {
                let virt = self.counter().wrapping_sub(self.sysreg(sr::CNTVOFF_EL2));
                let target = virt.wrapping_add(sign_extend(value & 0xffff_ffff, 32) as u64);
                self.set_sysreg(sr::CNTV_CVAL_EL0, target);
            }
            sr::CNTHP_TVAL_EL2 => {
                let target = self
                    .counter()
                    .wrapping_add(sign_extend(value & 0xffff_ffff, 32) as u64);
                self.set_sysreg(sr::CNTHP_CVAL_EL2, target);
            }
            sr::CNTP_CTL_EL0 | sr::CNTV_CTL_EL0 | sr::CNTHP_CTL_EL2 => {
                self.set_sysreg(reg, value & 3);
            }
            other if STORED.contains(&other) => self.set_sysreg(other, value),
            _ => return Err(self.undefined()),
        }
        Ok(())
    }

    pub fn next_event(&self) -> Option<u64> {
        let mut best: Option<u64> = None;
        for (ctl, counter) in [
            (sr::CNTHCTL_EL2, self.counter()),
            (
                sr::CNTKCTL_EL1,
                self.counter().wrapping_sub(self.sysreg(sr::CNTVOFF_EL2)),
            ),
        ] {
            let control = self.sysreg(ctl);
            if control & (1 << 2) == 0 {
                continue;
            }
            let bit = (control >> 4) & 0xf;
            let falling = control & (1 << 3) != 0;
            let period = 2u64 << bit;
            let phase = if falling { 0 } else { 1u64 << bit };
            let current = counter % period;
            let wait = if current < phase {
                phase - current
            } else {
                period - current + phase
            };
            let at = (self.counter() + wait) * super::clock::TICKS_PER_COUNT;
            best = Some(best.map_or(at, |b| b.min(at)));
        }
        best
    }
}

pub fn mpidr(id: u8) -> u64 {
    0x8100_0000 | (id as u64) << 8
}

fn el0_readable(reg: SysReg) -> bool {
    matches!(
        reg,
        sr::NZCV
            | sr::DAIF
            | sr::FPCR
            | sr::FPSR
            | sr::TPIDR_EL0
            | sr::TPIDRRO_EL0
            | sr::CNTFRQ_EL0
            | sr::CNTPCT_EL0
            | sr::CNTVCT_EL0
            | sr::CNTP_TVAL_EL0
            | sr::CNTP_CTL_EL0
            | sr::CNTP_CVAL_EL0
            | sr::CNTV_TVAL_EL0
            | sr::CNTV_CTL_EL0
            | sr::CNTV_CVAL_EL0
    )
}

const STORED: &[SysReg] = &[
    sr::SCTLR_EL1,
    sr::ACTLR_EL1,
    sr::CPACR_EL1,
    sr::SCTLR_EL2,
    sr::ACTLR_EL2,
    sr::HCR_EL2,
    sr::MDCR_EL2,
    sr::CPTR_EL2,
    sr::HSTR_EL2,
    sr::HACR_EL2,
    sr::VPIDR_EL2,
    sr::VMPIDR_EL2,
    sr::TTBR0_EL1,
    sr::TTBR1_EL1,
    sr::TCR_EL1,
    sr::TTBR0_EL2,
    sr::TCR_EL2,
    sr::VTTBR_EL2,
    sr::VTCR_EL2,
    sr::SPSR_EL1,
    sr::ELR_EL1,
    sr::SPSR_EL2,
    sr::ELR_EL2,
    sr::ESR_EL1,
    sr::ESR_EL2,
    sr::FAR_EL1,
    sr::FAR_EL2,
    sr::HPFAR_EL2,
    sr::AFSR0_EL1,
    sr::AFSR1_EL1,
    sr::PAR_EL1,
    sr::MAIR_EL1,
    sr::AMAIR_EL1,
    sr::MAIR_EL2,
    sr::VBAR_EL1,
    sr::VBAR_EL2,
    sr::CONTEXTIDR_EL1,
    sr::TPIDR_EL1,
    sr::TPIDR_EL0,
    sr::TPIDRRO_EL0,
    sr::TPIDR_EL2,
    sr::CNTFRQ_EL0,
    sr::CNTKCTL_EL1,
    sr::CNTP_CVAL_EL0,
    sr::CNTV_CVAL_EL0,
    sr::CNTVOFF_EL2,
    sr::CNTHCTL_EL2,
    sr::CNTHP_CVAL_EL2,
    sr::CSSELR_EL1,
    sr::MDSCR_EL1,
    sr::OSLAR_EL1,
    sr::OSDLR_EL1,
    sr::FPCR,
    sr::FPSR,
];

fn logic(op: Logic, a: u64, b: u64) -> u64 {
    match op {
        Logic::And | Logic::Ands => a & b,
        Logic::Orr => a | b,
        Logic::Eor => a ^ b,
    }
}

pub fn cost(op: &Op) -> u64 {
    match op {
        Op::ThreeSource { op, .. } => match op {
            ThreeSource::Smulh | ThreeSource::Umulh => TIMING.multiply_high,
            _ => TIMING.multiply,
        },
        Op::TwoSource {
            op: TwoSource::Udiv | TwoSource::Sdiv,
            sf,
            ..
        } => {
            if *sf {
                TIMING.divide_x
            } else {
                TIMING.divide_w
            }
        }
        Op::Barrier { .. } => TIMING.barrier,
        _ => TIMING.base,
    }
}
