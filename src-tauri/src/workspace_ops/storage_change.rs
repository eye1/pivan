//! Metadata notification belongs to admitted deletion owners, not the read-only
//! storage scanner. Retain the returned EX descriptor through the original effect.
use std::ffi::CString;
use std::fs::{File, OpenOptions};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Component, Path};
use std::time::{Duration, SystemTime};
mod inventory;

#[cfg(test)]
type DeleteEffect = fn(&Path) -> std::io::Result<()>;
#[cfg(test)]
thread_local! {
    static DELETE_EFFECT: std::cell::Cell<Option<DeleteEffect>> = const { std::cell::Cell::new(None) };
}
#[cfg(test)]
pub(crate) fn with_delete_effect<R>(effect: DeleteEffect, run: impl FnOnce() -> R) -> R {
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            DELETE_EFFECT.set(None);
        }
    }
    assert!(DELETE_EFFECT.replace(Some(effect)).is_none());
    let _reset = Reset;
    run()
}

pub(crate) fn remove_storage_entry(path: &Path, directory: bool) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(effect) = DELETE_EFFECT.get() {
        return effect(path);
    }
    if directory {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

fn pin(path: &Path) -> std::io::Result<File> {
    if !path.is_absolute() || path == Path::new("/") || path.as_os_str().len() > 4096 {
        return Err(std::io::Error::other("Invalid deletion observation root"));
    }
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open("/")?;
    for part in path.components() {
        match part {
            Component::RootDir => (),
            Component::Normal(name) => {
                let name = CString::new(name.as_bytes())?;
                let fd = unsafe {
                    libc::openat(
                        file.as_raw_fd(),
                        name.as_ptr(),
                        libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                    )
                };
                if fd < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                file = unsafe { File::from_raw_fd(fd) };
            }
            _ => {
                return Err(std::io::Error::other(
                    "Nonordinary deletion observation path",
                ))
            }
        }
    }
    Ok(file)
}

fn same_directory(left: &File, right: &File) -> Result<bool, String> {
    let a = left.metadata().map_err(|e| e.to_string())?;
    let b = right.metadata().map_err(|e| e.to_string())?;
    Ok(a.is_dir() && b.is_dir() && (a.dev(), a.ino()) == (b.dev(), b.ino()))
}
fn shared_container(path: &Path) -> Result<File, String> {
    let file = pin(path).map_err(|e| e.to_string())?;
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) } != 0 {
        return Err("Storage deletion ancestor busy before effects".into());
    }
    if !same_directory(&file, &pin(path).map_err(|e| e.to_string())?)? {
        return Err("Storage deletion ancestor replaced before effects".into());
    }
    Ok(file)
}
pub(crate) fn begin_storage_change(root: &Path, target: &Path) -> Result<File, String> {
    begin_expected(root, target, None)
}
fn begin_expected(root: &Path, target: &Path, expected: Option<&File>) -> Result<File, String> {
    let prepare = || -> std::io::Result<File> {
        if !target.starts_with(root) {
            return Err(std::io::Error::other(
                "Deletion observation outside admitted root",
            ));
        }
        let file = pin(root)?;
        let before = file.metadata()?;
        if let Some(expected) = expected {
            let metadata = expected.metadata()?;
            if (before.dev(), before.ino()) != (metadata.dev(), metadata.ino()) {
                return Err(std::io::Error::other(
                    "Notification root replaced before stamp",
                ));
            }
        }
        if before.uid() != unsafe { libc::geteuid() } || before.mode() & 0o200 == 0 {
            return Err(std::io::Error::other(
                "Deletion observation requires writable same-owner root",
            ));
        }
        // Short SH sampling never spans traversal; no wait or permission changes.
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
        let current = pin(root)?.metadata()?;
        if (current.dev(), current.ino()) != (before.dev(), before.ino()) {
            return Err(std::io::Error::other("Deletion observation root replaced"));
        }
        let parent = if target == root {
            root
        } else {
            target
                .parent()
                .ok_or_else(|| std::io::Error::other("Missing deletion parent"))?
        };
        if pin(parent)?.metadata()?.dev() != before.dev() {
            return Err(std::io::Error::other("Deletion observation device changed"));
        }
        let advanced = before
            .modified()?
            .checked_add(Duration::from_nanos(1))
            .ok_or_else(|| std::io::Error::other("Storage notification timestamp bound"))?;
        let modified = SystemTime::now().max(advanced);
        file.set_modified(modified)?;
        file.sync_all()?;
        Ok(file)
    };
    prepare().map_err(|e| format!("Storage deletion observation unavailable before effects: {e}"))
}

pub(crate) fn begin_workspace_delete(workspace: &Path, target: &Path) -> Result<Vec<File>, String> {
    // File admission already resolves selected-workspace aliases before target
    // containment. Use that same fresh canonical spelling, then pin the measured
    // root without following any descendant aliases.
    let workspace = workspace.canonicalize().map_err(|e| e.to_string())?;
    let relative = target
        .strip_prefix(&workspace)
        .map_err(|_| "Deletion outside workspace")?;
    let parts: Vec<_> = relative.components().collect();
    let depth = match parts.first() {
        Some(Component::Normal(name)) if *name == "epics" => 3,
        Some(Component::Normal(name)) if *name == "artifacts" => 2,
        _ => return Ok(vec![]), // scratch retains its independent owner transaction
    };
    let boundary = parts.len().min(depth);
    let root = parts[..boundary]
        .iter()
        .fold(workspace.clone(), |path, part| path.join(part));
    if !std::fs::symlink_metadata(&root)
        .map_err(|e| e.to_string())?
        .is_dir()
    {
        return Ok(vec![]); // catalog remainder, not recursive sample
    }
    // Every compatible descendant mutation and sample takes these SH ancestors.
    // A container effect needs only one EX, not an unbounded set of root leases.
    let mut leases = Vec::with_capacity(3);
    for end in 1..boundary {
        let ancestor = parts[..end]
            .iter()
            .fold(workspace.clone(), |path, part| path.join(part));
        leases.push(shared_container(&ancestor)?);
    }
    let exclusive = begin_storage_change(&root, if parts.len() < depth { &root } else { target })?;
    if parts.len() < depth {
        inventory::notify(&root, &exclusive, depth - parts.len(), |path, expected| {
            let _mark = begin_expected(path, path, Some(expected))?;
            Ok(())
        })?;
    }
    leases.push(exclusive);
    Ok(leases)
}
