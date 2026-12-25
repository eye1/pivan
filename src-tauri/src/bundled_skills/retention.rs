mod ownership;
use ownership::owned;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

const LIMIT: usize = 10;
pub(super) fn generation_name(name: &str) -> bool {
    name.len() == 12
        && name
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[cfg(unix)]
pub(super) fn lock(cache: &Path) -> Result<File, String> {
    use std::os::unix::fs::OpenOptionsExt;
    let directory = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(cache)
        .map_err(|e| format!("cannot open skill cache {}: {e}", cache.display()))?;
    use crate::writer_lock::{exclusive, Resource, COMMAND_WAIT};
    exclusive(&directory, Resource::SkillCache, COMMAND_WAIT)
        .and_then(|admission| admission.held())
        .map_err(|e| format!("{e} ({})", cache.display()))?;
    same_entry(cache, &directory.metadata().map_err(|e| e.to_string())?)?;
    Ok(directory)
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
        return Err(format!(
            "symlink or non-regular skill cache entry {}",
            path.display()
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.is_file() && metadata.nlink() != 1 {
            return Err(format!("hard-linked skill cache file {}", path.display()));
        }
    }
    let mut children = Vec::new();
    if metadata.is_dir() {
        for entry in fs::read_dir(path).map_err(|e| format!("{}: {e}", path.display()))? {
            let entry = entry.map_err(|e| e.to_string())?;
            children.push((entry.file_name(), snapshot(&entry.path())?));
        }
        if children.is_empty() {
            return Err(format!("empty skill cache directory {}", path.display()));
        }
        children.sort_by(|a, b| a.0.cmp(&b.0));
    }
    Ok(Tree { metadata, children })
}

fn inspect(directory: &File, path: PathBuf, name: &str) -> Result<Generation, String> {
    let tree = snapshot(&path)?;
    if !tree.metadata.is_dir() {
        return Err("not a generation directory".into());
    }
    owned(directory, &path, name, &tree)?;
    let published = tree
        .metadata
        .created()
        .or_else(|_| tree.metadata.modified())
        .map_err(|e| format!("cannot determine publication age: {e}"))?;
    Ok(Generation {
        path,
        published,
        tree,
    })
}

fn inventory(
    cache: &Path,
    directory: &File,
    selected: &Path,
    issues: &mut Vec<String>,
) -> Result<Vec<Generation>, String> {
    let mut generations = Vec::new();
    let mut preserved = 0;
    for entry in
        fs::read_dir(cache).map_err(|e| format!("cannot enumerate {}: {e}", cache.display()))?
    {
        let entry = entry.map_err(|e| format!("cannot enumerate {}: {e}", cache.display()))?;
        let path = entry.path();
        if path == selected {
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !generation_name(&name) {
            preserved += 1;
            continue;
        }
        match inspect(directory, path.clone(), &name) {
            Ok(generation) => generations.push(generation),
            Err(error) => issues.push(format!(
                "{}: preserved unverified generation: {error}",
                path.display()
            )),
        }
    }
    if preserved > 0 {
        use std::io::Write;
        drop(writeln!(std::io::stderr().lock(), "Pivan skill cache {}: preserved {preserved} non-generation entries (including private staging); excluded from retention count", cache.display()));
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
    issues: &mut Vec<String>,
) -> Result<(), String> {
    prune_with(cache, directory, selected, issues, |path, tree| {
        remove(directory, path, tree)
    })
}

fn prune_with(
    cache: &Path,
    directory: &File,
    selected: &Path,
    issues: &mut Vec<String>,
    mut remove: impl FnMut(&Path, &Tree) -> Result<(), String>,
) -> Result<(), String> {
    let metadata = directory.metadata().map_err(|e| e.to_string())?;
    same_entry(cache, &metadata)?;
    let generations = inventory(cache, directory, selected, issues)?;
    same_entry(cache, &metadata)?;
    let mut remaining = generations.len().saturating_sub(LIMIT - 1);
    for generation in generations {
        if remaining == 0 {
            break;
        }
        match remove(&generation.path, &generation.tree) {
            Ok(()) => remaining -= 1,
            Err(error) => issues.push(format!(
                "{}: cannot remove generation (partial removal possible): {error}",
                generation.path.display()
            )),
        }
    }
    same_entry(cache, &metadata)
}

#[cfg(unix)]
fn same_metadata(actual: &fs::Metadata, expected: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    actual.dev() == expected.dev()
        && actual.ino() == expected.ino()
        && actual.file_type() == expected.file_type()
        && (actual.is_dir()
            || (actual.nlink() == expected.nlink()
                && actual.len() == expected.len()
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
fn open_verified(parent: &File, name: &std::ffi::OsStr, tree: &Tree) -> Result<File, String> {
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
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let file = unsafe { File::from_raw_fd(fd) };
    if !same_metadata(&file.metadata().map_err(|e| e.to_string())?, &tree.metadata) {
        return Err("skill cache target replaced or changed; preserved replacement".into());
    }
    Ok(file)
}

#[cfg(unix)]
fn remove_at(parent: &File, name: &std::ffi::OsStr, tree: &Tree) -> Result<(), String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::ffi::OsStrExt;
    let target = open_verified(parent, name, tree)?;
    for (child, subtree) in &tree.children {
        remove_at(&target, child, subtree)?;
    }
    let _revalidated = open_verified(parent, name, tree)?;
    let name = std::ffi::CString::new(name.as_bytes()).map_err(|e| e.to_string())?;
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
