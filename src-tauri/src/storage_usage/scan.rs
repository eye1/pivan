//! Read-only allocated-block observation. Every descent is descriptor-relative,
//! O_NOFOLLOW, identity checked and confined to the selected root's device.
#[cfg(test)]
use std::collections::{HashMap, HashSet};
mod incremental;
pub(super) use incremental::{
    roots::{Provenance, RootSession as Session},
    Cycle,
};
use std::ffi::{CStr, CString, OsString};
use std::fs::{File, OpenOptions};
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
#[cfg(target_os = "macos")]
use std::os::macos::fs::MetadataExt as DarwinMetadataExt;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
#[cfg(test)]
use std::path::PathBuf;
use std::path::{Component, Path};
#[cfg(test)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(test)]
use std::time::Duration;
#[cfg(test)]
use std::time::Instant;

use super::Category;
const MAX_BYTES: u64 = (1 << 53) - 1;
const MAX_DEPTH: usize = 128;

/// Called only for an opened directory inside the already admitted tmp tree.
/// The shape is relative to that physical root, never a suffix or alias target.
fn physical_disposable(tmp: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(tmp) else {
        return false;
    };
    let mut parts = relative.components();
    let id = |part: Option<Component<'_>>, prefix: u8| {
        let Some(Component::Normal(name)) = part else {
            return false;
        };
        let bytes = name.as_bytes();
        bytes.len() == 5 && bytes[0] == prefix && bytes[1..].iter().all(u8::is_ascii_digit)
    };
    id(parts.next(), b'E')
        && id(parts.next(), b'T')
        && parts.next() == Some(Component::Normal(std::ffi::OsStr::new("disposable")))
        && parts.next().is_none()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
struct Node {
    device: u64,
    inode: u64,
    blocks: Option<u64>,
    directory: bool,
    regular: bool,
    links: u64,
    stamp: [i64; 5],
    birth: Option<[i64; 2]>,
}
impl Node {
    fn file(file: &File) -> std::io::Result<Self> {
        let m = file.metadata()?;
        Ok(Self {
            device: m.dev(),
            inode: m.ino(),
            blocks: m.blocks().checked_mul(512),
            directory: m.is_dir(),
            regular: m.is_file(),
            links: m.nlink(),
            #[cfg(target_os = "macos")]
            birth: Some([m.st_birthtime(), m.st_birthtime_nsec()]),
            #[cfg(not(target_os = "macos"))]
            birth: None,
            stamp: [
                m.mtime(),
                m.mtime_nsec(),
                m.ctime(),
                m.ctime_nsec(),
                i64::try_from(m.size()).unwrap_or(i64::MAX),
            ],
        })
    }
    fn at(fd: RawFd, name: &CStr) -> std::io::Result<Self> {
        let mut raw = std::mem::MaybeUninit::<libc::stat>::uninit();
        // No target is followed, including FIFO/socket/symlink entries.
        if unsafe {
            libc::fstatat(
                fd,
                name.as_ptr(),
                raw.as_mut_ptr(),
                libc::AT_SYMLINK_NOFOLLOW,
            )
        } != 0
        {
            return Err(std::io::Error::last_os_error());
        }
        let m = unsafe { raw.assume_init() };
        // Linux dev_t is already u64; Darwin needs the existing widening cast.
        // Keep the platform types explicit rather than suppressing Clippy.
        #[cfg(target_os = "linux")]
        let device = m.st_dev;
        #[cfg(not(target_os = "linux"))]
        let device = m.st_dev as u64;
        #[cfg(target_os = "linux")]
        let links = m.st_nlink;
        #[cfg(not(target_os = "linux"))]
        let links = u64::from(m.st_nlink);
        Ok(Self {
            device,
            inode: m.st_ino,
            blocks: u64::try_from(m.st_blocks)
                .ok()
                .and_then(|n| n.checked_mul(512)),
            directory: m.st_mode & libc::S_IFMT == libc::S_IFDIR,
            regular: m.st_mode & libc::S_IFMT == libc::S_IFREG,
            links,
            #[cfg(target_os = "macos")]
            birth: Some([m.st_birthtime, m.st_birthtime_nsec]),
            #[cfg(not(target_os = "macos"))]
            birth: None,
            stamp: [
                m.st_mtime,
                m.st_mtime_nsec,
                m.st_ctime,
                m.st_ctime_nsec,
                m.st_size,
            ],
        })
    }
    fn identity(self) -> (u64, u64) {
        (self.device, self.inode)
    }
    /// Mutable content metadata is not a containment invariant.
    fn same_directory(self, other: Self) -> bool {
        self.directory
            && other.directory
            && self.identity() == other.identity()
            && self.birth == other.birth
    }
}

fn io_reason(error: std::io::Error) -> &'static str {
    match error.kind() {
        std::io::ErrorKind::NotFound => "root-missing",
        std::io::ErrorKind::InvalidInput | std::io::ErrorKind::NotADirectory => {
            "unsafe-or-unreadable"
        }
        _ if error.raw_os_error() == Some(libc::ELOOP) => "unsafe-or-unreadable",
        _ if error.raw_os_error().is_some() => "io-error",
        _ => "unsafe-or-unreadable",
    }
}
fn open_at(parent: RawFd, name: &CString) -> std::io::Result<File> {
    let fd = unsafe {
        libc::openat(
            parent,
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}

/// Pin all ancestors without resolving aliases. No ancestor is enumerated.
fn pin(path: &Path) -> std::io::Result<File> {
    if !path.is_absolute() || path == Path::new("/") {
        return Err(std::io::Error::other("unsafe storage root"));
    }
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open("/")?;
    for part in path.components() {
        match part {
            Component::RootDir => (),
            Component::Normal(name) => {
                file = open_at(file.as_raw_fd(), &CString::new(name.as_bytes())?)?
            }
            _ => return Err(std::io::Error::other("nonordinary storage root")),
        }
    }
    Ok(file)
}

struct Directory(*mut libc::DIR);
impl Directory {
    fn new(file: &File) -> std::io::Result<Self> {
        let copy = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 0) };
        if copy < 0 {
            return Err(std::io::Error::last_os_error());
        }
        let dir = unsafe { libc::fdopendir(copy) };
        if dir.is_null() {
            unsafe { libc::close(copy) };
            Err(std::io::Error::last_os_error())
        } else {
            Ok(Self(dir))
        }
    }
    fn next(&self) -> std::io::Result<Option<OsString>> {
        loop {
            #[cfg(target_os = "macos")]
            let errno = unsafe { libc::__error() };
            #[cfg(not(target_os = "macos"))]
            let errno = unsafe { libc::__errno_location() };
            unsafe { *errno = 0 };
            let entry = unsafe { libc::readdir(self.0) };
            if entry.is_null() {
                return if unsafe { *errno } == 0 {
                    Ok(None)
                } else {
                    Err(std::io::Error::last_os_error())
                };
            }
            let bytes = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) }.to_bytes();
            if bytes != b"." && bytes != b".." {
                return Ok(Some(OsString::from_vec(bytes.to_vec())));
            }
        }
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0) };
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
use tests::{measure, MAX_TIME};
