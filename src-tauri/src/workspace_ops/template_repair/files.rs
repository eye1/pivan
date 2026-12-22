use std::ffi::{CStr, CString};
use std::fs::{File, Metadata};
use std::io::{self, Read};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path};

pub(super) const LIMIT: usize = 256 * 1024;

fn open_at(dir: &File, name: &CStr, flags: i32) -> io::Result<File> {
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}

pub(super) fn root(path: &Path) -> io::Result<File> {
    if !path.is_absolute() {
        return Err(io::Error::other(
            "Expected an absolute workspace or checkout root",
        ));
    }
    let mut directory = File::open("/")?;
    for component in path.components().skip(1) {
        directory = descend(&directory, component)?;
    }
    Ok(directory)
}

fn name(component: Component<'_>) -> io::Result<CString> {
    match component {
        Component::Normal(value) => Ok(CString::new(value.as_bytes())?),
        Component::Prefix(_) | Component::RootDir | Component::CurDir | Component::ParentDir => {
            Err(io::Error::other("Unexpected template path component"))
        }
    }
}

fn descend(directory: &File, component: Component<'_>) -> io::Result<File> {
    open_at(
        directory,
        &name(component)?,
        libc::O_RDONLY | libc::O_DIRECTORY,
    )
}

fn parent(root: &File, path: &str) -> io::Result<(File, CString)> {
    let mut dir = root.try_clone()?;
    let mut parts = Path::new(path).components().peekable();
    while let Some(part) = parts.next() {
        if parts.peek().is_none() {
            return Ok((dir, name(part)?));
        }
        dir = descend(&dir, part)?;
    }
    Err(io::Error::other("Empty template path"))
}

pub(super) fn identity(dir: &File) -> io::Result<(u64, u64)> {
    Ok(crate::writer_lock::identity(&dir.metadata()?))
}

fn file_stamp(info: &Metadata) -> ((u64, u64), u32, (i64, i64), u64) {
    (
        crate::writer_lock::identity(info),
        info.mode(),
        (info.mtime(), info.mtime_nsec()),
        info.len(),
    )
}

pub(super) fn read(dir: &File, path: &str) -> io::Result<Option<Vec<u8>>> {
    let (parent, leaf) = parent(dir, path)?;
    let input = match open_at(&parent, &leaf, libc::O_RDONLY) {
        Ok(input) => input,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let info = input.metadata()?;
    if !info.is_file() || info.nlink() != 1 || info.len() > LIMIT as u64 {
        return Err(io::Error::other(
            "Expected a single-link regular file of at most 256 KiB",
        ));
    }
    let (identity, mode, modified, size) = file_stamp(&info);
    let mut bytes = Vec::new();
    (&input).take((LIMIT + 1) as u64).read_to_end(&mut bytes)?;
    if bytes.len() as u64 != size
        || file_stamp(&input.metadata()?) != (identity, mode, modified, size)
    {
        return Err(io::Error::other("File changed while it was being read"));
    }
    Ok(Some(bytes))
}
