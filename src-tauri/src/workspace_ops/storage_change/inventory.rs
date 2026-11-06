//! Fixed-depth metadata fan-out beneath an already exclusively pinned container.
//! No descendant content traversal, aliases, retained name list or deletion effects.
use super::{pin, same_directory};
use std::ffi::{CStr, CString, OsStr};
use std::fs::File;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::time::{Duration, Instant};

const MAX_OBSERVATIONS: usize = 4096;
const MAX_PATH_BYTES: usize = 2 * 1024 * 1024;
const MAX_TIME: Duration = Duration::from_secs(10);
struct Stream(*mut libc::DIR);
impl Stream {
    fn new(file: &File) -> Result<Self, String> {
        let fd = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 0) };
        if fd < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let stream = unsafe { libc::fdopendir(fd) };
        if stream.is_null() {
            unsafe { libc::close(fd) };
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(Self(stream))
    }
}
impl Drop for Stream {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0) };
    }
}
struct Budget {
    remaining: usize,
    paths: usize,
    started: Instant,
}
impl Budget {
    fn spend(&mut self) -> Result<(), String> {
        if self.remaining == 0 || self.started.elapsed() >= MAX_TIME {
            return Err(
                "Storage deletion notification inventory bound reached before effects".into(),
            );
        }
        self.remaining -= 1;
        Ok(())
    }
}

pub(super) fn notify(
    path: &Path,
    directory: &File,
    levels: usize,
    mut mark: impl FnMut(&Path, &File) -> Result<(), String>,
) -> Result<(), String> {
    if !(1..=2).contains(&levels) {
        return Err("Invalid notification boundary depth".into());
    }
    let mut budget = Budget {
        remaining: MAX_OBSERVATIONS,
        paths: 0,
        started: Instant::now(),
    };
    visit(path, directory, levels, &mut budget, &mut mark)
}
fn visit(
    path: &Path,
    directory: &File,
    levels: usize,
    budget: &mut Budget,
    mark: &mut impl FnMut(&Path, &File) -> Result<(), String>,
) -> Result<(), String> {
    let stream = Stream::new(directory)?;
    let parent = directory.metadata().map_err(|e| e.to_string())?;
    loop {
        budget.spend()?;
        #[cfg(target_os = "macos")]
        let errno = unsafe { libc::__error() };
        #[cfg(not(target_os = "macos"))]
        let errno = unsafe { libc::__errno_location() };
        unsafe { *errno = 0 };
        let entry = unsafe { libc::readdir(stream.0) };
        if entry.is_null() {
            if unsafe { *errno } != 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            break;
        }
        let name = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) };
        if matches!(name.to_bytes(), b"." | b"..") {
            continue;
        }
        let mut info = std::mem::MaybeUninit::<libc::stat>::uninit();
        if unsafe {
            libc::fstatat(
                directory.as_raw_fd(),
                name.as_ptr(),
                info.as_mut_ptr(),
                libc::AT_SYMLINK_NOFOLLOW,
            )
        } != 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let info = unsafe { info.assume_init() };
        if info.st_mode & libc::S_IFMT != libc::S_IFDIR {
            continue;
        }
        let child_path = path.join(OsStr::from_bytes(name.to_bytes()));
        if child_path.as_os_str().len() > 4096 {
            return Err("Storage notification path bound reached before effects".into());
        }
        if !same_directory(directory, &pin(path).map_err(|e| e.to_string())?)? {
            return Err("Storage notification container replaced before effects".into());
        }
        let name = CString::new(name.to_bytes()).map_err(|e| e.to_string())?;
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        use std::os::fd::FromRawFd;
        let child = unsafe { File::from_raw_fd(fd) };
        let current = child.metadata().map_err(|e| e.to_string())?;
        #[cfg(target_os = "linux")]
        let device = info.st_dev;
        #[cfg(not(target_os = "linux"))]
        let device = info.st_dev as u64;
        if current.ino() != info.st_ino || current.dev() != device || current.dev() != parent.dev()
        {
            return Err("Storage notification child identity/device changed before effects".into());
        }
        if levels > 1 {
            visit(&child_path, &child, levels - 1, budget, mark)?;
        } else {
            budget.paths = budget.paths.saturating_add(child_path.as_os_str().len());
            if budget.paths > MAX_PATH_BYTES {
                return Err(
                    "Storage notification root-path pool bound reached before effects".into(),
                );
            }
            mark(&child_path, &child)?;
        }
    }
    if !same_directory(directory, &pin(path).map_err(|e| e.to_string())?)? {
        return Err("Storage notification container replaced before effects".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_replaced_enumerated_root_is_not_touched_or_adopted() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let path = base.join("original");
        std::fs::create_dir(&path).unwrap();
        let original = pin(&path).unwrap();
        std::fs::rename(&path, base.join("retained-original")).unwrap();
        std::fs::create_dir(&path).unwrap();
        let replacement = pin(&path).unwrap();
        let before = replacement.metadata().unwrap();
        assert!(super::super::begin_expected(&path, &path, Some(&original)).is_err());
        let after = replacement.metadata().unwrap();
        assert_eq!(
            (
                before.dev(),
                before.ino(),
                before.mtime(),
                before.mtime_nsec(),
                before.ctime(),
                before.ctime_nsec()
            ),
            (
                after.dev(),
                after.ino(),
                after.mtime(),
                after.mtime_nsec(),
                after.ctime(),
                after.ctime_nsec()
            )
        );
    }
}
