use addr2line::Loader;
use anyhow::{bail, Context, Result};
use object::{Object, ObjectSection, ObjectSegment, ObjectSymbol, SymbolKind};
use std::path::{Path, PathBuf};
use std::process::Command;

pub const TARGET: &str = "aarch64-unknown-none-softfloat";

pub struct Frame {
    pub function: String,
    pub file: String,
    pub line: u32,
}

pub struct Symbol {
    pub name: String,
    pub address: u64,
    pub size: u64,
}

pub struct Guest {
    pub base: u64,
    pub entry: u64,
    pub image: Vec<u8>,
    pub text: (u64, u64),
    pub symbols: Vec<Symbol>,
    pub frames: Vec<(u64, Vec<Frame>)>,
}

pub fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("guest")
}

pub fn build() -> Result<PathBuf> {
    let status = Command::new("cargo")
        .args(["build", "--release"])
        .current_dir(root())
        .status()
        .context("cargo build for the guest")?;
    if !status.success() {
        bail!("guest build failed");
    }
    Ok(root().join(format!("target/{TARGET}/release/blink")))
}

fn relative(file: &str) -> String {
    let root = root();
    let root = root.to_string_lossy();
    file.strip_prefix(&*root)
        .map(|f| f.trim_start_matches('/').to_string())
        .unwrap_or_else(|| file.to_string())
}

pub fn load(path: &Path) -> Result<Guest> {
    let data = std::fs::read(path).with_context(|| format!("read {}", path.display()))?;
    let file = object::File::parse(&*data)?;
    let mut segments = Vec::new();
    for segment in file.segments() {
        let bytes = segment.data()?;
        if !bytes.is_empty() {
            segments.push((segment.address(), bytes));
        }
    }
    let base = segments
        .iter()
        .map(|s| s.0)
        .min()
        .context("no loadable segment")?;
    let end = segments
        .iter()
        .map(|(a, d)| a + d.len() as u64)
        .max()
        .unwrap_or(base);
    let mut image = vec![0u8; (end - base) as usize];
    for (address, bytes) in segments {
        let at = (address - base) as usize;
        image[at..at + bytes.len()].copy_from_slice(bytes);
    }
    let text = file.section_by_name(".text").context("no .text")?;
    let text = (text.address(), text.address() + text.size());
    let mut symbols: Vec<Symbol> = file
        .symbols()
        .filter(|s| {
            matches!(
                s.kind(),
                SymbolKind::Text | SymbolKind::Label | SymbolKind::Unknown
            )
        })
        .filter(|s| s.address() >= text.0 && s.address() < text.1)
        .filter_map(|s| {
            let name = s.name().ok()?;
            if name.is_empty() || name.starts_with('$') {
                return None;
            }
            Some(Symbol {
                name: addr2line::demangle_auto(name.into(), None).into_owned(),
                address: s.address(),
                size: s.size(),
            })
        })
        .collect();
    symbols.sort_by_key(|s| s.address);
    let loader = Loader::new(path).map_err(|e| anyhow::anyhow!("{e}"))?;
    let mut frames = Vec::new();
    for pc in (text.0..text.1).step_by(4) {
        let mut stack = Vec::new();
        let mut iter = loader.find_frames(pc).map_err(|e| anyhow::anyhow!("{e}"))?;
        while let Some(frame) = iter.next()? {
            let function = frame
                .function
                .as_ref()
                .and_then(|f| f.demangle().ok().map(|n| n.into_owned()))
                .unwrap_or_default();
            let (file, line) = frame
                .location
                .as_ref()
                .map(|l| {
                    (
                        l.file.map(relative).unwrap_or_default(),
                        l.line.unwrap_or(0),
                    )
                })
                .unwrap_or_default();
            stack.push(Frame {
                function,
                file,
                line,
            });
        }
        frames.push((pc, stack));
    }
    Ok(Guest {
        base,
        entry: file.entry(),
        image,
        text,
        symbols,
        frames,
    })
}
