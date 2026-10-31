//! Production admission only. The kernel owns lifetime; retained files are not owners.
use std::fs::File;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::Path;
use std::time::{Duration, Instant};

pub struct Guard {
    _file: File,
}

/// No environment/bridge bypass: only development builds omit production admission.
pub fn acquire_if_enabled() -> Result<Option<Guard>, String> {
    if cfg!(debug_assertions) {
        return Ok(None);
    }
    let root = if cfg!(target_os = "macos") {
        "/private/tmp"
    } else {
        "/tmp"
    };
    acquire(&Path::new(root).join(format!("pivan-production-{}", unsafe { libc::getuid() })))
        .map(Some)
        .map_err(|error| format!("Pivan production admission refused: {error}. Keep the existing app running; inspect unsafe storage rather than deleting ownership files."))
}

fn acquire(directory: &Path) -> Result<Guard, String> {
    let mut builder = std::fs::DirBuilder::new();
    builder.mode(0o700);
    match builder.create(directory) {
        Ok(()) => (),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error.to_string()),
    }
    let parent = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(directory)
        .map_err(|error| error.to_string())?;
    let identity = parent.metadata().map_err(|error| error.to_string())?;
    if identity.uid() != unsafe { libc::getuid() } || identity.mode() & 0o077 != 0 {
        return Err("unsafe production admission directory permissions/owner".into());
    }
    let name = c"instance-v1.lock";
    let flags = libc::O_RDWR | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC;
    let mut fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_CREAT | libc::O_EXCL,
            0o600,
        )
    };
    if fd < 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::EEXIST) {
        fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    }
    if fd < 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let file = unsafe { File::from_raw_fd(fd) };
    let info = file.metadata().map_err(|error| error.to_string())?;
    if !info.is_file()
        || info.nlink() != 1
        || info.uid() != unsafe { libc::getuid() }
        || info.mode() & 0o077 != 0
    {
        return Err("unsafe production admission inode permissions/identity".into());
    }
    let predecessor = unsafe { libc::getppid() };
    let deadline = Instant::now() + Duration::from_secs(5);
    #[cfg(test)]
    let mut waiting_reported = false;
    loop {
        let mut lock: libc::flock = unsafe { std::mem::zeroed() };
        lock.l_type = libc::F_WRLCK as _;
        lock.l_whence = libc::SEEK_SET as _;
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETLK, &lock) } == 0 {
            break;
        }
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() == Some(libc::EINTR) && Instant::now() < deadline {
            continue;
        }
        if !matches!(
            error.raw_os_error(),
            Some(libc::EACCES) | Some(libc::EAGAIN)
        ) {
            return Err(error.to_string());
        }
        // The kernel, not saved PID bytes, identifies a genuine restart parent.
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETLK, &mut lock) } < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        if lock.l_type == libc::F_UNLCK as libc::c_short {
            if Instant::now() >= deadline {
                return Err("production admission race exceeded restart deadline".into());
            }
            continue;
        }
        if lock.l_pid != predecessor || predecessor <= 1 || Instant::now() >= deadline {
            return Err("another production Pivan owns admission (restart wait is bounded)".into());
        }
        #[cfg(test)]
        if !waiting_reported {
            use std::io::Write;
            println!("WAITING");
            std::io::stdout().flush().unwrap();
            waiting_reported = true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let current = directory
        .symlink_metadata()
        .map_err(|error| error.to_string())?;
    let current_file = directory
        .join("instance-v1.lock")
        .symlink_metadata()
        .map_err(|error| error.to_string())?;
    if !current.is_dir()
        || (current.dev(), current.ino()) != (identity.dev(), identity.ino())
        || current.uid() != identity.uid()
        || current.mode() & 0o077 != 0
        || !current_file.is_file()
        || (current_file.dev(), current_file.ino()) != (info.dev(), info.ino())
        || current_file.uid() != info.uid()
        || current_file.nlink() != 1
        || current_file.mode() & 0o077 != 0
    {
        return Err("production admission identity changed".into());
    }
    Ok(Guard { _file: file })
}

/// Keep restart a genuine child for bounded admission, without sharing stdio
/// (a closed launcher pipe must not kill the replacement) or its process group.
pub(crate) fn replacement_command(
    binary: &Path,
    args: impl IntoIterator<Item = std::ffi::OsString>,
) -> std::process::Command {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let mut command = Command::new(binary);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    command
}

#[cfg(test)]
mod tests;
