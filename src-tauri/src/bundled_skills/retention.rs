//! Strict retention for this resource package only. No session leases or generic cache service.
use super::{asset_paths_for, real_directory, ASSETS};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

const LIMIT: usize = 10;
const RETIRED_PROMPT: &str = "prompts/rh-hygiene.md";
// Retired from the bundle after 0.4.0; every earlier generation contains all of them,
// in this order, directly after rh-gh-git/SKILL.md.
const RETIRED_SKILL_ANCHOR: &str = ".agents/skills/rh-gh-git/SKILL.md";
// Retired legacy Proposed helper (after 0.4.0). Optional in history: generations
// that predate it lack it; when present it sits directly after rh-task/SKILL.md.
const RETIRED_HELPER_ANCHOR: &str = ".agents/skills/rh-task/SKILL.md";
const RETIRED_HELPER: &str = ".agents/skills/rh-task/e0001-proposals.md";
// Bundled after the rename to canonical names: canonical generations published
// before it lack it, and stay recognized through their original digest.
const LATER_CANONICAL_SKILL: &str = ".agents/skills/documentation/SKILL.md";
// The execution helper followed the documentation skill. Recognize both earlier
// complete inventories without rewriting their bytes or relaxing current validation.
const LATER_CANONICAL_HELPER: &str = ".agents/skills/task/task-execution.md";
const RETIRED_SKILL_ASSETS: [&str; 5] = [
    ".agents/skills/rh-gh-git-fleet/SKILL.md",
    ".agents/skills/rh-gh-git-fleet/bulk-config-patterns.md",
    ".agents/skills/rh-gh-git-fleet/protection-patterns.md",
    ".agents/skills/rh-gh-git-fleet/release-patterns.md",
    ".agents/skills/rh-gh-git-fleet/repo-mechanics.md",
];

// Original digest order: manifest, retired prompt (if present), then skills/helpers
// with the retired skill in its original position. Recognition only: retired bytes
// are never embedded or materialized.
fn historical_paths() -> Vec<&'static str> {
    vec![
        "package.json",
        RETIRED_PROMPT,
        ".agents/skills/bash-cli/SKILL.md",
        ".agents/skills/ci-design/SKILL.md",
        ".agents/skills/clean-code/SKILL.md",
        ".agents/skills/delivery-engineering/SKILL.md",
        ".agents/skills/pragmatic-engineering/SKILL.md",
        ".agents/skills/rh-epic/SKILL.md",
        ".agents/skills/rh-epic/repo-catalog-schema.md",
        RETIRED_SKILL_ANCHOR,
        RETIRED_SKILL_ASSETS[0],
        RETIRED_SKILL_ASSETS[1],
        RETIRED_SKILL_ASSETS[2],
        RETIRED_SKILL_ASSETS[3],
        RETIRED_SKILL_ASSETS[4],
        ".agents/skills/rh-resolve-conflicts/SKILL.md",
        RETIRED_HELPER_ANCHOR,
        RETIRED_HELPER,
        ".agents/skills/rh-task/checklist-schema.md",
        ".agents/skills/rh-task/kanban-json-schema.md",
        ".agents/skills/rh-task/kanban.schema.json",
        ".agents/skills/rh-task/kanban-stages.md",
        ".agents/skills/rh-task/task-lifecycle.md",
        ".agents/skills/rh-task/task-state.md",
        ".agents/skills/smoke-testing/SKILL.md",
    ]
}

fn allowed_paths() -> Vec<&'static str> {
    historical_paths()
        .into_iter()
        .chain(ASSETS.iter().map(|(p, _)| *p))
        .collect()
}

/// Preview only helpers that existed in the pre-rename current inventory.
/// Retired fleet/Proposed helpers remain excluded as before the rename.
pub(super) fn historical_preview_asset(asset: &str) -> bool {
    historical_paths().contains(&asset)
        && asset != RETIRED_HELPER
        && !RETIRED_SKILL_ASSETS.contains(&asset)
}

pub(super) fn generation_name(name: &str) -> bool {
    matches!(name.len(), 12 | 64)
        && name
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[cfg(unix)]
pub(super) fn lock(cache: &Path) -> Result<File, String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::OpenOptionsExt;
    let directory = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(cache)
        .map_err(|e| format!("cannot open skill cache {}: {e}", cache.display()))?;
    let started = std::time::Instant::now();
    loop {
        // A directory inode is the coordination object: no replaceable lock file.
        if unsafe { libc::flock(directory.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            same_entry(cache, &directory.metadata().map_err(|e| e.to_string())?)?;
            return Ok(directory);
        }
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::WouldBlock
            || started.elapsed() >= std::time::Duration::from_secs(5)
        {
            return Err(format!("cannot coordinate skill cache {}: {error}; retry session preparation after the other writer finishes", cache.display()));
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

#[cfg(not(unix))]
pub(super) fn lock(cache: &Path) -> Result<File, String> {
    Err(format!(
        "skill cache coordination is unsupported on this platform: {}",
        cache.display()
    ))
}

struct Generation {
    path: PathBuf,
    published: SystemTime,
    tree: Tree,
}

struct Tree {
    metadata: fs::Metadata,
    children: Vec<(std::ffi::OsString, Tree)>,
}

fn snapshot(path: &Path) -> Result<Tree, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if metadata.file_type().is_symlink() || !(metadata.is_dir() || metadata.is_file()) {
        return Err(format!("unsafe skill cache entry {}", path.display()));
    }
    let mut children = Vec::new();
    if metadata.is_dir() {
        for entry in fs::read_dir(path).map_err(|e| format!("{}: {e}", path.display()))? {
            let entry = entry.map_err(|e| e.to_string())?;
            children.push((entry.file_name(), snapshot(&entry.path())?));
        }
        children.sort_by(|a, b| a.0.cmp(&b.0));
    }
    Ok(Tree { metadata, children })
}

// Legacy proof uses the original digest recipe over retained bytes, not today's
// compiled bytes. Unknown inventories/formats fail closed for reviewed recovery.
fn owned(path: &Path, name: &str) -> Result<(), String> {
    let mut inventory = BTreeSet::new();
    let allowed = allowed_paths();
    asset_paths_for(path, path, &mut inventory, &allowed)?;
    // Renamed inventories are complete current packages, never old/new mixtures.
    // Retained bytes/context may differ, but their original digest must still match.
    let canonical = inventory.contains(".agents/skills/task/SKILL.md");
    let paths = if canonical {
        if inventory.contains(LATER_CANONICAL_HELPER) && !inventory.contains(LATER_CANONICAL_SKILL)
        {
            return Err("unknown additive canonical helper inventory".into());
        }
        let expected: BTreeSet<_> = ASSETS
            .iter()
            .map(|(p, _)| p.to_string())
            .filter(|p| p != LATER_CANONICAL_SKILL || inventory.contains(LATER_CANONICAL_SKILL))
            .filter(|p| p != LATER_CANONICAL_HELPER || inventory.contains(LATER_CANONICAL_HELPER))
            .chain(std::iter::once("pivan-skill-context.txt".to_string()))
            .collect();
        if inventory != expected {
            return Err("incomplete or mixed canonical skill inventory".into());
        }
        for (relative, _) in ASSETS
            .iter()
            .filter(|(p, _)| p.ends_with("/SKILL.md") && inventory.contains(*p))
        {
            let name = Path::new(relative)
                .parent()
                .and_then(Path::file_name)
                .and_then(|p| p.to_str())
                .ok_or("invalid canonical skill path")?;
            let text = fs::read_to_string(path.join(relative)).map_err(|e| e.to_string())?;
            let mut lines = text.lines();
            if lines.next() != Some("---")
                || !lines
                    .take_while(|line| *line != "---")
                    .any(|line| line == format!("name: {name}"))
            {
                return Err("canonical skill identity does not match its path".into());
            }
        }
        ASSETS.iter().map(|(p, _)| *p).collect()
    } else {
        historical_paths()
    };
    if inventory
        .iter()
        .any(|p| p != "pivan-skill-context.txt" && !paths.contains(&p.as_str()))
    {
        return Err("mixed old and canonical skill inventory".into());
    }
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(path.join("package.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    if manifest["name"] != "pivan-harness-skills"
        || manifest["private"] != true
        || manifest["pi"]["skills"] != serde_json::json!(["./.agents/skills"])
        || manifest["pi"]["extensions"] != serde_json::json!([])
        || manifest["pi"]["themes"] != serde_json::json!([])
        || !paths
            .iter()
            // Historical inventories predate these additions (including retired fleet).
            // Current-generation completeness remains enforced by validate().
            .filter(|p| {
                p.ends_with("SKILL.md")
                    && !matches!(
                        **p,
                        ".agents/skills/smoke-testing/SKILL.md"
                            | ".agents/skills/pragmatic-engineering/SKILL.md"
                            | ".agents/skills/ci-design/SKILL.md"
                            | LATER_CANONICAL_SKILL
                    )
                    && !RETIRED_SKILL_ASSETS.contains(p)
            })
            .all(|p| inventory.contains(*p))
    {
        return Err("missing native resource-package ownership evidence".into());
    }
    if (inventory.contains(".agents/skills/pragmatic-engineering/SKILL.md")
        && !inventory.contains(".agents/skills/smoke-testing/SKILL.md"))
        || (inventory.contains(".agents/skills/ci-design/SKILL.md")
            && !inventory.contains(".agents/skills/pragmatic-engineering/SKILL.md"))
    {
        return Err("unknown additive skill inventory".into());
    }
    let retired = RETIRED_SKILL_ASSETS
        .iter()
        .filter(|p| inventory.contains(**p))
        .count();
    if retired != 0 && retired != RETIRED_SKILL_ASSETS.len() {
        return Err("partial retired skill inventory".into());
    }
    let prompts = &manifest["pi"]["prompts"];
    let has_prompt = inventory.contains(RETIRED_PROMPT);
    if (has_prompt && *prompts != serde_json::json!(["./prompts/rh-hygiene.md"]))
        || (!has_prompt
            && !(manifest["pi"].get("prompts").is_none() || *prompts == serde_json::json!([])))
    {
        return Err("retained prompt manifest does not match known inventory".into());
    }
    let context =
        fs::read_to_string(path.join("pivan-skill-context.txt")).map_err(|e| e.to_string())?;
    let skills = path.join(".agents/skills").display().to_string();
    if !context.contains(&skills) {
        return Err("retained context does not identify this package path".into());
    }
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(
        context
            .replace(&skills, "<generation-root>/.agents/skills")
            .as_bytes(),
    );
    for relative in paths {
        if inventory.contains(relative) {
            let bytes = fs::read(path.join(relative)).map_err(|e| e.to_string())?;
            digest.update(relative.as_bytes());
            digest.update([0]);
            digest.update((bytes.len() as u64).to_be_bytes());
            digest.update(bytes);
        }
    }
    let digest = format!("{:x}", digest.finalize());
    if !digest.starts_with(name) {
        return Err("retained bytes do not match the generation digest".into());
    }
    Ok(())
}

fn inventory(cache: &Path) -> Result<Vec<Generation>, String> {
    real_directory(cache)?;
    let mut generations = Vec::new();
    let mut preserved = 0;
    for entry in
        fs::read_dir(cache).map_err(|e| format!("cannot enumerate {}: {e}", cache.display()))?
    {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !generation_name(&name) {
            preserved += 1;
            continue;
        }
        let path = entry.path();
        // Bound traversal to known resource paths before capturing identities.
        asset_paths_for(&path, &path, &mut BTreeSet::new(), &allowed_paths())?;
        let tree = snapshot(&path)?;
        owned(&path, &name)
            .map_err(|e| format!("preserved ambiguous generation {}: {e}", path.display()))?;
        let published = tree
            .metadata
            .created()
            .or_else(|_| tree.metadata.modified())
            .map_err(|e| format!("cannot determine publication age {}: {e}", path.display()))?;
        generations.push(Generation {
            path,
            published,
            tree,
        });
    }
    if preserved > 0 {
        eprintln!("Pivan skill cache {}: preserved {preserved} non-generation entries (including private staging); excluded from retention count", cache.display());
    }
    sort(&mut generations);
    Ok(generations)
}

fn sort(generations: &mut [Generation]) {
    generations.sort_by(|a, b| {
        a.published
            .cmp(&b.published)
            .then_with(|| a.path.cmp(&b.path))
    });
}

pub(super) fn prune(
    cache: &Path,
    directory: &File,
    selected: &Path,
    publishing: bool,
) -> Result<(), String> {
    #[cfg(unix)]
    same_entry(cache, &directory.metadata().map_err(|e| e.to_string())?)?;
    prune_with(cache, selected, publishing, |path, tree| {
        remove(directory, path, tree)
    })
}

fn prune_with(
    cache: &Path,
    selected: &Path,
    publishing: bool,
    mut remove: impl FnMut(&Path, &Tree) -> Result<(), String>,
) -> Result<(), String> {
    let generations = inventory(cache)?;
    let capacity = LIMIT - usize::from(publishing);
    let needed = generations.len().saturating_sub(capacity);
    let mut removed = 0;
    for generation in generations
        .iter()
        .filter(|g| g.path != selected)
        .take(needed)
    {
        if let Err(error) = remove(&generation.path, &generation.tree) {
            return Err(format!("skill cache prune stopped at {} after {removed} complete removals; partial target removal is possible: {error}", generation.path.display()));
        }
        removed += 1;
    }
    if removed != needed {
        return Err(format!(
            "cannot reserve skill cache capacity in {}",
            cache.display()
        ));
    }
    Ok(())
}

#[cfg(unix)]
fn same_metadata(actual: &fs::Metadata, expected: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    actual.dev() == expected.dev()
        && actual.ino() == expected.ino()
        && actual.file_type() == expected.file_type()
        && (actual.is_dir()
            || (actual.len() == expected.len()
                && actual.mtime() == expected.mtime()
                && actual.mtime_nsec() == expected.mtime_nsec()))
}

#[cfg(unix)]
fn same_entry(path: &Path, expected: &fs::Metadata) -> Result<(), String> {
    let actual = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !same_metadata(&actual, expected) {
        return Err(format!(
            "skill cache target replaced or changed: {}",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(unix)]
fn remove(directory: &File, path: &Path, tree: &Tree) -> Result<(), String> {
    // The locked cache inode anchors deletion, even if its path is replaced.
    remove_at(
        directory,
        path.file_name().ok_or("missing generation name")?,
        tree,
    )
}

#[cfg(unix)]
fn remove_at(parent: &File, name: &std::ffi::OsStr, tree: &Tree) -> Result<(), String> {
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(name.as_bytes()).map_err(|e| e.to_string())?;
    let flags = libc::O_RDONLY
        | libc::O_NOFOLLOW
        | libc::O_CLOEXEC
        | libc::O_NONBLOCK
        | if tree.metadata.is_dir() {
            libc::O_DIRECTORY
        } else {
            0
        };
    let open = || -> Result<File, String> {
        let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let file = unsafe { File::from_raw_fd(fd) };
        if !same_metadata(&file.metadata().map_err(|e| e.to_string())?, &tree.metadata) {
            return Err("skill cache target replaced or changed; preserved replacement".into());
        }
        Ok(file)
    };
    let target = open()?;
    for (child, subtree) in &tree.children {
        remove_at(&target, child, subtree)?;
    }
    // Revalidate the direct name after child operations; unexpected added entries
    // make rmdir fail instead of being swept. Cooperating writers hold the lock.
    let _revalidated = open()?;
    let result = unsafe {
        libc::unlinkat(
            parent.as_raw_fd(),
            name.as_ptr(),
            if tree.metadata.is_dir() {
                libc::AT_REMOVEDIR
            } else {
                0
            },
        )
    };
    if result != 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

#[cfg(not(unix))]
fn remove(_directory: &File, _path: &Path, _tree: &Tree) -> Result<(), String> {
    Err("safe skill cache pruning is unsupported on this platform".into())
}

#[cfg(unix)]
pub(super) fn publish(directory: &File, staging: &Path, root: &Path) -> Result<(), String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::ffi::OsStrExt;
    same_entry(
        root.parent().ok_or("missing cache parent")?,
        &directory.metadata().map_err(|e| e.to_string())?,
    )?;
    let source = std::ffi::CString::new(
        staging
            .file_name()
            .ok_or("missing staging name")?
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;
    let target = std::ffi::CString::new(
        root.file_name()
            .ok_or("missing generation name")?
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    let result = unsafe {
        libc::renameatx_np(
            directory.as_raw_fd(),
            source.as_ptr(),
            directory.as_raw_fd(),
            target.as_ptr(),
            libc::RENAME_EXCL,
        )
    };
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::renameat2(
            directory.as_raw_fd(),
            source.as_ptr(),
            directory.as_raw_fd(),
            target.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    let result = -1;
    if result != 0 {
        return Err(format!(
            "cannot publish skill generation {} without replacing existing bytes: {}",
            root.display(),
            std::io::Error::last_os_error()
        ));
    }
    Ok(())
}

#[cfg(not(unix))]
pub(super) fn publish(_directory: &File, _staging: &Path, _root: &Path) -> Result<(), String> {
    Err("atomic no-replace skill publication is unsupported on this platform".into())
}

#[cfg(test)]
mod tests;
