use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fmt::Write;
use std::fs;
use std::path::{Component, Path, PathBuf};

const ASSETS: &[(&str, &[u8])] = &[
    (
        "package.json",
        include_bytes!("../harness-skills/package.json"),
    ),
    (
        ".agents/skills/bash-cli/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/bash-cli/SKILL.md"),
    ),
    (
        ".agents/skills/ci-design/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/ci-design/SKILL.md"),
    ),
    (
        ".agents/skills/clean-code/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/clean-code/SKILL.md"),
    ),
    (
        ".agents/skills/delivery-engineering/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/delivery-engineering/SKILL.md"),
    ),
    (
        ".agents/skills/documentation/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/documentation/SKILL.md"),
    ),
    (
        ".agents/skills/pragmatic-engineering/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/pragmatic-engineering/SKILL.md"),
    ),
    (
        ".agents/skills/epic/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/epic/SKILL.md"),
    ),
    (
        ".agents/skills/epic/assistant.md",
        include_bytes!("../harness-skills/.agents/skills/epic/assistant.md"),
    ),
    (
        ".agents/skills/epic/repo-catalog-schema.md",
        include_bytes!("../harness-skills/.agents/skills/epic/repo-catalog-schema.md"),
    ),
    (
        ".agents/skills/gh-git/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/gh-git/SKILL.md"),
    ),
    (
        ".agents/skills/resolve-conflicts/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/resolve-conflicts/SKILL.md"),
    ),
    (
        ".agents/skills/task/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/task/SKILL.md"),
    ),
    (
        ".agents/skills/task/checklist-schema.md",
        include_bytes!("../harness-skills/.agents/skills/task/checklist-schema.md"),
    ),
    (
        ".agents/skills/task/kanban-json-schema.md",
        include_bytes!("../harness-skills/.agents/skills/task/kanban-json-schema.md"),
    ),
    (
        ".agents/skills/task/kanban.schema.json",
        include_bytes!("../harness-skills/.agents/skills/task/kanban.schema.json"),
    ),
    (
        ".agents/skills/task/kanban-stages.md",
        include_bytes!("../harness-skills/.agents/skills/task/kanban-stages.md"),
    ),
    (
        ".agents/skills/task/task-create.md",
        include_bytes!("../harness-skills/.agents/skills/task/task-create.md"),
    ),
    (
        ".agents/skills/task/coordinator.md",
        include_bytes!("../harness-skills/.agents/skills/task/coordinator.md"),
    ),
    (
        ".agents/skills/task/review.md",
        include_bytes!("../harness-skills/.agents/skills/task/review.md"),
    ),
    (
        ".agents/skills/task/task-execution.md",
        include_bytes!("../harness-skills/.agents/skills/task/task-execution.md"),
    ),
    (
        ".agents/skills/task/task-lifecycle.md",
        include_bytes!("../harness-skills/.agents/skills/task/task-lifecycle.md"),
    ),
    (
        ".agents/skills/task/task-state.md",
        include_bytes!("../harness-skills/.agents/skills/task/task-state.md"),
    ),
    (
        ".agents/skills/smoke-testing/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/smoke-testing/SKILL.md"),
    ),
    (
        ".agents/skills/ui-design/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/ui-design/SKILL.md"),
    ),
];

pub(crate) fn browser_assets() -> impl Iterator<Item = (&'static str, &'static [u8])> {
    ASSETS
        .iter()
        .copied()
        .filter(|(path, _)| path.starts_with(".agents/skills/") && path.ends_with(".md"))
}

pub(crate) fn startup_task_guidance(validated_root: &Path) -> Option<String> {
    let mut section = String::from("## Pivan shared task guidance\n\nFull app-supplied guides from the advertised built-in generation. Follow the workspace read and plugin rules.\n");
    for relative in [
        ".agents/skills/task/SKILL.md",
        ".agents/skills/task/task-state.md",
        ".agents/skills/task/kanban-stages.md",
    ] {
        let (_, bytes) = ASSETS.iter().find(|(path, _)| *path == relative)?;
        let text = std::str::from_utf8(bytes)
            .ok()
            .filter(|s| !s.contains('\0'))?;
        write!(
            section,
            "\n### Bundled file: {}\n\n{text}\n",
            validated_root.join(relative).display()
        )
        .ok()?;
    }
    Some(section)
}

fn generation() -> String {
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(context(Path::new("<generation-root>")).as_bytes());
    for (path, bytes) in ASSETS {
        digest.update(path.as_bytes());
        digest.update([0]);
        digest.update((bytes.len() as u64).to_be_bytes());
        digest.update(bytes);
    }
    format!("{:x}", digest.finalize())
        .chars()
        .take(12)
        .collect()
}

fn real_directory(path: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(format!(
            "{} must be a real directory, not a symlink",
            path.display()
        ));
    }
    Ok(())
}

const GUI_CREATION_ROUTING: &str = "GUI task creation: only a dedicated guided Create session (launched with the standard guided-create contract) creates and publishes tickets by default. In every other GUI session (ordinary, epic, task worker, repair, cockpit wrench), delegate an operator-requested new ticket with `pivan-harness task-create-session --input <JSON-file>` (see its --help): pass the existing epicId and the detailed request in `idea` as data. Include a short, outcome-focused sentence in `brief` for the Cockpit, and include a proposed slug when possible so the tab is recognizable from launch; autostartImplementation defaults to false. Before delegating, run `pivan-harness task-create-session --questionnaire` with `--omit` for each already stated launch choice, send any resulting block as fenced JSON and wait for answers, then pass the latest choices as `--help` describes. The creator starts in the background and the operator answers its questions by selecting it in Sidebar AI Sessions. A submitted, claimed or unknown request is not a published ticket: keep the request and session IDs and reconcile, never blindly retry. If the capability is missing, the app and runtime need a coordinated upgrade, or the operator uses New AI Session -> Create task. A generic request to create a ticket is not permission to create it directly here; only an explicit operator instruction to create in THIS session is, and then follow task task creation. Record-only friction sweeps never become intake, and a delegated creator grants no Start, publication or successor consent.";

fn context(root: &Path) -> String {
    format!(
        "Pivan built-in skills are app-owned at {}. Built-in skill names, and older .agents/skills/<built-in>/ references, mean this directory, not legacy workspace copies (which stay byte-for-byte untouched). Helpers resolve relative to the loaded SKILL.md. Workspace AGENTS.md owns the reading and plugin rules.\n\n{GUI_CREATION_ROUTING}\n",
        root.join(".agents/skills").display()
    )
}

fn asset_paths(root: &Path, current: &Path, files: &mut BTreeSet<String>) -> Result<(), String> {
    let allowed: Vec<_> = ASSETS.iter().map(|(path, _)| *path).collect();
    asset_paths_for(root, current, files, &allowed)
}

fn asset_paths_for(
    root: &Path,
    current: &Path,
    files: &mut BTreeSet<String>,
    allowed: &[&str],
) -> Result<(), String> {
    real_directory(current)?;
    for entry in fs::read_dir(current).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        let relative = path
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        let known = if metadata.is_dir() {
            allowed
                .iter()
                .any(|asset| asset.starts_with(&format!("{relative}/")))
        } else {
            relative == "pivan-skill-context.txt" || allowed.contains(&relative.as_str())
        };
        if !known {
            return Err(format!(
                "unexpected bundled asset inventory {}",
                path.display()
            ));
        }
        if metadata.file_type().is_symlink() {
            return Err(format!(
                "unsafe symlink in bundled assets {}",
                path.display()
            ));
        }
        if metadata.is_dir() {
            asset_paths_for(root, &path, files, allowed)?;
        } else if metadata.is_file() {
            files.insert(
                path.strip_prefix(root)
                    .map_err(|e| e.to_string())?
                    .to_string_lossy()
                    .replace('\\', "/"),
            );
        } else {
            return Err(format!("not a regular bundled asset {}", path.display()));
        }
    }
    Ok(())
}

fn validate(root: &Path) -> Result<(), String> {
    real_directory(root)?;
    let mut actual = BTreeSet::new();
    asset_paths(root, root, &mut actual)?;
    let expected: BTreeSet<_> = ASSETS
        .iter()
        .map(|(path, _)| path.to_string())
        .chain(std::iter::once("pivan-skill-context.txt".to_string()))
        .collect();
    if actual != expected {
        return Err(format!(
            "incomplete or unexpected bundled asset inventory {}",
            root.display()
        ));
    }
    for (relative, expected) in ASSETS {
        let path = Path::new(relative);
        if path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
        {
            return Err(format!("unsafe bundled skill path: {relative}"));
        }
        let mut parent = root.to_path_buf();
        for part in path.parent().into_iter().flat_map(|p| p.components()) {
            parent.push(part.as_os_str());
            real_directory(&parent)?;
        }
        let full = root.join(path);
        let metadata =
            fs::symlink_metadata(&full).map_err(|e| format!("{}: {e}", full.display()))?;
        if !metadata.is_file()
            || metadata.file_type().is_symlink()
            || metadata.len() != expected.len() as u64
            || fs::read(&full).map_err(|e| e.to_string())? != *expected
        {
            return Err(format!(
                "missing, unsafe or changed bundled asset {}",
                full.display()
            ));
        }
    }
    let prompt = root.join("pivan-skill-context.txt");
    let metadata = fs::symlink_metadata(&prompt).map_err(|e| e.to_string())?;
    if !metadata.is_file()
        || metadata.file_type().is_symlink()
        || metadata.len() != context(root).len() as u64
        || fs::read_to_string(&prompt).map_err(|e| e.to_string())? != context(root)
    {
        return Err(format!(
            "invalid bundled skill context {}",
            prompt.display()
        ));
    }
    Ok(())
}

mod retention;

pub(crate) fn materialize(app_support: &Path) -> Result<PathBuf, String> {
    let result = (|| {
        real_directory(app_support)?;
        let cache = app_support.join("harness-skills");
        fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        real_directory(&cache)?;
        let coordination = retention::lock(&cache)?;
        let root = cache.join(generation());
        match fs::symlink_metadata(&root) {
            Ok(_) => {
                validate(&root)?;
                retention::prune(&cache, &coordination, &root, false)?;
                return Ok(root);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("cannot inspect {}: {e}", root.display())),
        }
        let staging = tempfile::Builder::new()
            .prefix(".preparing-")
            .tempdir_in(&cache)
            .map_err(|e| e.to_string())?;
        for (relative, bytes) in ASSETS {
            let full = staging.path().join(relative);
            fs::create_dir_all(full.parent().ok_or("invalid asset parent")?)
                .map_err(|e| e.to_string())?;
            fs::write(&full, bytes).map_err(|e| e.to_string())?;
        }
        fs::write(
            staging.path().join("pivan-skill-context.txt"),
            context(&root),
        )
        .map_err(|e| e.to_string())?;
        retention::prune(&cache, &coordination, &root, true)?;
        if fs::symlink_metadata(&root).is_ok() {
            return Err(format!(
                "skill generation appeared during publication: {}",
                root.display()
            ));
        }
        retention::publish(&coordination, staging.path(), &root)?;
        validate(&root)?;
        Ok(root)
    })();
    result.map_err(|e: String| format!("Pivan bundled skills unavailable: {e}. Preserve damaged or ambiguous entries for reviewed repair; earlier pruning may already have removed old generations and cannot be rolled back automatically. See bundled-harness-skills migration guidance; do not fall back to legacy workspace skills."))
}

pub(crate) fn preview_path(app_support: &Path, requested: &Path) -> Option<PathBuf> {
    let cache = app_support.join("harness-skills");
    let relative = requested.strip_prefix(&cache).ok()?;
    if relative
        .components()
        .any(|c| !matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let mut parts = relative.components();
    let generation = parts.next()?.as_os_str().to_str()?;
    if !retention::generation_name(generation) {
        return None;
    }
    let asset = parts.as_path().to_str()?;
    if !asset.starts_with(".agents/skills/")
        || !asset.ends_with(".md")
        || !ASSETS.iter().any(|(p, _)| *p == asset)
    {
        return None;
    }
    real_directory(app_support).ok()?;
    let mut parent = cache;
    real_directory(&parent).ok()?;
    for part in relative.parent()?.components() {
        parent.push(part.as_os_str());
        real_directory(&parent).ok()?;
    }
    let metadata = fs::symlink_metadata(requested).ok()?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return None;
    }
    requested.canonicalize().ok()
}

#[cfg(test)]
mod tests;
