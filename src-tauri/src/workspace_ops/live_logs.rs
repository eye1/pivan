//! Descriptor-relative native tail reads; never a preview/write capability.
use pivan_domain::workspace::live_logs::{log_relative_path, LiveLogSnapshot, MAX_LOG_TAIL_BYTES};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

pub(crate) fn read_live_log(
    expected_workspace: String,
    path: String,
) -> Result<LiveLogSnapshot, String> {
    let root = super::current_workspace_root()?;
    // Selection changes cannot publish bytes from an obsolete workspace request.
    let selected = super::runtime_workspace_slot()
        .lock()
        .map_err(|_| "Workspace selection unavailable")?;
    if selected.as_ref() != Some(&root) {
        return Ok(LiveLogSnapshot::state("rejected", &path));
    }
    let Some(relative) = log_relative_path(&root, &expected_workspace, &path) else {
        return Ok(LiveLogSnapshot::state("rejected", &path));
    };
    let display = root.join(&relative).display().to_string();
    let opened = open_no_follow(&root, &relative);
    let mut file = match opened {
        Ok(file) => file,
        Err(error) => {
            let status = match error.raw_os_error() {
                Some(libc::ELOOP | libc::ENOTDIR) => "rejected",
                _ if error.kind() == std::io::ErrorKind::NotFound => "missing",
                _ => "unavailable",
            };
            return Ok(LiveLogSnapshot::state(status, &display));
        }
    };
    let metadata = file.metadata().map_err(|_| "Log metadata unavailable")?;
    if !metadata.is_file() {
        return Ok(LiveLogSnapshot::state("rejected", &display));
    }
    let size = metadata.len();
    let offset = size.saturating_sub(MAX_LOG_TAIL_BYTES);
    file.seek(SeekFrom::Start(offset))
        .map_err(|_| "Log seek unavailable")?;
    let mut bytes = Vec::with_capacity((size - offset) as usize);
    file.take(MAX_LOG_TAIL_BYTES)
        .read_to_end(&mut bytes)
        .map_err(|_| "Log read unavailable")?;
    // Skip only UTF-8 continuation bytes at an evicted prefix. Invalid/binary text stays unavailable.
    let skip = if offset > 0 {
        bytes
            .iter()
            .take(3)
            .take_while(|b| **b & 0xc0 == 0x80)
            .count()
    } else {
        0
    };
    let bytes = &bytes[skip..];
    // A growing file may be observed between bytes of its final UTF-8 character.
    let text = match std::str::from_utf8(bytes) {
        Ok(text) => text,
        Err(error) if error.error_len().is_none() => {
            std::str::from_utf8(&bytes[..error.valid_up_to()]).unwrap_or("")
        }
        Err(_) => return Ok(LiveLogSnapshot::state("unavailable", &display)),
    };
    if text.contains('\0') {
        return Ok(LiveLogSnapshot::state("unavailable", &display));
    }
    use std::os::unix::fs::MetadataExt;
    Ok(LiveLogSnapshot {
        status: "live".into(),
        path: display,
        text: text.into(),
        omitted: offset > 0,
        size,
        offset: offset + skip as u64,
        version: format!("{}:{}", metadata.dev(), metadata.ino()),
    })
}

/// Every component is opened relative to a held directory descriptor. O_NOFOLLOW
/// refuses symlinks (including internal aliases); O_NONBLOCK prevents FIFO opens
/// blocking before the descriptor's regular-file check. No check/open path race.
fn open_no_follow(root: &Path, relative: &Path) -> std::io::Result<File> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::OpenOptionsExt;
    let mut directory = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(root)?;
    let components: Vec<_> = relative.components().collect();
    for (index, component) in components.iter().enumerate() {
        let name = CString::new(component.as_os_str().as_bytes())
            .map_err(|_| std::io::ErrorKind::InvalidInput)?;
        let last = index + 1 == components.len();
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_CLOEXEC
            | libc::O_NONBLOCK
            | if last { 0 } else { libc::O_DIRECTORY };
        // SAFETY: live directory fd, NUL-terminated name, owned fresh descriptor.
        let fd = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return Err(std::io::Error::last_os_error());
        }
        let opened = unsafe { File::from_raw_fd(fd) };
        if last {
            return Ok(opened);
        }
        directory = opened;
    }
    Err(std::io::ErrorKind::InvalidInput.into())
}
