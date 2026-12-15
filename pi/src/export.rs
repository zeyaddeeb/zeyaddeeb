use crate::guest::{self, Guest};
use anyhow::{Context, Result};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;
use zeyaddeeb_wasm::pi::decode::decode;
use zeyaddeeb_wasm::pi::disasm::disassemble;

const FILES: [&str; 9] = [
    "src/boot.s",
    "src/main.rs",
    "src/gpio.rs",
    "src/uart.rs",
    "src/act.rs",
    "src/timer.rs",
    "src/mmio.rs",
    "link.ld",
    "config.txt",
];

#[derive(Serialize)]
struct Code {
    pc: u64,
    word: u32,
    text: String,
    function: u32,
    frames: Vec<[u32; 3]>,
}

#[derive(Serialize)]
struct Source {
    path: String,
    text: String,
}

#[derive(Serialize)]
struct Symbol {
    name: String,
    address: u64,
    size: u64,
}

#[derive(Serialize)]
struct Data {
    target: &'static str,
    base: u64,
    entry: u64,
    image: String,
    code: Vec<Code>,
    functions: Vec<String>,
    symbols: Vec<Symbol>,
    files: Vec<Source>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn word_at(g: &Guest, pc: u64) -> u32 {
    let at = (pc - g.base) as usize;
    u32::from_le_bytes(g.image[at..at + 4].try_into().unwrap_or([0; 4]))
}

pub fn run(out: &Path) -> Result<()> {
    let path = guest::build()?;
    let g = guest::load(&path)?;
    let files: Vec<Source> = FILES
        .iter()
        .map(|f| {
            let text = std::fs::read_to_string(guest::root().join(f))
                .with_context(|| format!("read guest/{f}"))?;
            Ok(Source {
                path: f.to_string(),
                text,
            })
        })
        .collect::<Result<_>>()?;
    let index: BTreeMap<&str, u32> = FILES
        .iter()
        .enumerate()
        .map(|(i, f)| (*f, i as u32))
        .collect();
    let mut functions: Vec<String> = Vec::new();
    let mut function_index = |name: &str| -> u32 {
        if let Some(i) = functions.iter().position(|f| f == name) {
            return i as u32;
        }
        functions.push(name.to_string());
        (functions.len() - 1) as u32
    };
    let mut code = Vec::new();
    for (pc, stack) in &g.frames {
        let word = word_at(&g, *pc);
        let own: Vec<_> = stack
            .iter()
            .filter(|f| index.contains_key(f.file.as_str()))
            .collect();
        let symbol = g
            .symbols
            .iter()
            .rev()
            .find(|s| s.address <= *pc)
            .map(|s| s.name.as_str())
            .unwrap_or("");
        let function = function_index(
            own.first()
                .map(|f| f.function.as_str())
                .filter(|f| !f.is_empty())
                .unwrap_or(symbol),
        );
        let frames = own
            .iter()
            .filter(|f| f.line > 0)
            .map(|f| {
                let name = if f.function.is_empty() {
                    symbol
                } else {
                    f.function.as_str()
                };
                [index[f.file.as_str()], f.line, function_index(name)]
            })
            .collect();
        code.push(Code {
            pc: *pc,
            word,
            text: disassemble(&decode(word), word, *pc),
            function,
            frames,
        });
    }
    let data = Data {
        target: guest::TARGET,
        base: g.base,
        entry: g.entry,
        image: hex(&g.image),
        code,
        functions,
        symbols: g
            .symbols
            .iter()
            .map(|s| Symbol {
                name: s.name.clone(),
                address: s.address,
                size: s.size,
            })
            .collect(),
        files,
    };
    let json = serde_json::to_string_pretty(&data)?;
    std::fs::write(
        out,
        format!(
            "import type {{ Guest }} from \"./guest\";\n\nexport const GUEST: Guest = {json};\n"
        ),
    )?;
    println!(
        "wrote {} ({} bytes of image, {} instructions)",
        out.display(),
        g.image.len(),
        data.code.len()
    );
    Ok(())
}
