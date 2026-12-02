use std::{
    ffi::{CStr, OsStr},
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
            process::CommandExt,
        },
    },
    path::Path,
    process::Command,
};

const LEASE: &CStr = c".owner.lock";
const ARCHIVE: &str = ".archive";

fn lease_path(directory: &Path) -> std::path::PathBuf {
    directory.join(OsStr::from_bytes(LEASE.to_bytes()))
}

pub(crate) struct Lease(File);

impl Lease {
    pub(super) fn create(directory: &Path) -> Result<Self, String> {
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(lease_path(directory))
            .map_err(|_| "Cannot create task-start channel lease")?;
        flock(&file, libc::LOCK_EX | libc::LOCK_NB)
            .map_err(|_| "Cannot acquire new task-start channel lease")?;
        Ok(Self(file))
    }

    pub(super) fn link(&self, source: &Path, destination: &Path) -> Result<Self, String> {
        let unavailable = |_| "Cannot share task-start channel lease";
        let original = self.0.metadata().map_err(unavailable)?;
        let link = lease_path(destination);
        fs::hard_link(lease_path(source), &link).map_err(unavailable)?;
        let linked = fs::symlink_metadata(link).map_err(unavailable)?;
        if !linked.is_file() || (linked.dev(), linked.ino()) != (original.dev(), original.ino()) {
            return Err("Task-start channel lease changed during renewal".into());
        }
        Ok(Self(self.0.try_clone().map_err(unavailable)?))
    }

    pub(crate) fn inherit(&self, command: &mut Command) {
        let fd = self.0.as_raw_fd();
        unsafe {
            command.pre_exec(move || {
                let flags = libc::fcntl(fd, libc::F_GETFD);
                if flags < 0 || libc::fcntl(fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
}

fn flock(file: &File, flags: libc::c_int) -> io::Result<()> {
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), flags) } == 0 {
            return Ok(());
        }
        let error = io::Error::last_os_error();
        if error.kind() != ErrorKind::Interrupted {
            return Err(error);
        }
    }
}

fn store_file(root: &Path) -> Result<File, String> {
    let meta = fs::symlink_metadata(root).map_err(|_| "Task-start storage unavailable")?;
    if !meta.is_dir() || root.canonicalize().ok().as_deref() != Some(root) {
        return Err("Unsafe task-start storage path; preserve it for reviewed recovery".into());
    }
    fs::set_permissions(root, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(root.join(".retention.lock"))
        .map_err(|_| "Cannot verify task-start store ownership")?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err("Invalid task-start store lock".into());
    }
    Ok(file)
}

pub(super) fn prepare(root: &Path) -> Result<File, String> {
    let file = store_file(root)?;
    if !sweep_if_idle(root, &file).map_err(|_| "Cannot acquire task-start store lock")? {
        flock(&file, libc::LOCK_EX).map_err(|_| "Cannot acquire task-start store lock")?;
    }
    Ok(file)
}

fn sweep_if_idle(root: &Path, file: &File) -> io::Result<bool> {
    match flock(file, libc::LOCK_EX | libc::LOCK_NB) {
        Ok(()) => {
            sweep(root);
            Ok(true)
        }
        Err(error) if error.kind() == ErrorKind::WouldBlock => {
            cleanup_log(format_args!(
                "[task-start] Channel cleanup skipped: store busy"
            ));
            Ok(false)
        }
        Err(error) => Err(error),
    }
}

#[derive(Default)]
struct Sweep {
    removed: usize,
    held: usize,
    skipped: usize,
    errors: usize,
}

enum Entry {
    Removed,
    Held,
    Skipped,
}

fn sweep(root: &Path) {
    let mut result = Sweep::default();
    match fs::read_dir(root) {
        Ok(entries) => {
            for entry in entries {
                match entry.and_then(sweep_entry) {
                    Ok(None) => (),
                    Ok(Some(Entry::Removed)) => result.removed += 1,
                    Ok(Some(Entry::Held)) => result.held += 1,
                    Ok(Some(Entry::Skipped)) => result.skipped += 1,
                    Err(_) => result.errors += 1,
                }
            }
        }
        Err(_) => result.errors += 1,
    }
    if result.removed + result.skipped + result.errors > 0 {
        cleanup_log(format_args!(
            "[task-start] Channel cleanup: removed={} held={} skipped={} errors={}",
            result.removed, result.held, result.skipped, result.errors
        ));
    }
}

fn cleanup_log(message: std::fmt::Arguments<'_>) {
    #[cfg(test)]
    eprintln!("{message}");
    #[cfg(not(test))]
    {
        use std::io::Write;
        let _ = writeln!(io::stderr(), "{message}");
    }
}

fn sweep_entry(entry: fs::DirEntry) -> io::Result<Option<Entry>> {
    let name = entry.file_name();
    let archive = name == ARCHIVE;
    if !archive
        && !name.as_encoded_bytes().starts_with(b"session-")
        && !name.as_encoded_bytes().starts_with(b".tmp")
    {
        return Ok(None);
    }
    let path = entry.path();
    if !fs::symlink_metadata(&path)?.is_dir() {
        return Ok(Some(Entry::Skipped));
    }
    let directory = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(&path)?;
    let _lease = if archive {
        None
    } else {
        let file = match open_lease(&directory) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Some(Entry::Skipped)),
            Err(error) => return Err(error),
        };
        if !file.metadata()?.is_file() {
            return Ok(Some(Entry::Skipped));
        }
        match flock(&file, libc::LOCK_EX | libc::LOCK_NB) {
            Ok(()) => Some(file),
            Err(error) if error.kind() == ErrorKind::WouldBlock => return Ok(Some(Entry::Held)),
            Err(error) => return Err(error),
        }
    };
    let opened = directory.metadata()?;
    let current = fs::symlink_metadata(&path)?;
    if (opened.dev(), opened.ino()) != (current.dev(), current.ino()) {
        return Ok(Some(Entry::Skipped));
    }
    fs::remove_dir_all(path)?;
    Ok(Some(Entry::Removed))
}

fn open_lease(directory: &File) -> io::Result<File> {
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            LEASE.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

#[cfg(test)]
#[path = "retention_tests.rs"]
mod tests;
