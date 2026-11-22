//! Readable, immutable native Pi resource packages. Never edits workspace copies.
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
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
        ".agents/skills/pragmatic-engineering/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/pragmatic-engineering/SKILL.md"),
    ),
    (
        ".agents/skills/epic/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/epic/SKILL.md"),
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
];

/// Current compiled Markdown corpus only; no materialization or filesystem access.
pub(crate) fn browser_assets() -> impl Iterator<Item = (&'static str, &'static [u8])> {
    ASSETS
        .iter()
        .copied()
        .filter(|(path, _)| path.starts_with(".agents/skills/") && path.ends_with(".md"))
}

fn generation() -> String {
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    // Context changes must not invalidate an existing generation used by sessions.
    digest.update(context(Path::new("<generation-root>")).as_bytes());
    for (path, bytes) in ASSETS {
        digest.update(path.as_bytes());
        digest.update([0]);
        digest.update((bytes.len() as u64).to_be_bytes());
        digest.update(bytes);
    }
    format!("{:x}", digest.finalize())[..12].to_string()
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

const GUI_CREATION_ROUTING: &str = "GUI task creation: only a dedicated guided Create session (launched with the standard guided-create contract) creates and publishes tickets by default. In every other GUI session (ordinary, epic, task worker, repair, cockpit wrench), delegate an operator-requested new ticket with `pivan-harness task-create-session --input <JSON-file>` (see its --help): pass the existing epicId and the rough idea as data; autostartImplementation defaults to false. The creator starts in the background and the operator answers its questions by selecting it in Sidebar AI Sessions. A submitted, claimed or unknown request is not a published ticket: keep the request and session IDs and reconcile, never blindly retry. If the capability is missing, the app and runtime need a coordinated upgrade, or the operator uses New AI Session -> Create task. A generic request to create a ticket is not permission to create it directly here; only an explicit operator instruction to create in THIS session is, and then follow task task creation. Record-only friction sweeps never become intake, and a delegated creator grants no Start, publication or successor consent.";

fn context(root: &Path) -> String {
    format!(
        "Pivan built-in skills are app-owned at {}. Built-in skill names, and older .agents/skills/<built-in>/ references, mean this directory, not legacy workspace copies (which stay byte-for-byte untouched). Helpers resolve relative to the loaded SKILL.md. Historical built-in names rh-epic, rh-gh-git, rh-resolve-conflicts and rh-task route respectively to epic, gh-git, resolve-conflicts and task here, including old helper references; retained generations keep their original bytes. Workspace AGENTS.md owns the reading, plugin and CLI-orientation rules.\n\n{GUI_CREATION_ROUTING}\n",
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

/// Immutable generations use strict oldest-first retention, including on reuse.
/// Eviction deliberately does not pin paths referenced by older sessions.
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
                // A short-name collision must preserve the existing bytes.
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
        // Cooperating writers hold the same cache-directory lock through publication.
        // Never overwrite a target introduced by an unmodified older writer.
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

/// Finite read-only editor grant for historical/current materialized Markdown.
/// Never grants package/context files, directory reads, mutations or symlinks.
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
        || !(ASSETS.iter().any(|(p, _)| *p == asset) || retention::historical_preview_asset(asset))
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
mod tests {
    use super::*;

    #[test]
    fn complete_baseline_is_readable_repeatable_and_content_preserving() {
        let support = tempfile::tempdir().unwrap();
        let root = materialize(support.path()).unwrap();
        assert_eq!(root, materialize(support.path()).unwrap());
        assert_eq!(
            ASSETS
                .iter()
                .filter(|(p, _)| p.ends_with("SKILL.md"))
                .count(),
            10
        );
        assert!(root.join(".agents/skills/task/task-state.md").is_file());
        let schema = root.join(".agents/skills/epic/repo-catalog-schema.md");
        assert_eq!(
            preview_path(support.path(), &schema),
            Some(schema.canonicalize().unwrap())
        );
        assert_eq!(
            fs::read(root.join(".agents/skills/task/kanban-stages.md")).unwrap(),
            ASSETS
                .iter()
                .find(|(path, _)| *path == ".agents/skills/task/kanban-stages.md")
                .unwrap()
                .1
        );
        let smoke = root.join(".agents/skills/smoke-testing/SKILL.md");
        assert_eq!(
            preview_path(support.path(), &smoke),
            Some(smoke.canonicalize().unwrap())
        );
        let ci = root.join(".agents/skills/ci-design/SKILL.md");
        assert_eq!(
            preview_path(support.path(), &ci),
            Some(ci.canonicalize().unwrap())
        );
        let judgment = root.join(".agents/skills/pragmatic-engineering/SKILL.md");
        assert_eq!(
            preview_path(support.path(), &judgment),
            Some(judgment.canonicalize().unwrap())
        );
        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(root.join("package.json")).unwrap()).unwrap();
        assert_eq!(manifest["pi"]["extensions"], serde_json::json!([]));
        assert_eq!(manifest["pi"]["themes"], serde_json::json!([]));
        assert_eq!(manifest["pi"]["prompts"], serde_json::json!([]));
        assert!(!root.join("prompts").exists());
        assert_eq!(
            manifest["pi"]["skills"],
            serde_json::json!(["./.agents/skills"])
        );
    }

    #[test]
    fn materialized_context_carries_orientation_once_on_creation_and_reuse() {
        let support = tempfile::tempdir().unwrap();
        let root = materialize(support.path()).unwrap();
        let prompt = root.join("pivan-skill-context.txt");
        let initial = fs::read_to_string(&prompt).unwrap();
        // Test the materialization boundary, not an editorial prose snapshot.
        assert_eq!(initial.matches(GUI_CREATION_ROUTING).count(), 1);
        assert!(initial.contains(&root.join(".agents/skills").display().to_string()));
        // One app-owned rule reaches every GUI startup, not selected prompt copies.
        assert!(GUI_CREATION_ROUTING.contains("task-create-session --input"));
        assert!(GUI_CREATION_ROUTING.contains("explicit operator instruction"));
        assert!(GUI_CREATION_ROUTING.contains("friction sweeps"));
        assert!(GUI_CREATION_ROUTING.contains("dedicated guided Create session"));
        assert_eq!(initial, context(&root));
        assert_eq!(materialize(support.path()).unwrap(), root);
        assert_eq!(fs::read_to_string(prompt).unwrap(), initial);
    }

    #[test]
    fn compiled_inventory_covers_every_source_asset() {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("harness-skills");
        let mut actual = BTreeSet::new();
        asset_paths(&source, &source, &mut actual).unwrap();
        let expected = ASSETS.iter().map(|(path, _)| path.to_string()).collect();
        assert_eq!(actual, expected);
        for (path, bytes) in ASSETS {
            assert_eq!(fs::read(source.join(path)).unwrap(), *bytes);
        }
    }

    #[test]
    fn editor_preview_is_finite_regular_markdown_only() {
        let support = tempfile::tempdir().unwrap();
        let root = materialize(support.path()).unwrap();
        let helper = root.join(".agents/skills/task/task-state.md");
        assert_eq!(
            preview_path(support.path(), &helper),
            Some(helper.canonicalize().unwrap())
        );
        assert!(preview_path(support.path(), &root.join("package.json")).is_none());
        assert!(preview_path(support.path(), &root.join(".agents/skills/task")).is_none());
        assert!(preview_path(
            support.path(),
            &root.join(".agents/skills/task/../task/SKILL.md")
        )
        .is_none());
        let outside = tempfile::NamedTempFile::new().unwrap();
        assert!(preview_path(support.path(), outside.path()).is_none());
        #[cfg(unix)]
        {
            fs::remove_file(&helper).unwrap();
            std::os::unix::fs::symlink(outside.path(), &helper).unwrap();
            assert!(preview_path(support.path(), &helper).is_none());
        }
    }

    #[test]
    fn missing_or_changed_generation_fails_without_overwrite() {
        let support = tempfile::tempdir().unwrap();
        let root = materialize(support.path()).unwrap();
        let skill = root.join(".agents/skills/task/SKILL.md");
        fs::write(&skill, "custom bytes").unwrap();
        assert!(materialize(support.path())
            .unwrap_err()
            .contains("changed bundled asset"));
        assert_eq!(fs::read_to_string(&skill).unwrap(), "custom bytes");
        fs::remove_file(&skill).unwrap();
        assert!(materialize(support.path()).is_err());
    }

    #[test]
    fn additive_skill_damage_is_rejected_without_repairing_bytes() {
        for name in ["smoke-testing", "pragmatic-engineering", "ci-design"] {
            for damage in ["changed", "missing", "symlink"] {
                let support = tempfile::tempdir().unwrap();
                let root = materialize(support.path()).unwrap();
                let skill = root.join(format!(".agents/skills/{name}/SKILL.md"));
                if damage == "changed" {
                    fs::write(&skill, "retained damaged bytes").unwrap();
                } else {
                    fs::remove_file(&skill).unwrap();
                    #[cfg(unix)]
                    if damage == "symlink" {
                        std::os::unix::fs::symlink(root.join("package.json"), &skill).unwrap();
                    }
                }
                assert!(materialize(support.path()).is_err());
                if damage == "changed" {
                    assert_eq!(
                        fs::read_to_string(&skill).unwrap(),
                        "retained damaged bytes"
                    );
                }
            }
        }
    }

    #[test]
    fn prompt_inventory_rejects_damage_without_mutating_retained_generations() {
        for relative in ["prompts/rh-hygiene.md", "prompts/unexpected.md"] {
            let support = tempfile::tempdir().unwrap();
            let retained = support
                .path()
                .join("harness-skills/retained-generation/prompts");
            fs::create_dir_all(&retained).unwrap();
            fs::write(retained.join("rh-hygiene.md"), "retained session bytes").unwrap();
            let root = materialize(support.path()).unwrap();
            let prompt = root.join(relative);
            fs::create_dir_all(prompt.parent().unwrap()).unwrap();
            fs::write(&prompt, "custom bytes").unwrap();
            assert!(materialize(support.path()).is_err());
            assert_eq!(fs::read_to_string(&prompt).unwrap(), "custom bytes");
            assert_eq!(
                fs::read_to_string(retained.join("rh-hygiene.md")).unwrap(),
                "retained session bytes"
            );
            fs::remove_file(&prompt).unwrap();
            if relative == "prompts/rh-hygiene.md" {
                // Even an empty unexpected prompt directory is not active inventory.
                assert!(materialize(support.path()).is_err());
                #[cfg(unix)]
                {
                    std::os::unix::fs::symlink(retained.join("rh-hygiene.md"), &prompt).unwrap();
                    assert!(materialize(support.path()).is_err());
                }
            }
        }
    }

    #[test]
    fn concurrent_sessions_share_one_complete_generation() {
        let support = tempfile::tempdir().unwrap();
        let threads: Vec<_> = (0..4)
            .map(|_| {
                let path = support.path().to_path_buf();
                std::thread::spawn(move || materialize(&path).unwrap())
            })
            .collect();
        let roots: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
        assert!(roots.iter().all(|root| root == &roots[0]));
        validate(&roots[0]).unwrap();
    }

    #[test]
    fn unexpected_skill_cannot_enter_authoritative_discovery() {
        let support = tempfile::tempdir().unwrap();
        let root = materialize(support.path()).unwrap();
        let unexpected = root.join(".agents/skills/unexpected.md");
        fs::write(
            &unexpected,
            "---\nname: unexpected\ndescription: Must not load\n---\n",
        )
        .unwrap();
        assert!(materialize(support.path())
            .unwrap_err()
            .contains("unexpected bundled asset inventory"));
        assert!(unexpected.exists());
    }

    #[test]
    fn interrupted_staging_is_not_selected() {
        let support = tempfile::tempdir().unwrap();
        fs::create_dir_all(support.path().join("harness-skills/.preparing-interrupted")).unwrap();
        let root = materialize(support.path()).unwrap();
        assert!(root.join("package.json").is_file());
        assert!(!root.ends_with(".preparing-interrupted"));
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_cache_or_helpers_are_rejected() {
        let support = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), support.path().join("harness-skills")).unwrap();
        assert!(materialize(support.path())
            .unwrap_err()
            .contains("not a symlink"));
        fs::remove_file(support.path().join("harness-skills")).unwrap();
        let root = materialize(support.path()).unwrap();
        let helper = root.join(".agents/skills/task/task-state.md");
        fs::remove_file(&helper).unwrap();
        std::os::unix::fs::symlink(outside.path(), &helper).unwrap();
        assert!(materialize(support.path()).is_err());
    }
}
