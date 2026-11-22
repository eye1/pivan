//! Narrow eligibility for explicit system-app handoff; never grants file reads.
use super::{current_workspace_root, ensure_workspace_or_worktree_preview_path, NativeWorkspace};
use crate::app_paths::{pivan_app_support_dir, pivan_repositories_root, pivan_worktrees_root};
use pivan_application::workspace::files::FileRead;
use std::path::{Component, Path, PathBuf};

/// A fresh selected-root check and classification precede every explicit handoff.
/// A false result preserves the caller's original preview error.
pub(crate) fn open_if_outside(workspace: &str, requested: &str, log: bool) -> Result<bool, String> {
    if log && !is_log_path(requested) {
        return Ok(false);
    }
    let Ok(root) = current_workspace_root() else {
        return Ok(false);
    };
    if root.to_str() != Some(workspace) {
        return Ok(false);
    }
    let Some(repositories) = pivan_repositories_root() else {
        return Ok(false);
    };
    let Some(worktrees) = pivan_worktrees_root() else {
        return Ok(false);
    };
    let Ok(repository_root) = canonical_root_if_present(&repositories) else {
        return Ok(false);
    };
    let Ok(worktree_root) = canonical_root_if_present(&worktrees) else {
        return Ok(false);
    };
    let mut roots = if log {
        // Log admission enumerates concrete checkouts. Refuse if the catalog
        // cannot be inspected rather than treating an unknown root as external.
        if let Some(catalog) = &repository_root {
            if ensure_log_catalog_observable(catalog, worktree_root.as_deref()).is_err() {
                return Ok(false);
            }
        }
        let Ok(roots) = super::log_tail::authorized_roots(&root) else {
            return Ok(false);
        };
        roots
    } else {
        let Ok(canonical_root) = root.canonicalize() else {
            return Ok(false);
        };
        let mut roots = vec![canonical_root];
        roots.extend(repository_root);
        roots.extend(worktree_root);
        // Never turn an escaped bundled-skill path into an external handoff.
        let Some(support) = pivan_app_support_dir() else {
            return Ok(false);
        };
        if is_bundled_skill_request(Path::new(requested), &support) {
            return Ok(false);
        }
        roots
    };
    roots.sort();
    roots.dedup();
    // Includes the separate, narrowly admitted bundled-skill preview roots.
    if !log && ensure_workspace_or_worktree_preview_path(&root, requested).is_ok() {
        return Ok(false);
    }
    handoff(
        requested,
        &roots,
        || Ok(current_workspace_root().is_ok_and(|current| current == root)),
        |path| NativeWorkspace.open_default_app(path),
    )
}

fn is_log_path(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("log"))
}

fn ensure_log_catalog_observable(catalog: &Path, worktrees: Option<&Path>) -> Result<(), String> {
    use std::fs;
    for entry in fs::read_dir(catalog).map_err(|e| e.to_string())?.take(256) {
        let entry = entry.map_err(|e| e.to_string())?;
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_symlink() || !kind.is_dir() {
            continue;
        }
        let git = entry.path().join(".git");
        let metadata = match fs::symlink_metadata(&git) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("Unable to inspect log roots: {error}")),
        };
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            continue;
        }
        let registry = git.join("worktrees");
        match fs::symlink_metadata(&registry) {
            Ok(metadata) if metadata.file_type().is_symlink() => continue,
            Ok(_) => (),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("Unable to inspect log roots: {error}")),
        }
        let Some(allowed) = worktrees else { continue };
        let entries = match fs::read_dir(&registry) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("Unable to inspect log roots: {error}")),
        };
        for entry in entries.take(256) {
            let registration = entry.map_err(|e| e.to_string())?.path();
            if registration.is_symlink() {
                continue;
            }
            let gitdir = super::log_tail::bounded_text(&registration.join("gitdir"))
                .ok_or("Unable to inspect log root registration")?;
            let target = Path::new(gitdir.trim())
                .parent()
                .ok_or("Invalid worktree registration")?;
            if !target.starts_with(allowed) {
                continue;
            }
            let target = target
                .canonicalize()
                .map_err(|e| format!("Unable to inspect log roots: {e}"))?;
            if target.starts_with(allowed) {
                super::log_tail::bounded_text(&target.join(".git"))
                    .ok_or("Unable to inspect log worktree pointer")?;
            }
        }
    }
    Ok(())
}

fn is_bundled_skill_request(path: &Path, support: &Path) -> bool {
    let cache = support.join("harness-skills");
    let canonical_cache = cache.canonicalize().ok();
    path.ancestors().any(|ancestor| {
        let resolved = ancestor.canonicalize().ok();
        let relative = ancestor
            .strip_prefix(&cache)
            .ok()
            .map(Path::to_path_buf)
            .or_else(|| {
                resolved
                    .as_deref()?
                    .strip_prefix(canonical_cache.as_deref()?)
                    .ok()
                    .map(Path::to_path_buf)
            });
        let Some(relative) = relative else {
            return false;
        };
        let mut parts = relative.components();
        let Some(generation) = parts.next().and_then(|part| part.as_os_str().to_str()) else {
            return false;
        };
        generation.len() == 64
            && generation.bytes().all(|byte| byte.is_ascii_hexdigit())
            && parts
                .next()
                .is_some_and(|part| part.as_os_str() == ".agents")
            && parts
                .next()
                .is_some_and(|part| part.as_os_str() == "skills")
    })
}

fn canonical_root_if_present(path: &Path) -> Result<Option<PathBuf>, String> {
    match path.canonicalize() {
        Ok(root) => Ok(Some(root)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            for ancestor in path.ancestors() {
                match std::fs::symlink_metadata(ancestor) {
                    Ok(metadata) if metadata.file_type().is_symlink() => {
                        return Err("Unable to classify dangling preview root".into())
                    }
                    Ok(_) => return Ok(None),
                    Err(missing) if missing.kind() == std::io::ErrorKind::NotFound => (),
                    Err(other) => return Err(format!("Unable to classify preview root: {other}")),
                }
            }
            Err("Unable to classify preview root".into())
        }
        Err(error) => Err(format!("Unable to classify preview root: {error}")),
    }
}

fn handoff(
    requested: &str,
    roots: &[PathBuf],
    current: impl FnOnce() -> Result<bool, String>,
    open: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<bool, String> {
    let Some(path) = outside_regular_file(requested, roots) else {
        return Ok(false);
    };
    if !current()? {
        return Ok(false);
    }
    open(&path)?;
    Ok(true)
}

fn outside_regular_file(requested: &str, roots: &[PathBuf]) -> Option<PathBuf> {
    let path = Path::new(requested);
    if requested.len() > 8192
        || !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir))
    {
        return None;
    }
    let canonical = path.canonicalize().ok()?;
    if !canonical.metadata().ok()?.is_file() {
        return None;
    }
    if roots.iter().any(|root| {
        path.starts_with(root)
            || canonical.starts_with(root)
            || path.ancestors().any(|ancestor| {
                ancestor
                    .canonicalize()
                    .ok()
                    .is_some_and(|resolved| resolved.starts_with(root))
            })
    }) {
        return None;
    }
    Some(canonical)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn log_route_rejects_non_log_paths() {
        assert!(is_log_path("/outside/BUILD.LOG"));
        assert!(!is_log_path("/outside/file.md"));
        assert!(!is_log_path("/outside/file.log.txt"));
    }

    #[cfg(unix)]
    #[test]
    fn missing_root_is_distinct_from_a_dangling_root() {
        let temp = tempfile::tempdir().unwrap();
        let missing = temp.path().join("missing");
        assert_eq!(canonical_root_if_present(&missing), Ok(None));
        let dangling = temp.path().join("dangling");
        std::os::unix::fs::symlink(&missing, &dangling).unwrap();
        assert!(canonical_root_if_present(&dangling).is_err());
        assert!(canonical_root_if_present(&dangling.join("nested")).is_err());
    }

    #[test]
    fn bundled_skill_subtree_is_protected_without_excluding_other_assets() {
        let temp = tempfile::tempdir().unwrap();
        let support = temp.path().canonicalize().unwrap();
        let generation = "a".repeat(64);
        let skills = support
            .join("harness-skills")
            .join(&generation)
            .join(".agents/skills");
        fs::create_dir_all(&skills).unwrap();
        let candidate = skills.join("escaped.md");
        assert!(is_bundled_skill_request(&candidate, &support));
        assert!(!is_bundled_skill_request(
            &support
                .join("harness-skills")
                .join(generation)
                .join("package.json"),
            &support
        ));
    }

    #[test]
    fn handoff_checks_current_owner_and_propagates_launch_errors() {
        use std::cell::Cell;
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("file with spaces.md");
        fs::write(&file, "fixture").unwrap();
        let calls = Cell::new(0);
        let path = file.to_str().unwrap();
        assert_eq!(
            handoff(
                path,
                &[],
                || Ok(false),
                |_| {
                    calls.set(calls.get() + 1);
                    Ok(())
                }
            ),
            Ok(false)
        );
        assert_eq!(calls.get(), 0);
        assert_eq!(
            handoff(
                path,
                &[],
                || Ok(true),
                |p| {
                    calls.set(calls.get() + 1);
                    assert_eq!(p, file.canonicalize().unwrap());
                    Err("launch failed".into())
                }
            ),
            Err("launch failed".into())
        );
        assert_eq!(calls.get(), 1);
        assert_eq!(
            handoff(
                path,
                &[temp.path().canonicalize().unwrap()],
                || Ok(true),
                |_| {
                    calls.set(calls.get() + 1);
                    Ok(())
                }
            ),
            Ok(false)
        );
        assert_eq!(calls.get(), 1);
    }

    #[test]
    fn outside_regular_files_only_and_no_rooted_symlink_escape() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let root = base.join("workspace");
        fs::create_dir(&root).unwrap();
        let inside = root.join("inside.md");
        let outside = base.join("outside with spaces.md");
        fs::write(&inside, "inside").unwrap();
        fs::write(&outside, "outside").unwrap();
        let roots = vec![root.clone()];
        assert_eq!(
            outside_regular_file(outside.to_str().unwrap(), &roots),
            Some(outside.clone())
        );
        assert_eq!(outside_regular_file(inside.to_str().unwrap(), &roots), None);
        assert_eq!(outside_regular_file(base.to_str().unwrap(), &roots), None);
        assert_eq!(
            outside_regular_file(base.join("missing.md").to_str().unwrap(), &roots),
            None
        );
        assert_eq!(
            outside_regular_file("https://example.test/a.md", &roots),
            None
        );
        assert_eq!(
            outside_regular_file(
                root.join("../outside with spaces.md").to_str().unwrap(),
                &roots
            ),
            None
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("escape.md")).unwrap();
            assert_eq!(
                outside_regular_file(root.join("escape.md").to_str().unwrap(), &roots),
                None
            );
            std::os::unix::fs::symlink(&inside, base.join("alias.md")).unwrap();
            assert_eq!(
                outside_regular_file(base.join("alias.md").to_str().unwrap(), &roots),
                None
            );
            std::os::unix::fs::symlink(base.join("missing"), base.join("dangling.md")).unwrap();
            assert_eq!(
                outside_regular_file(base.join("dangling.md").to_str().unwrap(), &roots),
                None
            );
            use std::os::unix::ffi::OsStrExt;
            let fifo = base.join("pipe.log");
            let fifo_name = std::ffi::CString::new(fifo.as_os_str().as_bytes()).unwrap();
            assert_eq!(unsafe { libc::mkfifo(fifo_name.as_ptr(), 0o600) }, 0);
            assert_eq!(outside_regular_file(fifo.to_str().unwrap(), &roots), None);
        }
    }
}
