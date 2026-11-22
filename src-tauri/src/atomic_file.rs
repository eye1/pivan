//! Durable whole-file replacement for small app-owned state files.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

static SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Replace `path` with `bytes` so a reader sees either the old or the new complete
/// content. Writes a private, uniquely named temporary file in the same directory,
/// flushes it to disk, then renames it over `path`. On failure the temporary file is
/// removed and `path` is unchanged. The parent directory must already exist. Takes no
/// lock: callers that need compare-and-save keep their own revision check.
pub(crate) fn replace(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| std::io::Error::other("missing parent directory"))?;
    let name = path
        .file_name()
        .ok_or_else(|| std::io::Error::other("missing file name"))?;
    let temporary = parent.join(format!(
        ".{}.{}-{}.tmp",
        name.to_string_lossy(),
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temporary)?;
    let result = file
        .write_all(bytes)
        .and_then(|()| file.sync_all())
        .and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn entries(directory: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(directory)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn replaces_content_privately_and_leaves_no_temporary_file() {
        let directory = tempfile::tempdir().unwrap();
        let directory = directory.path();
        let path = directory.join("state.json");
        replace(&path, b"first").unwrap();
        replace(&path, b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(entries(directory), ["state.json"]);
    }

    #[test]
    fn failed_commit_keeps_the_destination_and_removes_the_temporary_file() {
        let directory = tempfile::tempdir().unwrap();
        let directory = directory.path();
        fs::create_dir_all(directory.join("destination")).unwrap();
        assert!(replace(&directory.join("destination"), b"new").is_err());
        assert!(directory.join("destination").is_dir());
        assert_eq!(entries(directory), ["destination"]);
        assert!(replace(&directory.join("missing/state.json"), b"new").is_err());
    }
}
