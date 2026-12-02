use super::{asset_paths_for, real_directory, ASSETS};
mod generation_compat;
pub(super) use generation_compat::historical_preview_asset;
use generation_compat::{allowed_paths, owned};
use std::collections::BTreeSet;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

const LIMIT: usize = 10;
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
