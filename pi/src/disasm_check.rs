use crate::classes::words;
use crate::objdump::{disassemble, normalize};
use crate::rng::Rng;
use anyhow::Result;
use std::collections::BTreeMap;
use std::path::Path;
use zeyaddeeb_wasm::pi::decode::{decode, Op};
use zeyaddeeb_wasm::pi::disasm;

pub struct Report {
    pub checked: usize,
    pub matched: usize,
    pub later: BTreeMap<String, usize>,
    pub float: usize,
    pub mismatched: BTreeMap<String, Vec<(u32, String, String)>>,
    pub missing: BTreeMap<String, Vec<u32>>,
}

fn mnemonic(text: &str) -> String {
    text.split_whitespace().next().unwrap_or("").to_string()
}

fn unknown(text: &str) -> bool {
    text == "<unknown>" || text.starts_with("udf ")
}

fn generic(text: &str) -> bool {
    text.split([' ', ',']).any(|part| {
        let mut pieces = part.split('_');
        matches!(pieces.next(), Some(p) if p.len() == 2 && p.starts_with('S') && p[1..].chars().all(|c| c.is_ascii_digit()))
            && pieces.count() == 4
    })
}

fn later_architecture(ours: &str, theirs: &str, op: &Op) -> bool {
    let name = mnemonic(theirs);
    if matches!(
        name.as_str(),
        "dcps1" | "dcps2" | "dcps3" | "mrrs" | "msrr" | "smstart" | "smstop"
    ) {
        return true;
    }
    if (name == "mrs" || name == "msr") && generic(ours) {
        return true;
    }
    *op == Op::Undefined && (name == "msr" || name == "mrs") && generic(theirs)
}

fn floating(word: u32) -> bool {
    let top = (word >> 25) & 0xf;
    let load_store = top & 0b0101 == 0b0100;
    (load_store && word >> 26 & 1 == 1) || top & 0b0111 == 0b0111
}

pub fn check(seed: u64, per_class: usize, random: usize, dir: &Path) -> Result<Report> {
    let mut rng = Rng::new(seed);
    let cases = words(&mut rng, per_class, random);
    let raw: Vec<u32> = cases.iter().map(|(_, w)| *w).collect();
    let reference = disassemble(&raw, dir)?;
    let mut report = Report {
        checked: 0,
        matched: 0,
        mismatched: BTreeMap::new(),
        missing: BTreeMap::new(),
        later: BTreeMap::new(),
        float: 0,
    };
    for (index, ((class, word), theirs)) in cases.iter().zip(reference).enumerate() {
        let pc = index as u64 * 4;
        let op = decode(*word);
        let ours = normalize(&disasm::disassemble(&op, *word, pc));
        report.checked += 1;
        if ours == theirs {
            report.matched += 1;
            continue;
        }
        if op == Op::Undefined && unknown(&ours) && unknown(&theirs) {
            report.matched += 1;
            continue;
        }
        if op == Op::Undefined && floating(*word) {
            report.float += 1;
            continue;
        }
        if later_architecture(&ours, &theirs, &op) {
            *report.later.entry(mnemonic(&theirs)).or_default() += 1;
            continue;
        }
        if op == Op::Undefined {
            report
                .missing
                .entry(mnemonic(&theirs))
                .or_default()
                .push(*word);
            continue;
        }
        report
            .mismatched
            .entry(format!("{class}: {}", mnemonic(&theirs)))
            .or_default()
            .push((*word, ours, theirs));
    }
    Ok(report)
}
