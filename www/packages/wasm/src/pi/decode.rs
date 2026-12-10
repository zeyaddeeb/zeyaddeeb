use super::bits::{bit, bit_masks, field, sign_extend, Extend, Shift};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Logic {
    And,
    Orr,
    Eor,
    Ands,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bitfield {
    Sbfm,
    Bfm,
    Ubfm,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Wide {
    Movn,
    Movz,
    Movk,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Select {
    Csel,
    Csinc,
    Csinv,
    Csneg,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OneSource {
    Rbit,
    Rev16,
    Rev32,
    Rev,
    Clz,
    Cls,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TwoSource {
    Udiv,
    Sdiv,
    Lslv,
    Lsrv,
    Asrv,
    Rorv,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThreeSource {
    Madd,
    Msub,
    Smaddl,
    Smsubl,
    Umaddl,
    Umsubl,
    Smulh,
    Umulh,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Jump {
    Br,
    Blr,
    Ret,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trap {
    Svc,
    Hvc,
    Smc,
    Brk,
    Hlt,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hint {
    Nop,
    Yield,
    Wfe,
    Wfi,
    Sev,
    Sevl,
    Other(u8),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Barrier {
    Clrex,
    Dsb,
    Dmb,
    Isb,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PStateField {
    SpSel,
    DaifSet,
    DaifClr,
    Pan,
    Uao,
    Other { op1: u8, op2: u8 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SysReg(pub u16);

impl SysReg {
    pub const fn new(op0: u16, op1: u16, crn: u16, crm: u16, op2: u16) -> SysReg {
        SysReg(op0 << 14 | op1 << 11 | crn << 7 | crm << 3 | op2)
    }

    pub fn op0(self) -> u16 {
        self.0 >> 14 & 3
    }

    pub fn op1(self) -> u16 {
        self.0 >> 11 & 7
    }

    pub fn crn(self) -> u16 {
        self.0 >> 7 & 15
    }

    pub fn crm(self) -> u16 {
        self.0 >> 3 & 15
    }

    pub fn op2(self) -> u16 {
        self.0 & 7
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mem {
    Store,
    Load,
    LoadSigned64,
    LoadSigned32,
    Prefetch,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Index {
    Offset,
    Pre,
    Post,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Address {
    Imm {
        offset: i64,
        index: Index,
        unscaled: bool,
        unprivileged: bool,
    },
    Reg {
        rm: u8,
        extend: Extend,
        shifted: bool,
    },
    Literal {
        offset: i64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Exclusive {
    Store { release: bool },
    Load { acquire: bool },
    StorePair { release: bool },
    LoadPair { acquire: bool },
    StoreRelease,
    LoadAcquire,
    StoreLoRelease,
    LoadLoAcquire,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Atomic {
    Add,
    Clear,
    Eor,
    Set,
    SignedMax,
    SignedMin,
    UnsignedMax,
    UnsignedMin,
    Swap,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Adr {
        rd: u8,
        offset: i64,
        page: bool,
    },
    AddImm {
        sf: bool,
        sub: bool,
        s: bool,
        rd: u8,
        rn: u8,
        imm: u16,
        shift12: bool,
    },
    LogicImm {
        sf: bool,
        op: Logic,
        rd: u8,
        rn: u8,
        imm: u64,
    },
    MoveWide {
        sf: bool,
        op: Wide,
        rd: u8,
        imm: u16,
        hw: u8,
    },
    Bitfield {
        sf: bool,
        op: Bitfield,
        rd: u8,
        rn: u8,
        immr: u8,
        imms: u8,
    },
    Extr {
        sf: bool,
        rd: u8,
        rn: u8,
        rm: u8,
        lsb: u8,
    },
    Branch {
        link: bool,
        offset: i64,
    },
    BranchCond {
        cond: u8,
        offset: i64,
    },
    CompareBranch {
        sf: bool,
        nonzero: bool,
        rt: u8,
        offset: i64,
    },
    TestBranch {
        nonzero: bool,
        bit: u8,
        rt: u8,
        offset: i64,
    },
    Jump {
        op: Jump,
        rn: u8,
    },
    Eret,
    Trap {
        op: Trap,
        imm: u16,
    },
    Hint(Hint),
    Barrier {
        op: Barrier,
        crm: u8,
    },
    PState {
        field: PStateField,
        imm: u8,
    },
    Mrs {
        reg: SysReg,
        rt: u8,
    },
    Msr {
        reg: SysReg,
        rt: u8,
    },
    Sys {
        op1: u8,
        crn: u8,
        crm: u8,
        op2: u8,
        rt: u8,
        load: bool,
    },
    LoadStore {
        op: Mem,
        size: u8,
        rt: u8,
        rn: u8,
        addr: Address,
    },
    Pair {
        load: bool,
        signed: bool,
        size: u8,
        rt: u8,
        rt2: u8,
        rn: u8,
        offset: i64,
        index: Index,
        nontemporal: bool,
    },
    Exclusive {
        op: Exclusive,
        size: u8,
        rs: u8,
        rt: u8,
        rt2: u8,
        rn: u8,
    },
    Atomic {
        op: Atomic,
        size: u8,
        acquire: bool,
        release: bool,
        rs: u8,
        rt: u8,
        rn: u8,
    },
    CompareSwap {
        size: u8,
        pair: bool,
        acquire: bool,
        release: bool,
        rs: u8,
        rt: u8,
        rn: u8,
    },
    Crc {
        castagnoli: bool,
        size: u8,
        rd: u8,
        rn: u8,
        rm: u8,
    },
    AddShifted {
        sf: bool,
        sub: bool,
        s: bool,
        rd: u8,
        rn: u8,
        rm: u8,
        shift: Shift,
        amount: u8,
    },
    AddExtended {
        sf: bool,
        sub: bool,
        s: bool,
        rd: u8,
        rn: u8,
        rm: u8,
        extend: Extend,
        amount: u8,
    },
    AddCarry {
        sf: bool,
        sub: bool,
        s: bool,
        rd: u8,
        rn: u8,
        rm: u8,
    },
    LogicShifted {
        sf: bool,
        op: Logic,
        invert: bool,
        rd: u8,
        rn: u8,
        rm: u8,
        shift: Shift,
        amount: u8,
    },
    CondCompare {
        sf: bool,
        negative: bool,
        immediate: bool,
        rn: u8,
        rm: u8,
        cond: u8,
        nzcv: u8,
    },
    Select {
        sf: bool,
        op: Select,
        rd: u8,
        rn: u8,
        rm: u8,
        cond: u8,
    },
    OneSource {
        sf: bool,
        op: OneSource,
        rd: u8,
        rn: u8,
    },
    TwoSource {
        sf: bool,
        op: TwoSource,
        rd: u8,
        rn: u8,
        rm: u8,
    },
    ThreeSource {
        sf: bool,
        op: ThreeSource,
        rd: u8,
        rn: u8,
        rm: u8,
        ra: u8,
    },
    Undefined,
}

fn reg(word: u32, low: u32) -> u8 {
    field(word, low, 5) as u8
}

fn offset(word: u32, low: u32, len: u32) -> i64 {
    sign_extend(field(word, low, len) as u64, len) * 4
}

pub fn decode(word: u32) -> Op {
    match field(word, 25, 4) {
        0b1000 | 0b1001 => data_immediate(word),
        0b1010 | 0b1011 => branch_system(word),
        0b0100 | 0b0110 | 0b1100 | 0b1110 => load_store(word),
        0b0101 | 0b1101 => data_register(word),
        _ => Op::Undefined,
    }
}

fn data_immediate(word: u32) -> Op {
    let sf = bit(word, 31);
    let rd = reg(word, 0);
    let rn = reg(word, 5);
    match field(word, 23, 3) {
        0b000 | 0b001 => {
            let imm = (field(word, 5, 19) << 2 | field(word, 29, 2)) as u64;
            let page = sf;
            let value = sign_extend(imm, 21);
            Op::Adr {
                rd,
                offset: if page { value << 12 } else { value },
                page,
            }
        }
        0b010 => Op::AddImm {
            sf,
            sub: bit(word, 30),
            s: bit(word, 29),
            rd,
            rn,
            imm: field(word, 10, 12) as u16,
            shift12: bit(word, 22),
        },
        0b100 => {
            let n = bit(word, 22);
            if !sf && n {
                return Op::Undefined;
            }
            let size = if sf { 64 } else { 32 };
            match bit_masks(n, field(word, 10, 6), field(word, 16, 6), true, size) {
                Some((imm, _)) => Op::LogicImm {
                    sf,
                    op: logic(field(word, 29, 2)),
                    rd,
                    rn,
                    imm,
                },
                None => Op::Undefined,
            }
        }
        0b101 => {
            let hw = field(word, 21, 2) as u8;
            if !sf && hw >= 2 {
                return Op::Undefined;
            }
            let op = match field(word, 29, 2) {
                0 => Wide::Movn,
                2 => Wide::Movz,
                3 => Wide::Movk,
                _ => return Op::Undefined,
            };
            Op::MoveWide {
                sf,
                op,
                rd,
                imm: field(word, 5, 16) as u16,
                hw,
            }
        }
        0b110 => {
            let n = bit(word, 22);
            let immr = field(word, 16, 6) as u8;
            let imms = field(word, 10, 6) as u8;
            if n != sf || (!sf && (immr >= 32 || imms >= 32)) {
                return Op::Undefined;
            }
            let op = match field(word, 29, 2) {
                0 => Bitfield::Sbfm,
                1 => Bitfield::Bfm,
                2 => Bitfield::Ubfm,
                _ => return Op::Undefined,
            };
            Op::Bitfield {
                sf,
                op,
                rd,
                rn,
                immr,
                imms,
            }
        }
        0b111 => {
            let lsb = field(word, 10, 6) as u8;
            if field(word, 29, 2) != 0
                || bit(word, 22) != sf
                || bit(word, 21)
                || (!sf && lsb >= 32)
            {
                return Op::Undefined;
            }
            Op::Extr {
                sf,
                rd,
                rn,
                rm: reg(word, 16),
                lsb,
            }
        }
        _ => Op::Undefined,
    }
}

fn logic(opc: u32) -> Logic {
    match opc {
        0 => Logic::And,
        1 => Logic::Orr,
        2 => Logic::Eor,
        _ => Logic::Ands,
    }
}

fn branch_system(word: u32) -> Op {
    let top = field(word, 29, 3);
    match top {
        0b000 | 0b100 => Op::Branch {
            link: top == 0b100,
            offset: offset(word, 0, 26),
        },
        0b001 | 0b101 => {
            let rt = reg(word, 0);
            if bit(word, 25) {
                Op::TestBranch {
                    nonzero: bit(word, 24),
                    bit: (field(word, 31, 1) << 5 | field(word, 19, 5)) as u8,
                    rt,
                    offset: offset(word, 5, 14),
                }
            } else {
                Op::CompareBranch {
                    sf: bit(word, 31),
                    nonzero: bit(word, 24),
                    rt,
                    offset: offset(word, 5, 19),
                }
            }
        }
        0b010 => {
            if field(word, 24, 2) == 0 && !bit(word, 4) {
                Op::BranchCond {
                    cond: field(word, 0, 4) as u8,
                    offset: offset(word, 5, 19),
                }
            } else {
                Op::Undefined
            }
        }
        0b110 => {
            if bit(word, 25) {
                jump(word)
            } else if bit(word, 24) {
                system(word)
            } else {
                trap(word)
            }
        }
        _ => Op::Undefined,
    }
}

fn trap(word: u32) -> Op {
    let opc = field(word, 21, 3);
    let ll = field(word, 0, 2);
    if field(word, 2, 3) != 0 {
        return Op::Undefined;
    }
    let op = match (opc, ll) {
        (0, 1) => Trap::Svc,
        (0, 2) => Trap::Hvc,
        (0, 3) => Trap::Smc,
        (1, 0) => Trap::Brk,
        (2, 0) => Trap::Hlt,
        _ => return Op::Undefined,
    };
    Op::Trap {
        op,
        imm: field(word, 5, 16) as u16,
    }
}

fn jump(word: u32) -> Op {
    let opc = field(word, 21, 4);
    let op2 = field(word, 16, 5);
    let op3 = field(word, 10, 6);
    let rn = reg(word, 5);
    let op4 = field(word, 0, 5);
    if op2 != 0b11111 || op3 != 0 || op4 != 0 {
        return Op::Undefined;
    }
    match opc {
        0 => Op::Jump { op: Jump::Br, rn },
        1 => Op::Jump { op: Jump::Blr, rn },
        2 => Op::Jump { op: Jump::Ret, rn },
        4 if rn == 31 => Op::Eret,
        _ => Op::Undefined,
    }
}

fn system(word: u32) -> Op {
    if field(word, 22, 2) != 0 {
        return Op::Undefined;
    }
    let load = bit(word, 21);
    let op0 = field(word, 19, 2);
    let op1 = field(word, 16, 3) as u8;
    let crn = field(word, 12, 4) as u8;
    let crm = field(word, 8, 4) as u8;
    let op2 = field(word, 5, 3) as u8;
    let rt = reg(word, 0);
    match (load, op0) {
        (false, 0) => {
            if crn == 2 && op1 == 3 && rt == 31 {
                Op::Hint(hint(crm << 3 | op2))
            } else if crn == 3 && op1 == 3 && rt == 31 {
                barrier(op2, crm)
            } else if crn == 4 && rt == 31 {
                Op::PState {
                    field: pstate(op1, op2),
                    imm: crm,
                }
            } else {
                Op::Undefined
            }
        }
        (_, 1) => Op::Sys {
            op1,
            crn,
            crm,
            op2,
            rt,
            load,
        },
        (_, 2) | (_, 3) => {
            let reg = SysReg::new(
                op0 as u16,
                op1 as u16,
                crn as u16,
                crm as u16,
                op2 as u16,
            );
            if load {
                Op::Mrs { reg, rt }
            } else {
                Op::Msr { reg, rt }
            }
        }
        _ => Op::Undefined,
    }
}

fn hint(code: u8) -> Hint {
    match code {
        0 => Hint::Nop,
        1 => Hint::Yield,
        2 => Hint::Wfe,
        3 => Hint::Wfi,
        4 => Hint::Sev,
        5 => Hint::Sevl,
        other => Hint::Other(other),
    }
}

fn barrier(op2: u8, crm: u8) -> Op {
    let op = match op2 {
        2 => Barrier::Clrex,
        4 => Barrier::Dsb,
        5 => Barrier::Dmb,
        6 => Barrier::Isb,
        _ => return Op::Undefined,
    };
    Op::Barrier { op, crm }
}

fn pstate(op1: u8, op2: u8) -> PStateField {
    match (op1, op2) {
        (0, 5) => PStateField::SpSel,
        (3, 6) => PStateField::DaifSet,
        (3, 7) => PStateField::DaifClr,
        (0, 4) => PStateField::Pan,
        (0, 3) => PStateField::Uao,
        _ => PStateField::Other { op1, op2 },
    }
}

fn load_store(word: u32) -> Op {
    if bit(word, 26) {
        return Op::Undefined;
    }
    match field(word, 27, 3) {
        0b001 => {
            if field(word, 24, 2) == 0 {
                exclusive(word)
            } else {
                Op::Undefined
            }
        }
        0b011 => {
            if field(word, 24, 2) == 0 {
                literal(word)
            } else {
                Op::Undefined
            }
        }
        0b101 => pair(word),
        0b111 => single(word),
        _ => Op::Undefined,
    }
}

fn exclusive(word: u32) -> Op {
    let size = field(word, 30, 2) as u8;
    let o2 = bit(word, 23);
    let load = bit(word, 22);
    let o1 = bit(word, 21);
    let o0 = bit(word, 15);
    let rs = reg(word, 16);
    let rt2 = reg(word, 10);
    let rn = reg(word, 5);
    let rt = reg(word, 0);
    if o1 && (o2 || size < 2) {
        if rt2 != 31 {
            return Op::Undefined;
        }
        let pair = !o2;
        if pair && (rs & 1 == 1 || rt & 1 == 1) {
            return Op::Undefined;
        }
        return Op::CompareSwap {
            size: if pair { 2 + (size & 1) } else { size },
            pair,
            acquire: load,
            release: o0,
            rs,
            rt,
            rn,
        };
    }
    let op = match (o2, load, o1) {
        (false, false, false) => Exclusive::Store { release: o0 },
        (false, true, false) => Exclusive::Load { acquire: o0 },
        (false, false, true) => Exclusive::StorePair { release: o0 },
        (false, true, true) => Exclusive::LoadPair { acquire: o0 },
        (true, false, false) if o0 => Exclusive::StoreRelease,
        (true, true, false) if o0 => Exclusive::LoadAcquire,
        (true, false, false) => Exclusive::StoreLoRelease,
        (true, true, false) => Exclusive::LoadLoAcquire,
        _ => return Op::Undefined,
    };
    Op::Exclusive {
        op,
        size,
        rs,
        rt,
        rt2,
        rn,
    }
}

fn atomic(word: u32) -> Op {
    let opc = field(word, 12, 3);
    let op = match (bit(word, 15), opc) {
        (false, 0) => Atomic::Add,
        (false, 1) => Atomic::Clear,
        (false, 2) => Atomic::Eor,
        (false, 3) => Atomic::Set,
        (false, 4) => Atomic::SignedMax,
        (false, 5) => Atomic::SignedMin,
        (false, 6) => Atomic::UnsignedMax,
        (false, 7) => Atomic::UnsignedMin,
        (true, 0) => Atomic::Swap,
        _ => return Op::Undefined,
    };
    Op::Atomic {
        op,
        size: field(word, 30, 2) as u8,
        acquire: bit(word, 23),
        release: bit(word, 22),
        rs: reg(word, 16),
        rt: reg(word, 0),
        rn: reg(word, 5),
    }
}

fn literal(word: u32) -> Op {
    let rt = reg(word, 0);
    let offset = offset(word, 5, 19);
    let (op, size) = match field(word, 30, 2) {
        0 => (Mem::Load, 2),
        1 => (Mem::Load, 3),
        2 => (Mem::LoadSigned64, 2),
        _ => (Mem::Prefetch, 3),
    };
    Op::LoadStore {
        op,
        size,
        rt,
        rn: 31,
        addr: Address::Literal { offset },
    }
}

fn pair(word: u32) -> Op {
    let opc = field(word, 30, 2);
    let load = bit(word, 22);
    let mode = field(word, 23, 2);
    let (size, signed) = match (opc, load) {
        (0, _) => (2, false),
        (1, true) if mode != 0 => (2, true),
        (2, _) => (3, false),
        _ => return Op::Undefined,
    };
    let index = match mode {
        0 | 2 => Index::Offset,
        1 => Index::Post,
        _ => Index::Pre,
    };
    let scale = size as u32;
    Op::Pair {
        load,
        signed,
        size,
        rt: reg(word, 0),
        rt2: reg(word, 10),
        rn: reg(word, 5),
        offset: sign_extend(field(word, 15, 7) as u64, 7) << scale,
        index,
        nontemporal: mode == 0,
    }
}

fn memory_op(size: u32, opc: u32) -> Option<Mem> {
    match (size, opc) {
        (_, 0) => Some(Mem::Store),
        (_, 1) => Some(Mem::Load),
        (3, 2) => Some(Mem::Prefetch),
        (2, 2) | (1, 2) | (0, 2) => Some(Mem::LoadSigned64),
        (1, 3) | (0, 3) => Some(Mem::LoadSigned32),
        _ => None,
    }
}

fn single(word: u32) -> Op {
    let size = field(word, 30, 2);
    let opc = field(word, 22, 2);
    let rt = reg(word, 0);
    let rn = reg(word, 5);
    if bit(word, 21) && !bit(word, 24) && field(word, 10, 2) == 0 {
        return atomic(word);
    }
    let Some(op) = memory_op(size, opc) else {
        return Op::Undefined;
    };
    let size8 = size as u8;
    if bit(word, 24) {
        return Op::LoadStore {
            op,
            size: size8,
            rt,
            rn,
            addr: Address::Imm {
                offset: (field(word, 10, 12) as i64) << size,
                index: Index::Offset,
                unscaled: false,
                unprivileged: false,
            },
        };
    }
    if bit(word, 21) {
        if field(word, 10, 2) != 0b10 {
            return Op::Undefined;
        }
        let option = field(word, 13, 3);
        if option & 0b010 == 0 {
            return Op::Undefined;
        }
        return Op::LoadStore {
            op,
            size: size8,
            rt,
            rn,
            addr: Address::Reg {
                rm: reg(word, 16),
                extend: Extend::from_bits(option),
                shifted: bit(word, 12),
            },
        };
    }
    let imm = sign_extend(field(word, 12, 9) as u64, 9);
    let (index, unscaled, unprivileged) = match field(word, 10, 2) {
        0 => (Index::Offset, true, false),
        1 => (Index::Post, false, false),
        2 => (Index::Offset, false, true),
        _ => (Index::Pre, false, false),
    };
    if op == Mem::Prefetch && (index != Index::Offset || unprivileged) {
        return Op::Undefined;
    }
    Op::LoadStore {
        op,
        size: size8,
        rt,
        rn,
        addr: Address::Imm {
            offset: imm,
            index,
            unscaled,
            unprivileged,
        },
    }
}

fn data_register(word: u32) -> Op {
    let sf = bit(word, 31);
    let rd = reg(word, 0);
    let rn = reg(word, 5);
    let rm = reg(word, 16);
    let amount = field(word, 10, 6) as u8;
    if !bit(word, 28) {
        if !bit(word, 24) {
            if !sf && amount >= 32 {
                return Op::Undefined;
            }
            let opc = field(word, 29, 2);
            return Op::LogicShifted {
                sf,
                op: logic(opc),
                invert: bit(word, 21),
                rd,
                rn,
                rm,
                shift: Shift::from_bits(field(word, 22, 2)),
                amount,
            };
        }
        let sub = bit(word, 30);
        let s = bit(word, 29);
        if !bit(word, 21) {
            let shift = field(word, 22, 2);
            if shift == 3 || (!sf && amount >= 32) {
                return Op::Undefined;
            }
            return Op::AddShifted {
                sf,
                sub,
                s,
                rd,
                rn,
                rm,
                shift: Shift::from_bits(shift),
                amount,
            };
        }
        let imm3 = field(word, 10, 3) as u8;
        if field(word, 22, 2) != 0 || imm3 > 4 {
            return Op::Undefined;
        }
        return Op::AddExtended {
            sf,
            sub,
            s,
            rd,
            rn,
            rm,
            extend: Extend::from_bits(field(word, 13, 3)),
            amount: imm3,
        };
    }
    if bit(word, 24) {
        return three_source(word);
    }
    match field(word, 21, 3) {
        0b000 => {
            if field(word, 10, 6) != 0 {
                return Op::Undefined;
            }
            Op::AddCarry {
                sf,
                sub: bit(word, 30),
                s: bit(word, 29),
                rd,
                rn,
                rm,
            }
        }
        0b010 => {
            if !bit(word, 29) || bit(word, 10) || bit(word, 4) {
                return Op::Undefined;
            }
            Op::CondCompare {
                sf,
                negative: !bit(word, 30),
                immediate: bit(word, 11),
                rn,
                rm,
                cond: field(word, 12, 4) as u8,
                nzcv: field(word, 0, 4) as u8,
            }
        }
        0b100 => {
            if bit(word, 29) || bit(word, 11) {
                return Op::Undefined;
            }
            let op = match (bit(word, 30), bit(word, 10)) {
                (false, false) => Select::Csel,
                (false, true) => Select::Csinc,
                (true, false) => Select::Csinv,
                (true, true) => Select::Csneg,
            };
            Op::Select {
                sf,
                op,
                rd,
                rn,
                rm,
                cond: field(word, 12, 4) as u8,
            }
        }
        0b110 => {
            if bit(word, 29) {
                return Op::Undefined;
            }
            let opcode = field(word, 10, 6);
            if bit(word, 30) {
                if rm != 0 {
                    return Op::Undefined;
                }
                let op = match (opcode, sf) {
                    (0, _) => OneSource::Rbit,
                    (1, _) => OneSource::Rev16,
                    (2, true) => OneSource::Rev32,
                    (2, false) => OneSource::Rev,
                    (3, true) => OneSource::Rev,
                    (4, _) => OneSource::Clz,
                    (5, _) => OneSource::Cls,
                    _ => return Op::Undefined,
                };
                Op::OneSource { sf, op, rd, rn }
            } else {
                if opcode >> 3 == 0b010 {
                    let size = (opcode & 3) as u8;
                    if (size == 3) != sf {
                        return Op::Undefined;
                    }
                    return Op::Crc {
                        castagnoli: opcode & 4 != 0,
                        size,
                        rd,
                        rn,
                        rm,
                    };
                }
                let op = match opcode {
                    2 => TwoSource::Udiv,
                    3 => TwoSource::Sdiv,
                    8 => TwoSource::Lslv,
                    9 => TwoSource::Lsrv,
                    10 => TwoSource::Asrv,
                    11 => TwoSource::Rorv,
                    _ => return Op::Undefined,
                };
                Op::TwoSource { sf, op, rd, rn, rm }
            }
        }
        _ => Op::Undefined,
    }
}

fn three_source(word: u32) -> Op {
    let sf = bit(word, 31);
    if field(word, 29, 2) != 0 {
        return Op::Undefined;
    }
    let ra = reg(word, 10);
    let o0 = bit(word, 15);
    let op = match (sf, field(word, 21, 3), o0) {
        (_, 0, false) => ThreeSource::Madd,
        (_, 0, true) => ThreeSource::Msub,
        (true, 1, false) => ThreeSource::Smaddl,
        (true, 1, true) => ThreeSource::Smsubl,
        (true, 2, false) => ThreeSource::Smulh,
        (true, 5, false) => ThreeSource::Umaddl,
        (true, 5, true) => ThreeSource::Umsubl,
        (true, 6, false) => ThreeSource::Umulh,
        _ => return Op::Undefined,
    };
    Op::ThreeSource {
        sf,
        op,
        rd: reg(word, 0),
        rn: reg(word, 5),
        rm: reg(word, 16),
        ra,
    }
}
