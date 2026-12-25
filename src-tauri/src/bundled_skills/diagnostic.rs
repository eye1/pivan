use std::ffi::CString;
use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

pub(super) fn report(app_support: &Path, issues: &mut [String]) {
    issues.sort_unstable();
    let body = if issues.is_empty() {
        String::new()
    } else {
        format!("Pivan skill cache:\n{}\n", issues.join("\n"))
    };
    write_stderr(format_args!("{body}"));
    if let Err(error) = replace(app_support, body.as_bytes()) {
        write_stderr(format_args!(
            "Pivan skill cache: cannot update diagnostics/skill-cache.txt: {error}\n"
        ));
    }
}

pub(super) fn write_stderr(message: std::fmt::Arguments<'_>) {
    #[cfg(test)]
    eprint!("{message}");
    #[cfg(not(test))]
    drop(io::stderr().lock().write_fmt(message));
}

fn replace(app_support: &Path, body: &[u8]) -> io::Result<()> {
    let directory_flags = libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;
    let support = OpenOptions::new()
        .read(true)
        .custom_flags(directory_flags)
        .open(app_support)?;
    let diagnostics = c"diagnostics";
    if !body.is_empty()
        && unsafe { libc::mkdirat(support.as_raw_fd(), diagnostics.as_ptr(), 0o700) } != 0
    {
        let error = io::Error::last_os_error();
        if error.kind() != io::ErrorKind::AlreadyExists {
            return Err(error);
        }
    }
    let fd = unsafe { libc::openat(support.as_raw_fd(), diagnostics.as_ptr(), directory_flags) };
    if fd < 0 {
        return absent_is_ok(io::Error::last_os_error(), body);
    }
    let directory = unsafe { File::from_raw_fd(fd) };
    let destination = c"skill-cache.txt";
    let parent = directory.as_raw_fd();
    if body.is_empty() {
        return if unsafe { libc::unlinkat(parent, destination.as_ptr(), 0) } == 0 {
            Ok(())
        } else {
            absent_is_ok(io::Error::last_os_error(), body)
        };
    }

    let temporary = CString::new(format!(".skill-cache-{}.tmp", uuid::Uuid::new_v4()))?;
    let fd = unsafe {
        libc::openat(
            parent,
            temporary.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    let mut file = unsafe { File::from_raw_fd(fd) };
    let result = file
        .write_all(body)
        .and_then(|()| file.sync_all())
        .and_then(|()| {
            if unsafe { libc::renameat(parent, temporary.as_ptr(), parent, destination.as_ptr()) }
                == 0
            {
                Ok(())
            } else {
                Err(io::Error::last_os_error())
            }
        });
    if result.is_err() {
        unsafe { libc::unlinkat(parent, temporary.as_ptr(), 0) };
    }
    result
}

fn absent_is_ok(error: io::Error, body: &[u8]) -> io::Result<()> {
    if body.is_empty() && error.kind() == io::ErrorKind::NotFound {
        Ok(())
    } else {
        Err(error)
    }
}
