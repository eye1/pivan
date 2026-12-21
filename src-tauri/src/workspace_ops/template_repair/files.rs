use std::ffi::{CStr, CString};
use std::fs::{File, Metadata, Permissions};
use std::io::{self, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Component, Path};

pub(super) const LIMIT: usize = 256 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Snapshot {
    pub(super) bytes: Vec<u8>,
    identity: (u64, u64),
    mode: u32,
    modified: (i64, i64),
}

fn open_at(dir: &File, name: &CStr, flags: i32, mode: u32) -> io::Result<File> {
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
            mode as libc::c_uint,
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
        0,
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

fn read_at(dir: &File, leaf: &CStr) -> io::Result<Option<Snapshot>> {
    let input = match open_at(dir, leaf, libc::O_RDONLY, 0) {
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
    Ok(Some(Snapshot {
        bytes,
        identity,
        mode,
        modified,
    }))
}

pub(super) fn read(dir: &File, path: &str) -> io::Result<Option<Snapshot>> {
    let (parent, leaf) = parent(dir, path)?;
    read_at(&parent, &leaf)
}

fn rename_exclusive(dir: &File, from: &CStr, to: &CStr) -> io::Result<()> {
    let fd = dir.as_raw_fd();
    #[cfg(target_os = "macos")]
    let rc = unsafe { libc::renameatx_np(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_EXCL) };
    #[cfg(target_os = "linux")]
    let rc = unsafe { libc::renameat2(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_NOREPLACE) };
    if rc == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

pub(super) struct Install {
    pub(super) backup: Option<String>,
    pub(super) error: Option<String>,
}

pub(super) fn restore(
    workspace: &Path,
    dir: &File,
    path: &str,
    expected: Option<&Snapshot>,
    bytes: &[u8],
) -> Install {
    let mut backup = None;
    let error = (|| -> io::Result<()> {
        let (directory, leaf) = parent(dir, path)?;
        let unique = uuid::Uuid::new_v4().simple();
        let staged = CString::new(format!(".pivan-template-{unique}.tmp"))?;
        let backup_name = CString::new(format!(".pivan-template-{unique}.backup"))?;
        let mut output = open_at(&directory, &staged, libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL, 0o666)?;
        let result = (|| {
            if let Some(expected) = expected {
                output.set_permissions(Permissions::from_mode(expected.mode & 0o777))?;
            }
            output.write_all(bytes)?;
            output.sync_all()?;
            let verify_parent = || -> io::Result<()> {
                let current = root(workspace)?;
                if identity(&current)? != identity(dir)? || identity(&parent(&current, path)?.0)? != identity(&directory)? {
                    return Err(io::Error::other("Workspace path changed; open a fresh preview"));
                }
                Ok(())
            };
            verify_parent()?;
            if read_at(&directory, &leaf)?.as_ref() != expected {
                return Err(io::Error::other("File changed; open a fresh preview"));
            }
            if let Some(expected) = expected {
                rename_exclusive(&directory, &leaf, &backup_name)?;
                backup = Some(Path::new(path).with_file_name(backup_name.to_string_lossy().as_ref()).display().to_string());
                if !matches!(read_at(&directory, &backup_name), Ok(Some(ref found)) if found == expected) {
                    if rename_exclusive(&directory, &backup_name, &leaf).is_ok() {
                        backup = None;
                    }
                    return Err(io::Error::other("File changed before installation; template was not installed"));
                }
            }
            verify_parent()?;
            rename_exclusive(&directory, &staged, &leaf)?;
            verify_parent().map_err(|error| io::Error::other(format!("Template was installed in the original directory, but its path could not be revalidated: {error}")))
        })();
        if result.is_err() {
            if backup.is_some() && rename_exclusive(&directory, &backup_name, &leaf).is_ok() {
                backup = None;
            }
            unsafe { libc::unlinkat(directory.as_raw_fd(), staged.as_ptr(), 0) };
        }
        result
    })().err().map(|error| error.to_string());
    Install { backup, error }
}
