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
        ".agents/skills/rh-epic/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/rh-epic/SKILL.md"),
    ),
    (
        ".agents/skills/rh-gh-git/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/rh-gh-git/SKILL.md"),
    ),
    (
        ".agents/skills/rh-gh-git-fleet/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/rh-gh-git-fleet/SKILL.md"),
    ),
    (
        ".agents/skills/rh-gh-git-fleet/bulk-config-patterns.md",
        include_bytes!("../harness-skills/.agents/skills/rh-gh-git-fleet/bulk-config-patterns.md"),
    ),
    (
        ".agents/skills/rh-gh-git-fleet/protection-patterns.md",
        include_bytes!("../harness-skills/.agents/skills/rh-gh-git-fleet/protection-patterns.md"),
    ),
    (
        ".agents/skills/rh-gh-git-fleet/release-patterns.md",
        include_bytes!("../harness-skills/.agents/skills/rh-gh-git-fleet/release-patterns.md"),
    ),
    (
        ".agents/skills/rh-gh-git-fleet/repo-mechanics.md",
        include_bytes!("../harness-skills/.agents/skills/rh-gh-git-fleet/repo-mechanics.md"),
    ),
    (
        ".agents/skills/rh-resolve-conflicts/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/rh-resolve-conflicts/SKILL.md"),
    ),
    (
        ".agents/skills/rh-task/SKILL.md",
        include_bytes!("../harness-skills/.agents/skills/rh-task/SKILL.md"),
    ),
    (
        ".agents/skills/rh-task/e0001-proposals.md",
        include_bytes!("../harness-skills/.agents/skills/rh-task/e0001-proposals.md"),
    ),
    (
        ".agents/skills/rh-task/kanban-stages.md",
        include_bytes!("../harness-skills/.agents/skills/rh-task/kanban-stages.md"),
    ),
    (
        ".agents/skills/rh-task/task-lifecycle.md",
        include_bytes!("../harness-skills/.agents/skills/rh-task/task-lifecycle.md"),
    ),
    (
        ".agents/skills/rh-task/task-state.md",
        include_bytes!("../harness-skills/.agents/skills/rh-task/task-state.md"),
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

const CLI_ORIENTATION: &str = "At the beginning of each new Pivan LLM working session, including guided creation and task execution, run and inspect `pivan-harness --help` once before selecting operational harness commands. Do not repeat this orientation for ordinary turns, task switches or Resume of the same session; compaction alone does not require repetition. Consult `<command> --help` later when syntax or behavior is uncertain. Listing a command does not authorize its execution or replace required guidance reads and independent gates. If help is unavailable or fails, retain the actual error and use existing blocker routing for affected actions; do not claim successful orientation, guess commands, or install/patch the runtime.";

const GUI_CREATION_ROUTING: &str = "GUI task-creation routing: only a dedicated guided Create session, explicitly launched with the standard guided-create contract, performs canonical task formation/publication by default. Channel availability and session-name prefixes do not identify that role. In ALL other GUI sessions (ordinary/epic, task workers, repair/remote CI and wrench), delegate an operator-authorized new-ticket request with `pivan-harness task-create-session --input <JSON-file>` (see --help); do not copy a prompt for manual pasting or directly publish a ticket. Supply existing epicId and rough idea as data; omitted taskType is general, planning/implementation overrides independently use App defaults, autostartImplementation is false even if the manual dialog remembers true. Implementation overrides require explicit autostart true. The creator starts quietly in the background; the caller stays selected. Attend clarification by selecting the creator in Sidebar AI Sessions. Submitted/claimed/unknown is not started or published: retain request/session IDs and reconcile, never blindly retry. Missing capability requires coordinated app/runtime upgrade or manual New AI Session → Create task, not another API. A generic request to create a ticket is NOT a direct-creation override. An explicit operator instruction to create directly in THIS session overrides only this Pivan-authored guidance; record it and follow canonical rh-task formation/verification. No runtime publication/filesystem guard is added; standalone operator CLI and dedicated Create remain unchanged. Preserve existing no-task/read-only outcomes, legitimate existing-task updates, ownership/safety/HITL/Stop/Pause and approval-before-creation boundaries. Wrench selected-entry approval must precede delegation; record-only friction sweeps never become intake. A delegated creator is not an implementation Start, publication or successor consent.";

fn context(root: &Path) -> String {
    format!(
        "Pivan built-in skills are app-owned at {}. Resolve built-in skill names using the advertised native Pi skill locations. Historical .agents/skills/<built-in>/ references mean that advertised built-in directory, NOT a legacy workspace copy. Helpers resolve relative to the loaded SKILL.md. On first use, read rh-task/SKILL.md and its task-state.md helper with the read tool; discovery alone is not a read. Before implementation load clean-code/SKILL.md under the same reuse rule.\n\n{CLI_ORIENTATION}\n\n{GUI_CREATION_ROUTING}\n\nGuidance reuse: a genuine prior read satisfies a skill/helper preread only while its applicable content remains usable and unchanged in current context. Ordinary replies, handoffs, replay and actual Resume are not themselves reread triggers. Compaction/restoration alone proves neither retention nor loss. Read only required missing, truncated, summary-only, changed or freshness-uncertain guidance before the action that needs it. A changed bundled generation or applicable mutable guidance requires renewed reads; do not assume unknown workspace/plugin state is current. No per-turn hash/stat/read preflight or reuse ledger is required. This rule covers guidance, not mutable task truth: refresh applicable checklist/spec/trace, current controls, Stop/Pause, gates and ownership, and execute required sweeps. Preserve first-use and conditional safety prerequisites; never synthesize read events for reuse.\n\nOptional schema-v1 additive plugins remain in the SELECTED WORKSPACE's .agents/skills/plugins.json (not the bundled root). On first loading a built-in, explicitly read that registry if present and read enabled matching plugin SKILL.md files in registry order, resolving paths against the workspace .agents/skills directory. Reuse requires usable unchanged baseline and ordered plugin guidance with known selected-workspace/registry provenance; read changed or uncertain registry/plugin guidance before acting. Bundled baseline wins conflicts unless the operator explicitly invokes the existing override protocol. Optional custom skills retain native Pi discovery and trust semantics.\n\nLegacy workspace built-in copies are preserved byte-for-byte, but native bundled names are authoritative. Never delete or rewrite them automatically or bulk-edit historical task packets. Old installed apps may still require those paths. Retire copies only in an explicitly reviewed reversible workspace PR after compatible runtime proof; preserve modified bytes outside active skill-discovery trees and retain paths needed by running sessions.\n",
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
        assert!(root.join(".agents/skills/rh-task/task-state.md").is_file());
        assert_eq!(
            fs::read(root.join(".agents/skills/rh-task/kanban-stages.md")).unwrap(),
            ASSETS
                .iter()
                .find(|(path, _)| *path == ".agents/skills/rh-task/kanban-stages.md")
                .unwrap()
                .1
        );
        let smoke = root.join(".agents/skills/smoke-testing/SKILL.md");
        assert_eq!(
            preview_path(support.path(), &smoke),
            Some(smoke.canonicalize().unwrap())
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
        assert_eq!(initial.matches(CLI_ORIENTATION).count(), 1);
        assert_eq!(initial.matches(GUI_CREATION_ROUTING).count(), 1);
        // One app-owned rule reaches every GUI startup, not selected prompt copies.
        assert!(GUI_CREATION_ROUTING.contains("task-create-session --input"));
        assert!(GUI_CREATION_ROUTING.contains("explicit operator instruction"));
        assert!(GUI_CREATION_ROUTING.contains("record-only friction sweeps"));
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
        let helper = root.join(".agents/skills/rh-task/task-state.md");
        assert_eq!(
            preview_path(support.path(), &helper),
            Some(helper.canonicalize().unwrap())
        );
        assert!(preview_path(support.path(), &root.join("package.json")).is_none());
        assert!(preview_path(support.path(), &root.join(".agents/skills/rh-task")).is_none());
        assert!(preview_path(
            support.path(),
            &root.join(".agents/skills/rh-task/../rh-task/SKILL.md")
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
        let skill = root.join(".agents/skills/rh-task/SKILL.md");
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
        for name in ["smoke-testing", "pragmatic-engineering"] {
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
        let helper = root.join(".agents/skills/rh-task/task-state.md");
        fs::remove_file(&helper).unwrap();
        std::os::unix::fs::symlink(outside.path(), &helper).unwrap();
        assert!(materialize(support.path()).is_err());
    }
}
