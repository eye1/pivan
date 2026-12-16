use super::{
    git, output_bounded, text, ComparisonContent, ComparisonEntry, GitComparison, NativeDiff,
};
use crate::git_image::{validate_image, MAX_BYTES};
use pivan_application::git_inspection::GitPaths;
use pivan_domain::git_inspection::{fallback, GitImagePreview};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use std::{
    fs::OpenOptions,
    io::Read,
    path::{Component, Path, PathBuf},
};

pub(super) fn supported_path(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|extension| {
            ["png", "jpg", "jpeg", "gif", "webp", "bmp"]
                .contains(&extension.to_ascii_lowercase().as_str())
        })
}

pub(super) fn relative(
    reader: &NativeDiff<'_>,
    root: &Path,
    requested: &str,
) -> Result<PathBuf, String> {
    let path = Path::new(requested);
    if path.as_os_str().is_empty()
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("Invalid repo-relative comparison path".into());
    }
    let parent = reader.admit(
        &root
            .join(path.parent().unwrap_or(Path::new("")))
            .to_string_lossy(),
    )?;
    if !parent.starts_with(root) {
        return Err("Comparison path escapes checkout".into());
    }
    Ok(parent.join(path.file_name().ok_or("Missing image filename")?))
}

fn working(file: &Path) -> GitImagePreview {
    let read = || -> Result<Vec<u8>, GitImagePreview> {
        let metadata = std::fs::symlink_metadata(file).map_err(|error| {
            fallback(
                if error.kind() == std::io::ErrorKind::NotFound {
                    "missing"
                } else {
                    "unreadable"
                },
                "Cannot read working-tree image.",
            )
        })?;
        if !metadata.is_file() {
            return Err(fallback(
                "unreadable",
                "Image source is not a regular file.",
            ));
        }
        if metadata.len() > MAX_BYTES {
            return Err(fallback(
                "too-large",
                "Image exceeds the 8 MiB preview limit.",
            ));
        }
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        let file = options
            .open(file)
            .inspect_err(|e| {
                eprintln!(
                    "[git comparison] open image: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| fallback("unreadable", "Cannot open working-tree image."))?;
        if !file.metadata().is_ok_and(|m| m.is_file()) {
            return Err(fallback(
                "unreadable",
                "Image source is not a regular file.",
            ));
        }
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .inspect_err(|e| {
                eprintln!(
                    "[git comparison] read image: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| fallback("unreadable", "Cannot read working-tree image."))?;
        Ok(bytes)
    };
    match read() {
        Ok(bytes) => validate_image(&bytes, "working-tree"),
        Err(preview) => preview,
    }
}

fn blob(root: &Path, revision: &str, path: &str, source: &'static str) -> GitImagePreview {
    let read = || -> Result<Vec<u8>, GitImagePreview> {
        let spec = format!("{revision}:{path}");
        let mode = if revision.is_empty() {
            git(
                root,
                &[
                    "--literal-pathspecs",
                    "ls-files",
                    "--stage",
                    "-z",
                    "--",
                    path,
                ],
            )
        } else {
            git(
                root,
                &["--literal-pathspecs", "ls-tree", "-z", revision, "--", path],
            )
        }
        .inspect_err(|e| {
            eprintln!(
                "[git comparison] inspect blob: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| fallback("unreadable", "Cannot inspect image blob."))?;
        if mode.is_empty() {
            return Err(fallback(
                "missing",
                "Image is missing from this comparison side.",
            ));
        }
        if !mode.starts_with(b"100644 ") && !mode.starts_with(b"100755 ") {
            return Err(fallback(
                "unreadable",
                "Image source is not a regular file.",
            ));
        }
        let oid = text(root, &["rev-parse", "--verify", &spec])
            .map_err(|_e| fallback("missing", "Image is missing from this comparison side."))?;
        let size = text(root, &["cat-file", "-s", &oid])
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .ok_or_else(|| fallback("unreadable", "Cannot determine image blob size."))?;
        if size > MAX_BYTES {
            return Err(fallback(
                "too-large",
                "Image exceeds the 8 MiB preview limit.",
            ));
        }
        output_bounded(
            crate::managed_git_tools::command("git")
                .arg("-C")
                .arg(root)
                .args(["cat-file", "blob", &oid]),
            usize::try_from(MAX_BYTES).unwrap_or(usize::MAX),
        )
        .map_err(|_e| fallback("unreadable", "Cannot read image blob."))
    };
    match read() {
        Ok(bytes) => validate_image(&bytes, source),
        Err(preview) => preview,
    }
}

pub(super) fn content(
    root: &Path,
    file: &Path,
    comparison: &GitComparison,
    entry: &ComparisonEntry,
) -> Result<ComparisonContent, String> {
    let deleted = entry.status.starts_with('D');
    let old = entry.old_path.as_deref().unwrap_or(&entry.path);
    let preview = match (entry.scope.as_str(), deleted) {
        ("branch", _) => {
            let target = comparison.target.as_ref().ok_or("Target unavailable")?;
            if deleted {
                blob(root, &target.merge_base, old, "merge-base")
            } else {
                blob(root, &comparison.head, &entry.path, "feature-head")
            }
        }
        ("staged", true) => blob(root, &comparison.head, old, "head"),
        ("staged", false) => blob(root, "", &entry.path, "index"),
        ("unstaged", true) => blob(root, "", old, "deleted-index"),
        ("unstaged" | "untracked", false) => working(file),
        _ => return Err("Unsupported comparison scope".into()),
    };
    Ok(ComparisonContent {
        original: None,
        modified: None,
        notice: None,
        preview: Some(preview),
    })
}
