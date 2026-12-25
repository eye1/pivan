use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScaffoldOwnershipManifest {
    schema_version: u64,
    files: Vec<ScaffoldOwnershipRecord>,
}

#[derive(Deserialize)]
struct ScaffoldOwnershipRecord {
    path: String,
    ownership: String,
}

fn git_output(args: &[&str]) -> Option<String> {
    let path = std::env::var_os("PATH")?;
    let executable = if cfg!(windows) { "git.exe" } else { "git" };
    let output = std::env::split_paths(&path)
        .filter_map(|directory| std::path::absolute(directory.join(executable)).ok())
        .filter(|candidate| candidate.is_file())
        .find_map(|git| {
            Command::new(git)
                .env("GIT_OPTIONAL_LOCKS", "0")
                .arg("-C")
                .arg("..")
                .args(args)
                .output()
                .ok()
        })?;
    if !output.status.success() {
        return None;
    }
    let value = String::from_utf8(output.stdout).ok()?.trim().to_string();
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

fn emit_git_build_identity() {
    println!("cargo:rerun-if-env-changed=PIVAN_GIT_SHA");
    for git_path_name in ["HEAD", "index"] {
        if let Some(path) = git_output(&[
            "rev-parse",
            "--path-format=absolute",
            "--git-path",
            git_path_name,
        ]) {
            println!("cargo:rerun-if-changed={path}");
        }
    }

    if let Ok(value) = std::env::var("PIVAN_GIT_SHA") {
        if !value.trim().is_empty() {
            println!("cargo:rustc-env=PIVAN_GIT_SHA={}", value.trim());
            return;
        }
    }

    let Some(sha) = git_output(&["rev-parse", "--verify", "HEAD"]) else {
        return;
    };
    let dirty = git_output(&["status", "--porcelain", "--untracked-files=no"])
        .is_some_and(|status| !status.is_empty());
    let value = if dirty { format!("{sha}-dirty") } else { sha };
    println!("cargo:rustc-env=PIVAN_GIT_SHA={value}");
}

fn package_json_version() -> Option<String> {
    let package_json = std::fs::read_to_string("../package.json").ok()?;
    let (_, after_marker) = package_json.split_once("\"version\"")?;
    let (_, after_colon) = after_marker.split_once(':')?;
    let after_open_quote = after_colon.trim_start().strip_prefix('"')?;
    let (version, _) = after_open_quote.split_once('"')?;
    Some(version.to_string())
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

fn validate_manifest_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.starts_with('/') || path.contains('\\') {
        return Err("must be non-empty, relative, and use / separators".to_string());
    }
    let parsed = Path::new(path);
    for component in parsed.components() {
        match component {
            Component::Normal(_) => {}
            Component::Prefix(_)
            | Component::RootDir
            | Component::CurDir
            | Component::ParentDir => {
                return Err(
                    "must not contain absolute, prefix, current, or parent components".to_string(),
                )
            }
        }
    }
    Ok(())
}

fn load_scaffold_ownership(
    root: &Path,
    embedded_files: &[String],
) -> Result<BTreeMap<String, String>, Box<dyn std::error::Error>> {
    let manifest_path = root.join("scaffold-ownership.json");
    println!("cargo:rerun-if-changed={}", manifest_path.display());
    let manifest_text = std::fs::read_to_string(&manifest_path)?;
    let manifest: ScaffoldOwnershipManifest = serde_json::from_str(&manifest_text)?;
    if manifest.schema_version != 1 {
        return Err(format!(
            "{}: unsupported schemaVersion {}; expected 1",
            manifest_path.display(),
            manifest.schema_version
        )
        .into());
    }

    let embedded_set = embedded_files.iter().cloned().collect::<BTreeSet<_>>();
    let mut ownership = BTreeMap::new();
    for record in manifest.files {
        if let Err(reason) = validate_manifest_path(&record.path) {
            return Err(format!(
                "{}: invalid path {:?}: {reason}",
                manifest_path.display(),
                record.path
            )
            .into());
        }
        if record.path == "scaffold-ownership.json" {
            return Err(format!(
                "{}: manifest must not classify itself",
                manifest_path.display()
            )
            .into());
        }
        match record.ownership.as_str() {
            "scaffold-owned" | "workspace-mutable-seed" => {}
            other => {
                return Err(format!(
                    "{}: {} has invalid ownership {:?}",
                    manifest_path.display(),
                    record.path,
                    other
                )
                .into())
            }
        }
        if ownership
            .insert(record.path.clone(), record.ownership)
            .is_some()
        {
            return Err(format!(
                "{}: duplicate manifest path {}",
                manifest_path.display(),
                record.path
            )
            .into());
        }
    }

    for path in &embedded_set {
        if !ownership.contains_key(path) {
            return Err(format!(
                "{}: embedded scaffold file {} is unclassified",
                manifest_path.display(),
                path
            )
            .into());
        }
    }
    for path in ownership.keys() {
        if !embedded_set.contains(path) {
            return Err(format!(
                "{}: manifest path {} is stale or missing from scaffold",
                manifest_path.display(),
                path
            )
            .into());
        }
    }
    Ok(ownership)
}

fn ownership_variant(value: &str) -> &'static str {
    match value {
        "scaffold-owned" => "WorkspaceScaffoldOwnership::ScaffoldOwned",
        "workspace-mutable-seed" => "WorkspaceScaffoldOwnership::WorkspaceMutableSeed",
        _ => unreachable!("validated ownership value"),
    }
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
    files.retain(|path| path != "scaffold-ownership.json");
    let ownership = load_scaffold_ownership(&root, &files)?;

    let mut generated = String::new();
    generated.push_str("const WORKSPACE_SCAFFOLD_DIRS: &[&str] = &[\n");
    for dir in dirs {
        writeln!(generated, "    {dir:?},")?;
    }
    generated.push_str("];\n\n");
    generated
        .push_str("pub(super) const WORKSPACE_SCAFFOLD_FILES: &[WorkspaceScaffoldFile] = &[\n");
    for file in files {
        let ownership_value = ownership
            .get(&file)
            .ok_or_else(|| format!("validated manifest missing ownership for {file}"))?;
        let variant = ownership_variant(ownership_value.as_str());
        writeln!(
            generated,
            "    WorkspaceScaffoldFile {{ path: {file:?}, ownership: {variant}, bytes: include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/workspace-scaffold/{file}\")) }},"
        )?;
    }
    generated.push_str("];\n");

    let out_dir = std::env::var_os("OUT_DIR")
        .map(PathBuf::from)
        .ok_or("OUT_DIR not set by cargo")?;
    std::fs::write(out_dir.join("workspace_scaffold_manifest.rs"), generated)?;
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    emit_git_build_identity();
    println!("cargo:rerun-if-changed=../package.json");
    if let Some(version) = package_json_version() {
        println!("cargo:rustc-env=PIVAN_APP_VERSION={version}");
    }
    generate_workspace_scaffold_manifest()?;

    println!("cargo:rerun-if-changed=src/dock_icon.m");
    println!("cargo:rerun-if-changed=src/web_inspector.m");
    println!("cargo:rerun-if-changed=src/webkit_snapshot.m");
    println!("cargo:rerun-if-changed=src/lifecycle_observers.m");
    println!("cargo:rerun-if-changed=src/quit_confirmation.m");
    println!("cargo:rerun-if-changed=src/needs_you/notification.m");
    println!("cargo:rerun-if-changed=src/keep_awake/power.c");
    println!("cargo:rerun-if-changed=src/keep_awake/lid.c");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let mut build = cc::Build::new();
        build.file("src/dock_icon.m");
        build.file("src/web_inspector.m");
        build.file("src/webkit_snapshot.m");
        build.file("src/lifecycle_observers.m");
        build.file("src/quit_confirmation.m");
        build.file("src/needs_you/notification.m");
        build.flag("-fobjc-arc");
        build.compile("dock_icon");
        cc::Build::new()
            .file("src/keep_awake/power.c")
            .file("src/keep_awake/lid.c")
            .compile("keep_awake");
        println!("cargo:rustc-link-lib=framework=IOKit");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=ImageIO");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,UserNotifications");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,Network");
    }

    tauri_build::build();
    Ok(())
}
