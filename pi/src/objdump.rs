use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn tool(name: &str) -> Result<PathBuf> {
    let sysroot = Command::new("rustc")
        .args(["--print", "sysroot"])
        .output()?;
    let sysroot = String::from_utf8(sysroot.stdout)?.trim().to_string();
    let host = Command::new("rustc").args(["-vV"]).output()?;
    let host = String::from_utf8(host.stdout)?
        .lines()
        .find_map(|l| l.strip_prefix("host: ").map(str::to_string))
        .context("rustc host triple")?;
    let path = Path::new(&sysroot)
        .join("lib/rustlib")
        .join(host)
        .join("bin")
        .join(name);
    if !path.exists() {
        bail!(
            "{} not found; run `rustup component add llvm-tools`",
            path.display()
        );
    }
    Ok(path)
}

pub fn normalize(text: &str) -> String {
    let text = match text.find(';') {
        Some(at) => &text[..at],
        None => text,
    };
    let text = match text.find(" <") {
        Some(at) if text.ends_with('>') && !text.starts_with('<') => &text[..at],
        _ => text,
    };
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn disassemble(words: &[u32], dir: &Path) -> Result<Vec<String>> {
    std::fs::create_dir_all(dir)?;
    let source = dir.join("words.s");
    let object = dir.join("words.o");
    let mut text = String::from(".text\n");
    for word in words {
        text.push_str(&format!(".inst 0x{word:08x}\n"));
    }
    std::fs::write(&source, text)?;
    let status = Command::new("cc")
        .args(["-c", "-arch", "arm64"])
        .arg(&source)
        .arg("-o")
        .arg(&object)
        .status()?;
    if !status.success() {
        bail!("assembler failed");
    }
    let output = Command::new(tool("llvm-objdump")?)
        .args([
            "-d",
            "--no-show-raw-insn",
            "--no-leading-addr",
            "--mattr=+v8.2a",
        ])
        .arg(&object)
        .output()?;
    let stdout = String::from_utf8(output.stdout)?;
    let mut lines = Vec::with_capacity(words.len());
    let mut started = false;
    for line in stdout.lines() {
        if line.ends_with(">:") {
            started = true;
            continue;
        }
        if !started || line.trim().is_empty() {
            continue;
        }
        lines.push(normalize(line));
    }
    if lines.len() != words.len() {
        bail!(
            "objdump printed {} lines for {} words",
            lines.len(),
            words.len()
        );
    }
    Ok(lines)
}
