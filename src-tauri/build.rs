use std::fmt::Write as _;
use std::path::{Path, PathBuf};

fn package_json_version() -> Option<String> {
    let package_json = std::fs::read_to_string("../package.json").ok()?;
    let marker = "\"version\"";
    let marker_index = package_json.find(marker)?;
    let after_marker = &package_json[marker_index + marker.len()..];
    let colon_index = after_marker.find(':')?;
    let after_colon = after_marker[colon_index + 1..].trim_start();
    let after_open_quote = after_colon.strip_prefix('"')?;
    let end_quote = after_open_quote.find('"')?;
    Some(after_open_quote[..end_quote].to_string())
}

fn collect_scaffold_paths(
    root: &Path,
    current: &Path,
    dirs: &mut Vec<String>,
    files: &mut Vec<String>,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut entries = std::fs::read_dir(current)?.collect::<Result<Vec<_>, _>>()?;
    entries.sort_by_key(|entry| entry.path());

    for entry in entries {
        let path = entry.path();
        let relative = path
            .strip_prefix(root)?
            .to_string_lossy()
            .replace('\\', "/");
        if path.is_dir() {
            dirs.push(relative);
            collect_scaffold_paths(root, &path, dirs, files)?;
        } else if path.is_file() {
            files.push(relative);
        }
    }
    Ok(())
}

fn generate_workspace_scaffold_manifest() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from("workspace-scaffold");
    println!("cargo:rerun-if-changed={}", root.display());
    if !root.exists() {
        return Ok(());
    }

    let mut dirs = Vec::new();
    let mut files = Vec::new();
    collect_scaffold_paths(&root, &root, &mut dirs, &mut files)?;

    let mut generated = String::new();
    generated.push_str("const WORKSPACE_SCAFFOLD_DIRS: &[&str] = &[\n");
    for dir in dirs {
        let _ = writeln!(generated, "    {dir:?},");
    }
    generated.push_str("];\n\n");
    generated.push_str("const WORKSPACE_SCAFFOLD_FILES: &[(&str, &[u8])] = &[\n");
    for file in files {
        let _ = writeln!(
            generated,
            "    ({file:?}, include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/workspace-scaffold/{file}\"))),"
        );
    }
    generated.push_str("];\n");

    let out_dir = std::env::var_os("OUT_DIR")
        .map(PathBuf::from)
        .ok_or("OUT_DIR not set by cargo")?;
    std::fs::write(out_dir.join("workspace_scaffold_manifest.rs"), generated)?;
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed=../package.json");
    if let Some(version) = package_json_version() {
        println!("cargo:rustc-env=PIVAN_APP_VERSION={version}");
    }
    generate_workspace_scaffold_manifest()?;

    println!("cargo:rerun-if-changed=src/dock_icon.m");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        // Compile the ObjC helper for dock icons only on macOS. Linux CI still
        // builds the Rust crate, but its C compiler cannot accept ObjC ARC flags.
        let mut build = cc::Build::new();
        build.file("src/dock_icon.m");
        build.flag("-fobjc-arc");
        build.compile("dock_icon");
    }

    tauri_build::build();
    Ok(())
}
