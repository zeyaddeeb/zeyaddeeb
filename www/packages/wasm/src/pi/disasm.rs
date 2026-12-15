use super::bits::{Extend, Shift, CONDITIONS};
use super::decode::{
    Address, Atomic, Barrier, Bitfield, Exclusive, Hint, Index, Jump, Logic, Mem, OneSource, Op,
    PStateField, Select, ThreeSource, Trap, TwoSource, Wide,
};
use super::sysregs;

fn zr(n: u8, sf: bool) -> String {
    match (n, sf) {
        (31, true) => "xzr".into(),
        (31, false) => "wzr".into(),
        (n, true) => format!("x{n}"),
        (n, false) => format!("w{n}"),
    }
}

fn sp(n: u8, sf: bool) -> String {
    match (n, sf) {
        (31, true) => "sp".into(),
        (31, false) => "wsp".into(),
        _ => zr(n, sf),
    }
}

fn hex(value: i64) -> String {
    if value < 0 {
        format!("#-0x{:x}", value.unsigned_abs())
    } else {
        format!("#0x{value:x}")
    }
}

fn target(pc: u64, offset: i64) -> String {
    format!("0x{:x}", pc.wrapping_add(offset as u64))
}

fn shifted(shift: Shift, amount: u8) -> String {
    if shift == Shift::Lsl && amount == 0 {
        String::new()
    } else {
        format!(", {} #{amount}", shift.name())
    }
}

fn invert(cond: u8) -> &'static str {
    CONDITIONS[(cond ^ 1) as usize]
}

fn any_movz(value: u64, size: u32) -> bool {
    (0..=size - 16)
        .step_by(16)
        .any(|shift| value & !(0xffffu64 << shift) == 0)
}

fn mask(value: u64, size: u32) -> u64 {
    if size == 32 {
        value & 0xffff_ffff
    } else {
        value
    }
}

fn movz_alias(value: u64, shift: u32, size: u32) -> bool {
    let value = mask(value, size);
    if value == 0 && shift != 0 {
        return false;
    }
    value & !(0xffffu64 << shift) == 0
}

fn movn_alias(value: u64, shift: u32, size: u32) -> bool {
    if any_movz(value, size) {
        return false;
    }
    movz_alias(mask(!value, size), shift, size)
}

fn any_mov_alias(value: u64, size: u32) -> bool {
    any_movz(value, size) || any_movz(mask(!value, size), size)
}

fn signed(value: u64, size: u32) -> i64 {
    if size == 32 {
        value as u32 as i32 as i64
    } else {
        value as i64
    }
}

pub fn disassemble(op: &Op, word: u32, pc: u64) -> String {
    match *op {
        Op::Adr { rd, offset, page } => {
            let base = if page { pc & !0xfff } else { pc };
            format!(
                "{} {}, {}",
                if page { "adrp" } else { "adr" },
                zr(rd, true),
                target(base, offset)
            )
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
            let shift = if shift12 { ", lsl #12" } else { "" };
            let value = hex(imm as i64);
            if !sub && !s && imm == 0 && !shift12 && (rd == 31 || rn == 31) {
                return format!("mov {}, {}", sp(rd, sf), sp(rn, sf));
            }
            if s && rd == 31 {
                let name = if sub { "cmp" } else { "cmn" };
                return format!("{name} {}, {value}{shift}", sp(rn, sf));
            }
            let name = match (sub, s) {
                (false, false) => "add",
                (false, true) => "adds",
                (true, false) => "sub",
                (true, true) => "subs",
            };
            let dest = if s { zr(rd, sf) } else { sp(rd, sf) };
            format!("{name} {dest}, {}, {value}{shift}", sp(rn, sf))
        }
        Op::LogicImm {
            sf,
            op,
            rd,
            rn,
            imm,
        } => {
            let size = if sf { 64 } else { 32 };
            if op == Logic::Orr && rn == 31 && !any_mov_alias(imm, size) {
                return format!("mov {}, {}", sp(rd, sf), hex(signed(imm, size)));
            }
            if op == Logic::Ands && rd == 31 {
                return format!("tst {}, #0x{imm:x}", zr(rn, sf));
            }
            let name = match op {
                Logic::And => "and",
                Logic::Orr => "orr",
                Logic::Eor => "eor",
                Logic::Ands => "ands",
            };
            let dest = if op == Logic::Ands {
                zr(rd, sf)
            } else {
                sp(rd, sf)
            };
            format!("{name} {dest}, {}, #0x{imm:x}", zr(rn, sf))
        }
        Op::MoveWide {
            sf,
            op,
            rd,
            imm,
            hw,
        } => {
            let size = if sf { 64 } else { 32 };
            let shift = hw as u32 * 16;
            let value = (imm as u64) << shift;
            match op {
                Wide::Movz if movz_alias(value, shift, size) => {
                    return format!("mov {}, {}", zr(rd, sf), hex(signed(value, size)));
                }
                Wide::Movn => {
                    let inverted = mask(!value, size);
                    if movn_alias(inverted, shift, size) {
                        return format!("mov {}, {}", zr(rd, sf), hex(signed(inverted, size)));
                    }
                }
                _ => {}
            }
            let name = match op {
                Wide::Movn => "movn",
                Wide::Movz => "movz",
                Wide::Movk => "movk",
            };
            let suffix = if shift == 0 {
                String::new()
            } else {
                format!(", lsl #{shift}")
            };
            format!("{name} {}, {}{suffix}", zr(rd, sf), hex(imm as i64))
        }
        Op::Bitfield {
            sf,
            op,
            rd,
            rn,
            immr,
            imms,
        } => bitfield(sf, op, rd, rn, immr as i32, imms as i32),
        Op::Extr {
            sf,
            rd,
            rn,
            rm,
            lsb,
        } => {
            if rn == rm {
                format!("ror {}, {}, {}", zr(rd, sf), zr(rn, sf), hex(lsb as i64))
            } else {
                format!(
                    "extr {}, {}, {}, {}",
                    zr(rd, sf),
                    zr(rn, sf),
                    zr(rm, sf),
                    hex(lsb as i64)
                )
            }
        }
        Op::Branch { link, offset } => {
            format!("{} {}", if link { "bl" } else { "b" }, target(pc, offset))
        }
        Op::BranchCond { cond, offset } => {
            format!("b.{} {}", CONDITIONS[cond as usize], target(pc, offset))
        }
        Op::CompareBranch {
            sf,
            nonzero,
            rt,
            offset,
        } => format!(
            "{} {}, {}",
            if nonzero { "cbnz" } else { "cbz" },
            zr(rt, sf),
            target(pc, offset)
        ),
        Op::TestBranch {
            nonzero,
            bit,
            rt,
            offset,
        } => format!(
            "{} {}, {}, {}",
            if nonzero { "tbnz" } else { "tbz" },
            zr(rt, bit >= 32),
            hex(bit as i64),
            target(pc, offset)
        ),
        Op::Jump { op, rn } => match op {
            Jump::Br => format!("br {}", zr(rn, true)),
            Jump::Blr => format!("blr {}", zr(rn, true)),
            Jump::Ret if rn == 30 => "ret".into(),
            Jump::Ret => format!("ret {}", zr(rn, true)),
        },
        Op::Eret => "eret".into(),
        Op::Trap { op, imm } => {
            let name = match op {
                Trap::Svc => "svc",
                Trap::Hvc => "hvc",
                Trap::Smc => "smc",
                Trap::Brk => "brk",
                Trap::Hlt => "hlt",
            };
            if imm == 0 {
                format!("{name} #0")
            } else {
                format!("{name} {}", hex(imm as i64))
            }
        }
        Op::Hint(which) => match which {
            Hint::Nop => "nop".into(),
            Hint::Yield => "yield".into(),
            Hint::Wfe => "wfe".into(),
            Hint::Wfi => "wfi".into(),
            Hint::Sev => "sev".into(),
            Hint::Sevl => "sevl".into(),
            Hint::Other(code) => hint_name(code),
        },
        Op::Barrier { op, crm } => barrier(op, crm),
        Op::PState { field, imm } => {
            let name = match field {
                PStateField::SpSel => "SPSel".to_string(),
                PStateField::DaifSet => "DAIFSet".to_string(),
                PStateField::DaifClr => "DAIFClr".to_string(),
                PStateField::Pan => "PAN".to_string(),
                PStateField::Uao => "UAO".to_string(),
                PStateField::Other { op1, op2 } => {
                    return format!("msr S0_{op1}_C4_C{imm}_{op2}, xzr");
                }
            };
            format!("msr {name}, {}", hex(imm as i64))
        }
        Op::Mrs { reg, rt } => format!("mrs {}, {}", zr(rt, true), sysregs::name(reg, true)),
        Op::Msr { reg, rt } => format!("msr {}, {}", sysregs::name(reg, false), zr(rt, true)),
        Op::Sys {
            op1,
            crn,
            crm,
            op2,
            rt,
            load,
        } => {
            if load {
                return format!(
                    "sysl {}, {}, c{crn}, c{crm}, {}",
                    zr(rt, true),
                    hex(op1 as i64),
                    hex(op2 as i64)
                );
            }
            match sysregs::sys_op(op1, crn, crm, op2) {
                Some(known) if known.takes_register => {
                    format!("{} {}, {}", known.group, known.name, zr(rt, true))
                }
                Some(known) if rt == 31 => format!("{} {}", known.group, known.name),
                _ => {
                    let reg = if rt == 31 {
                        String::new()
                    } else {
                        format!(", {}", zr(rt, true))
                    };
                    format!(
                        "sys {}, c{crn}, c{crm}, {}{reg}",
                        hex(op1 as i64),
                        hex(op2 as i64)
                    )
                }
            }
        }
        Op::LoadStore {
            op,
            size,
            rt,
            rn,
            addr,
        } => load_store(op, size, rt, rn, addr, pc),
        Op::Pair {
            load,
            signed,
            size,
            rt,
            rt2,
            rn,
            offset,
            index,
            nontemporal,
        } => {
            let name = match (load, signed, nontemporal) {
                (true, true, _) => "ldpsw",
                (true, false, true) => "ldnp",
                (true, false, false) => "ldp",
                (false, _, true) => "stnp",
                (false, _, false) => "stp",
            };
            let sf = size == 3 || signed;
            format!(
                "{name} {}, {}, {}",
                zr(rt, sf),
                zr(rt2, sf),
                indexed(rn, offset, index)
            )
        }
        Op::Exclusive {
            op,
            size,
            rs,
            rt,
            rt2,
            rn,
        } => exclusive(op, size, rs, rt, rt2, rn),
        Op::Atomic {
            op,
            size,
            acquire,
            release,
            rs,
            rt,
            rn,
        } => atomic(op, size, acquire, release, rs, rt, rn),
        Op::CompareSwap {
            size,
            pair,
            acquire,
            release,
            rs,
            rt,
            rn,
        } => compare_swap(size, pair, acquire, release, rs, rt, rn),
        Op::Crc {
            castagnoli,
            size,
            rd,
            rn,
            rm,
        } => {
            let suffix = ["b", "h", "w", "x"][size as usize];
            let c = if castagnoli { "c" } else { "" };
            format!(
                "crc32{c}{suffix} {}, {}, {}",
                zr(rd, false),
                zr(rn, false),
                zr(rm, size == 3)
            )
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
            let tail = shifted(shift, amount);
            if s && rd == 31 {
                let name = if sub { "cmp" } else { "cmn" };
                return format!("{name} {}, {}{tail}", zr(rn, sf), zr(rm, sf));
            }
            if sub && rn == 31 {
                let name = if s { "negs" } else { "neg" };
                return format!("{name} {}, {}{tail}", zr(rd, sf), zr(rm, sf));
            }
            let name = match (sub, s) {
                (false, false) => "add",
                (false, true) => "adds",
                (true, false) => "sub",
                (true, true) => "subs",
            };
            format!(
                "{name} {}, {}, {}{tail}",
                zr(rd, sf),
                zr(rn, sf),
                zr(rm, sf)
            )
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
            let rm_wide = sf && extend.is_64();
            let dest_sp = !s && rd == 31;
            let source_sp = rn == 31;
            let plain = (dest_sp || source_sp)
                && ((sf && extend == Extend::Uxtx) || (!sf && extend == Extend::Uxtw));
            let tail = if plain {
                if amount == 0 {
                    String::new()
                } else {
                    format!(", lsl #{amount}")
                }
            } else if amount == 0 {
                format!(", {}", extend.name())
            } else {
                format!(", {} #{amount}", extend.name())
            };
            if s && rd == 31 {
                let name = if sub { "cmp" } else { "cmn" };
                return format!("{name} {}, {}{tail}", sp(rn, sf), zr(rm, rm_wide));
            }
            let name = match (sub, s) {
                (false, false) => "add",
                (false, true) => "adds",
                (true, false) => "sub",
                (true, true) => "subs",
            };
            let dest = if s { zr(rd, sf) } else { sp(rd, sf) };
            format!("{name} {dest}, {}, {}{tail}", sp(rn, sf), zr(rm, rm_wide))
        }
        Op::AddCarry {
            sf,
            sub,
            s,
            rd,
            rn,
            rm,
        } => {
            if sub && rn == 31 {
                let name = if s { "ngcs" } else { "ngc" };
                return format!("{name} {}, {}", zr(rd, sf), zr(rm, sf));
            }
            let name = match (sub, s) {
                (false, false) => "adc",
                (false, true) => "adcs",
                (true, false) => "sbc",
                (true, true) => "sbcs",
            };
            format!("{name} {}, {}, {}", zr(rd, sf), zr(rn, sf), zr(rm, sf))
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
            let tail = shifted(shift, amount);
            if op == Logic::Orr && !invert && rn == 31 && amount == 0 && shift == Shift::Lsl {
                return format!("mov {}, {}", zr(rd, sf), zr(rm, sf));
            }
            if op == Logic::Orr && invert && rn == 31 {
                return format!("mvn {}, {}{tail}", zr(rd, sf), zr(rm, sf));
            }
            if op == Logic::Ands && !invert && rd == 31 {
                return format!("tst {}, {}{tail}", zr(rn, sf), zr(rm, sf));
            }
            let name = match (op, invert) {
                (Logic::And, false) => "and",
                (Logic::And, true) => "bic",
                (Logic::Orr, false) => "orr",
                (Logic::Orr, true) => "orn",
                (Logic::Eor, false) => "eor",
                (Logic::Eor, true) => "eon",
                (Logic::Ands, false) => "ands",
                (Logic::Ands, true) => "bics",
            };
            format!(
                "{name} {}, {}, {}{tail}",
                zr(rd, sf),
                zr(rn, sf),
                zr(rm, sf)
            )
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
            let name = if negative { "ccmn" } else { "ccmp" };
            let second = if immediate {
                hex(rm as i64)
            } else {
                zr(rm, sf)
            };
            format!(
                "{name} {}, {second}, {}, {}",
                zr(rn, sf),
                hex(nzcv as i64),
                CONDITIONS[cond as usize]
            )
        }
        Op::Select {
            sf,
            op,
            rd,
            rn,
            rm,
            cond,
        } => select(sf, op, rd, rn, rm, cond),
        Op::OneSource { sf, op, rd, rn } => {
            let name = match op {
                OneSource::Rbit => "rbit",
                OneSource::Rev16 => "rev16",
                OneSource::Rev32 => "rev32",
                OneSource::Rev => "rev",
                OneSource::Clz => "clz",
                OneSource::Cls => "cls",
            };
            format!("{name} {}, {}", zr(rd, sf), zr(rn, sf))
        }
        Op::TwoSource { sf, op, rd, rn, rm } => {
            let name = match op {
                TwoSource::Udiv => "udiv",
                TwoSource::Sdiv => "sdiv",
                TwoSource::Lslv => "lsl",
                TwoSource::Lsrv => "lsr",
                TwoSource::Asrv => "asr",
                TwoSource::Rorv => "ror",
            };
            format!("{name} {}, {}, {}", zr(rd, sf), zr(rn, sf), zr(rm, sf))
        }
        Op::ThreeSource {
            sf,
            op,
            rd,
            rn,
            rm,
            ra,
        } => three_source(sf, op, rd, rn, rm, ra),
        Op::Undefined => {
            if word >> 16 == 0 {
                format!("udf {}", hex(word as i64))
            } else {
                "<unknown>".into()
            }
        }
    }
}

fn bitfield(sf: bool, op: Bitfield, rd: u8, rn: u8, immr: i32, imms: i32) -> String {
    let size = if sf { 64 } else { 32 };
    let top = size - 1;
    if op == Bitfield::Bfm {
        let lsb = (size - immr) % size;
        if rn == 31 && (immr == 0 || imms < immr) {
            return format!("bfc {}, #{lsb}, #{}", zr(rd, sf), imms + 1);
        }
        if imms < immr {
            return format!("bfi {}, {}, #{lsb}, #{}", zr(rd, sf), zr(rn, sf), imms + 1);
        }
        return format!(
            "bfxil {}, {}, #{immr}, #{}",
            zr(rd, sf),
            zr(rn, sf),
            imms - immr + 1
        );
    }
    let signed = op == Bitfield::Sbfm;
    if immr == 0 {
        let name = match imms {
            7 if signed => Some("sxtb"),
            7 if !sf => Some("uxtb"),
            15 if signed => Some("sxth"),
            15 if !sf => Some("uxth"),
            31 if sf && signed => Some("sxtw"),
            _ => None,
        };
        if let Some(name) = name {
            return format!("{name} {}, {}", zr(rd, sf), zr(rn, false));
        }
    }
    if !signed && imms != top && imms + 1 == immr {
        return format!("lsl {}, {}, #{}", zr(rd, sf), zr(rn, sf), top - imms);
    }
    if imms == top {
        let name = if signed { "asr" } else { "lsr" };
        return format!("{name} {}, {}, #{immr}", zr(rd, sf), zr(rn, sf));
    }
    if immr > imms {
        let name = if signed { "sbfiz" } else { "ubfiz" };
        return format!(
            "{name} {}, {}, #{}, #{}",
            zr(rd, sf),
            zr(rn, sf),
            size - immr,
            imms + 1
        );
    }
    let name = if signed { "sbfx" } else { "ubfx" };
    format!(
        "{name} {}, {}, #{immr}, #{}",
        zr(rd, sf),
        zr(rn, sf),
        imms - immr + 1
    )
}

fn barrier(op: Barrier, crm: u8) -> String {
    let option = match crm {
        1 => Some("oshld"),
        2 => Some("oshst"),
        3 => Some("osh"),
        5 => Some("nshld"),
        6 => Some("nshst"),
        7 => Some("nsh"),
        9 => Some("ishld"),
        10 => Some("ishst"),
        11 => Some("ish"),
        13 => Some("ld"),
        14 => Some("st"),
        15 => Some("sy"),
        _ => None,
    };
    match op {
        Barrier::Dsb if crm == 0 => "ssbb".into(),
        Barrier::Dsb if crm == 4 => "pssbb".into(),
        Barrier::Dsb | Barrier::Dmb => {
            let name = if op == Barrier::Dsb { "dsb" } else { "dmb" };
            match option {
                Some(option) => format!("{name} {option}"),
                None => format!("{name} #{crm}"),
            }
        }
        Barrier::Isb if crm == 15 => "isb".into(),
        Barrier::Isb => format!("isb #{crm}"),
        Barrier::Clrex if crm == 15 => "clrex".into(),
        Barrier::Clrex => format!("clrex {}", hex(crm as i64)),
    }
}

fn hint_name(code: u8) -> String {
    match code {
        6 => "dgh".into(),
        16 => "esb".into(),
        20 => "csdb".into(),
        48 => "stshh keep".into(),
        49 => "stshh strm".into(),
        50 => "shuh".into(),
        51 => "shuh ph".into(),
        52 => "stcph".into(),
        7 | 8 | 10 | 12 | 14 | 24..=31 | 39 | 40 => format!("hint #{code}"),
        _ => format!("hint {}", hex(code as i64)),
    }
}

fn indexed(rn: u8, offset: i64, index: Index) -> String {
    let base = sp(rn, true);
    match index {
        Index::Offset if offset == 0 => format!("[{base}]"),
        Index::Offset => format!("[{base}, {}]", hex(offset)),
        Index::Pre => format!("[{base}, {}]!", hex(offset)),
        Index::Post => format!("[{base}], {}", hex(offset)),
    }
}

fn prefetch(rt: u8) -> String {
    if rt == 0x18 {
        return "ir".into();
    }
    let kind = match rt >> 3 {
        0 => Some("pld"),
        1 => Some("pli"),
        2 => Some("pst"),
        _ => None,
    };
    let level = match (rt >> 1) & 3 {
        0 => Some("l1"),
        1 => Some("l2"),
        2 => Some("l3"),
        _ => Some("slc"),
    };
    match (kind, level) {
        (Some(kind), Some(level)) => {
            let policy = if rt & 1 == 1 { "strm" } else { "keep" };
            format!("{kind}{level}{policy}")
        }
        _ => hex(rt as i64),
    }
}

fn load_store(op: Mem, size: u8, rt: u8, rn: u8, addr: Address, pc: u64) -> String {
    let suffix = match size {
        0 => "b",
        1 => "h",
        _ => "",
    };
    let (stem, sf) = match op {
        Mem::Store => ("st", size == 3),
        Mem::Load => ("ld", size == 3),
        Mem::LoadSigned64 => ("ld", true),
        Mem::LoadSigned32 => ("ld", false),
        Mem::Prefetch => ("prf", true),
    };
    let sign = match op {
        Mem::LoadSigned64 | Mem::LoadSigned32 => "s",
        _ => "",
    };
    let sized = match op {
        Mem::LoadSigned64 if size == 2 => "w",
        _ => suffix,
    };
    let first = if op == Mem::Prefetch {
        prefetch(rt)
    } else {
        zr(rt, sf)
    };
    let (form, operand) = match addr {
        Address::Imm {
            offset,
            index,
            unscaled,
            unprivileged,
        } => {
            let form = if unscaled {
                "ur"
            } else if unprivileged {
                "tr"
            } else {
                "r"
            };
            (form, indexed(rn, offset, index))
        }
        Address::Reg {
            rm,
            extend,
            shifted,
        } => {
            let amount = if shifted { size } else { 0 };
            let index = zr(rm, extend.is_64());
            let tail = match (extend, shifted) {
                (Extend::Uxtx, false) => String::new(),
                (Extend::Uxtx, true) => format!(", lsl #{amount}"),
                (_, false) => format!(", {}", extend.name()),
                (_, true) => format!(", {} #{amount}", extend.name()),
            };
            ("r", format!("[{}, {index}{tail}]", sp(rn, true)))
        }
        Address::Literal { offset } => ("r", target(pc, offset)),
    };
    let name = if op == Mem::Prefetch {
        if form == "ur" {
            "prfum".to_string()
        } else {
            "prfm".to_string()
        }
    } else {
        format!("{stem}{form}{sign}{sized}")
    };
    format!("{name} {first}, {operand}")
}

fn exclusive(op: Exclusive, size: u8, rs: u8, rt: u8, rt2: u8, rn: u8) -> String {
    let suffix = match size {
        0 => "b",
        1 => "h",
        _ => "",
    };
    let sf = size == 3;
    let base = format!("[{}]", sp(rn, true));
    match op {
        Exclusive::Store { release } => format!(
            "{}{suffix} {}, {}, {base}",
            if release { "stlxr" } else { "stxr" },
            zr(rs, false),
            zr(rt, sf)
        ),
        Exclusive::Load { acquire } => format!(
            "{}{suffix} {}, {base}",
            if acquire { "ldaxr" } else { "ldxr" },
            zr(rt, sf)
        ),
        Exclusive::StorePair { release } => format!(
            "{} {}, {}, {}, {base}",
            if release { "stlxp" } else { "stxp" },
            zr(rs, false),
            zr(rt, sf),
            zr(rt2, sf)
        ),
        Exclusive::LoadPair { acquire } => format!(
            "{} {}, {}, {base}",
            if acquire { "ldaxp" } else { "ldxp" },
            zr(rt, sf),
            zr(rt2, sf)
        ),
        Exclusive::StoreRelease => format!("stlr{suffix} {}, {base}", zr(rt, sf)),
        Exclusive::LoadAcquire => format!("ldar{suffix} {}, {base}", zr(rt, sf)),
        Exclusive::StoreLoRelease => format!("stllr{suffix} {}, {base}", zr(rt, sf)),
        Exclusive::LoadLoAcquire => format!("ldlar{suffix} {}, {base}", zr(rt, sf)),
    }
}

fn ordering(acquire: bool, release: bool) -> &'static str {
    match (acquire, release) {
        (false, false) => "",
        (true, false) => "a",
        (false, true) => "l",
        (true, true) => "al",
    }
}

fn atomic(op: Atomic, size: u8, acquire: bool, release: bool, rs: u8, rt: u8, rn: u8) -> String {
    let stem = match op {
        Atomic::Add => "add",
        Atomic::Clear => "clr",
        Atomic::Eor => "eor",
        Atomic::Set => "set",
        Atomic::SignedMax => "smax",
        Atomic::SignedMin => "smin",
        Atomic::UnsignedMax => "umax",
        Atomic::UnsignedMin => "umin",
        Atomic::Swap => "swp",
    };
    let suffix = match size {
        0 => "b",
        1 => "h",
        _ => "",
    };
    let sf = size == 3;
    let base = format!("[{}]", sp(rn, true));
    let order = ordering(acquire, release);
    if op == Atomic::Swap {
        return format!("swp{order}{suffix} {}, {}, {base}", zr(rs, sf), zr(rt, sf));
    }
    if rt == 31 && !acquire {
        let order = if release { "l" } else { "" };
        return format!("st{stem}{order}{suffix} {}, {base}", zr(rs, sf));
    }
    format!(
        "ld{stem}{order}{suffix} {}, {}, {base}",
        zr(rs, sf),
        zr(rt, sf)
    )
}

fn compare_swap(
    size: u8,
    pair: bool,
    acquire: bool,
    release: bool,
    rs: u8,
    rt: u8,
    rn: u8,
) -> String {
    let order = ordering(acquire, release);
    let base = format!("[{}]", sp(rn, true));
    let sf = size == 3;
    if pair {
        return format!(
            "casp{order} {}, {}, {}, {}, {base}",
            zr(rs, sf),
            zr(rs + 1, sf),
            zr(rt, sf),
            zr(rt + 1, sf)
        );
    }
    let suffix = match size {
        0 => "b",
        1 => "h",
        _ => "",
    };
    format!("cas{order}{suffix} {}, {}, {base}", zr(rs, sf), zr(rt, sf))
}

fn select(sf: bool, op: Select, rd: u8, rn: u8, rm: u8, cond: u8) -> String {
    let real = cond < 14;
    match op {
        Select::Csinc if real && rn == 31 && rm == 31 => {
            return format!("cset {}, {}", zr(rd, sf), invert(cond));
        }
        Select::Csinc if real && rn == rm && rn != 31 => {
            return format!("cinc {}, {}, {}", zr(rd, sf), zr(rn, sf), invert(cond));
        }
        Select::Csinv if real && rn == 31 && rm == 31 => {
            return format!("csetm {}, {}", zr(rd, sf), invert(cond));
        }
        Select::Csinv if real && rn == rm && rn != 31 => {
            return format!("cinv {}, {}, {}", zr(rd, sf), zr(rn, sf), invert(cond));
        }
        Select::Csneg if real && rn == rm => {
            return format!("cneg {}, {}, {}", zr(rd, sf), zr(rn, sf), invert(cond));
        }
        _ => {}
    }
    let name = match op {
        Select::Csel => "csel",
        Select::Csinc => "csinc",
        Select::Csinv => "csinv",
        Select::Csneg => "csneg",
    };
    format!(
        "{name} {}, {}, {}, {}",
        zr(rd, sf),
        zr(rn, sf),
        zr(rm, sf),
        CONDITIONS[cond as usize]
    )
}

fn three_source(sf: bool, op: ThreeSource, rd: u8, rn: u8, rm: u8, ra: u8) -> String {
    let long = matches!(
        op,
        ThreeSource::Smaddl | ThreeSource::Smsubl | ThreeSource::Umaddl | ThreeSource::Umsubl
    );
    let source = if long { false } else { sf };
    if matches!(op, ThreeSource::Smulh | ThreeSource::Umulh) {
        let name = if op == ThreeSource::Smulh {
            "smulh"
        } else {
            "umulh"
        };
        return format!("{name} {}, {}, {}", zr(rd, sf), zr(rn, sf), zr(rm, sf));
    }
    if ra == 31 {
        let alias = match op {
            ThreeSource::Madd => "mul",
            ThreeSource::Msub => "mneg",
            ThreeSource::Smaddl => "smull",
            ThreeSource::Smsubl => "smnegl",
            ThreeSource::Umaddl => "umull",
            _ => "umnegl",
        };
        return format!(
            "{alias} {}, {}, {}",
            zr(rd, sf),
            zr(rn, source),
            zr(rm, source)
        );
    }
    let name = match op {
        ThreeSource::Madd => "madd",
        ThreeSource::Msub => "msub",
        ThreeSource::Smaddl => "smaddl",
        ThreeSource::Smsubl => "smsubl",
        ThreeSource::Umaddl => "umaddl",
        ThreeSource::Umsubl => "umsubl",
        ThreeSource::Smulh => "smulh",
        ThreeSource::Umulh => "umulh",
    };
    format!(
        "{name} {}, {}, {}, {}",
        zr(rd, sf),
        zr(rn, source),
        zr(rm, source),
        zr(ra, sf)
    )
}
