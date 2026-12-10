fn main() {
    let dir = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
    println!("cargo:rustc-link-arg=-T{dir}/link.ld");
    println!("cargo:rerun-if-changed=link.ld");
    println!("cargo:rerun-if-changed=src/boot.s");
    for object in cc::Build::new()
        .file("src/boot.s")
        .no_default_flags(true)
        .flag("--target=aarch64-unknown-none")
        .flag("-g")
        .compile_intermediates()
    {
        println!("cargo:rustc-link-arg={}", object.display());
    }
}
