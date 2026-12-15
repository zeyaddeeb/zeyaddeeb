use anyhow::{bail, Context, Result};
use pi::{disasm_check, export, fuzz, guest};
use std::path::PathBuf;
use zeyaddeeb_wasm::pi::clock;
use zeyaddeeb_wasm::pi::decode::decode;
use zeyaddeeb_wasm::pi::disasm::disassemble;
use zeyaddeeb_wasm::pi::machine::Machine;
use zeyaddeeb_wasm::pi::trace::{FRAME_STRIDE, PIN_STRIDE};

struct Args {
    command: String,
    seed: u64,
    count: usize,
    show: usize,
    millis: u64,
}

fn args() -> Result<Args> {
    let mut it = std::env::args().skip(1);
    let command = it
        .next()
        .context("usage: pi <disasm> [--seed N] [--count N]")?;
    let mut out = Args {
        command,
        seed: 1,
        count: 2000,
        show: 3,
        millis: 1200,
    };
    while let Some(a) = it.next() {
        match a.as_str() {
            "--seed" => out.seed = it.next().context("--seed N")?.parse()?,
            "--count" => out.count = it.next().context("--count N")?.parse()?,
            "--show" => out.show = it.next().context("--show N")?.parse()?,
            "--millis" => out.millis = it.next().context("--millis N")?.parse()?,
            other => bail!("unknown argument {other}"),
        }
    }
    Ok(out)
}

fn scratch() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/referee")
}

fn disasm(a: &Args) -> Result<()> {
    let report = disasm_check::check(a.seed, a.count, a.count, &scratch())?;
    for (key, cases) in &report.mismatched {
        println!("MISMATCH {key} ({})", cases.len());
        for (word, ours, theirs) in cases.iter().take(a.show) {
            println!("  {word:08x}  ours: {ours}\n            llvm: {theirs}");
        }
    }
    let mut missing: Vec<_> = report.missing.iter().collect();
    missing.sort_by_key(|(_, words)| std::cmp::Reverse(words.len()));
    for (name, words) in missing {
        println!(
            "not decoded: {name} ({}) e.g. {:08x}",
            words.len(),
            words[0]
        );
    }
    for (name, count) in &report.later {
        println!("later architecture or debug state, named only by LLVM: {name} ({count})");
    }
    let bad: usize = report.mismatched.values().map(Vec::len).sum();
    let missing: usize = report.missing.values().map(Vec::len).sum();
    let later: usize = report.later.values().sum();
    println!(
        "checked {} words: {} match LLVM, {} disagree, {} missing, {} FP/SIMD (outside the softfloat model), {} later-architecture names",
        report.checked, report.matched, bad, missing, report.float, later
    );
    Ok(())
}

fn fuzz_native(a: &Args) -> Result<()> {
    let report = fuzz::run(a.seed, a.count)?;
    for (case, text, native, ours) in report.disagreements.iter().take(a.show * 10) {
        println!("DISAGREE {:08x} {text}", case.word);
        if native.fault != ours.fault {
            println!("  fault: native {} emulator {}", native.fault, ours.fault);
            continue;
        }
        for i in 0..31 {
            if native.x[i] != ours.x[i] && i != 18 {
                println!(
                    "  x{i}: before {:016x} native {:016x} emulator {:016x}",
                    case.x[i], native.x[i], ours.x[i]
                );
            }
        }
        if native.nzcv != ours.nzcv {
            println!(
                "  nzcv: before {:x} native {:x} emulator {:x}",
                case.nzcv >> 28,
                native.nzcv >> 28,
                ours.nzcv >> 28
            );
        }
        if native.memory != ours.memory {
            println!("  memory differs");
        }
    }
    println!(
        "{} cases on this Mac's own ARM core: {} agree ({} fault on both), {} disagree, {} distinct mnemonics",
        report.cases,
        report.agree,
        report.both_fault,
        report.disagreements.len(),
        report.by_mnemonic.len()
    );
    Ok(())
}

fn listing(g: &guest::Guest) {
    for (pc, stack) in &g.frames {
        let at = (pc - g.base) as usize;
        let word = u32::from_le_bytes(g.image[at..at + 4].try_into().unwrap());
        let text = disassemble(&decode(word), word, *pc);
        let place = stack
            .iter()
            .map(|f| format!("{}:{} {}", f.file, f.line, f.function))
            .collect::<Vec<_>>()
            .join(" < ");
        println!("{pc:8x} {word:08x} {text:32} {place}");
    }
}

fn run_guest(a: &Args) -> Result<()> {
    let path = guest::build()?;
    let g = guest::load(&path)?;
    if a.show > 3 {
        listing(&g);
    }
    println!(
        "guest {} bytes at {:#x}, entry {:#x}, {} symbols, {} text words",
        g.image.len(),
        g.base,
        g.entry,
        g.symbols.len(),
        g.frames.len()
    );
    let mut machine = Machine::new(&g.image);
    let until = clock::nanos(a.millis * 1_000_000);
    let started = std::time::Instant::now();
    let done = machine.run(until, u64::MAX);
    let wall = started.elapsed();
    let trace = &machine.board.trace;
    let micros = |t: f64| t / clock::TICKS_PER_SECOND as f64 * 1e6;
    for p in trace.pins.chunks(PIN_STRIDE) {
        println!("pin {:3} -> {} at {:.3} us", p[1], p[2], micros(p[0]));
    }
    let mut text = String::new();
    let mut first = None;
    for f in trace.frames.chunks(FRAME_STRIDE) {
        first.get_or_insert(f[0]);
        text.push(f[3] as u8 as char);
    }
    if let Some(t) = first {
        println!("first uart frame at {:.3} us", micros(t));
    }
    println!("uart text {:?}", text);
    println!(
        "finished {done}, {} instructions retired, {} bus records, simulated {} ms in {:.3} s wall",
        machine.retired,
        trace.bus.len() / zeyaddeeb_wasm::pi::trace::BUS_STRIDE,
        a.millis,
        wall.as_secs_f64()
    );
    Ok(())
}

fn main() -> Result<()> {
    let a = args()?;
    match a.command.as_str() {
        "disasm" => disasm(&a),
        "fuzz" => fuzz_native(&a),
        "fuzz-worker" => fuzz::worker(),
        "run" => run_guest(&a),
        "export" => export::run(
            &PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../www/apps/www/features/pi/guest-data.ts"),
        ),
        other => bail!("unknown command {other}"),
    }
}
