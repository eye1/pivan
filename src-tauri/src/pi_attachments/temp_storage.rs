use std::ffi::CString;
use std::fs::File;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Component, Path, PathBuf};

const DIRECTORY: &str = "pivan-pi-rpc-image-attachments";

pub(super) struct TempImageRoot {
    pub(super) path: PathBuf,
    directory: File,
    disposable: bool,
}

impl Drop for TempImageRoot {
    fn drop(&mut self) {
        if self.disposable && self.verify_current().is_ok() {
            if let Err(error) = std::fs::remove_dir(&self.path) {
                eprintln!(
                    "[chat-drop] Could not remove empty drop directory: {:?}",
                    error.kind()
                );
            }
        }
    }
}

fn io_error(error: std::io::Error) -> String {
    format!("Pi image attachment storage unavailable: {error}")
}

pub(super) fn name(value: &std::ffi::OsStr) -> Result<CString, String> {
    CString::new(value.as_bytes()).map_err(|_e| "Invalid image path component".into())
}

pub(super) fn open_at(
    directory: &File,
    part: &std::ffi::OsStr,
    flags: i32,
) -> Result<File, String> {
    let part = name(part)?;
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            part.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    if fd < 0 {
        return Err(io_error(std::io::Error::last_os_error()));
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

pub(super) fn open_directory(path: &Path) -> Result<File, String> {
    if !path.is_absolute() {
        return Err("Image directory must be absolute".into());
    }
    let mut directory = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open("/")
        .map_err(io_error)?;
    for part in path.components() {
        match part {
            Component::RootDir => (),
            Component::Normal(part) => {
                directory = open_at(&directory, part, libc::O_RDONLY | libc::O_DIRECTORY)?;
            }
            Component::Prefix(_) | Component::CurDir | Component::ParentDir => {
                return Err("Refusing traversing image directory".into())
            }
        }
    }
    Ok(directory)
}

impl TempImageRoot {
    pub(super) fn selected() -> Result<Self, String> {
        Self::from_base(&std::env::temp_dir())
    }

    pub(super) fn from_base(selected_base: &Path) -> Result<Self, String> {
        Self::open_root(selected_base, DIRECTORY, false)
    }

    pub(super) fn chat_drop_root(id: &str) -> Result<Self, String> {
        Self::open_root(
            &std::env::temp_dir(),
            &format!("pivan-chat-drop-{id}"),
            true,
        )
    }

    fn open_root(selected_base: &Path, leaf: &str, disposable: bool) -> Result<Self, String> {
        let base = selected_base.canonicalize().map_err(io_error)?;
        let base_directory = open_directory(&base)?;
        let leaf_os = std::ffi::OsStr::new(leaf);
        let leaf_c = name(leaf_os)?;
        let made = unsafe { libc::mkdirat(base_directory.as_raw_fd(), leaf_c.as_ptr(), 0o700) };
        if made < 0 {
            let error = std::io::Error::last_os_error();
            if disposable || error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(io_error(error));
            }
        }
        let directory = open_at(&base_directory, leaf_os, libc::O_RDONLY | libc::O_DIRECTORY)?;
        let metadata = directory.metadata().map_err(io_error)?;
        let refused_mode = if disposable { 0o077 } else { 0o022 };
        if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & refused_mode != 0 {
            return Err("Refusing foreign or writable Pi image directory".into());
        }
        let root = Self {
            path: base.join(leaf),
            directory,
            disposable,
        };
        root.verify_current()?;
        Ok(root)
    }

    pub(super) fn verify_current(&self) -> Result<(), String> {
        let current = open_directory(&self.path)?.metadata().map_err(io_error)?;
        let opened = self.directory.metadata().map_err(io_error)?;
        if (current.dev(), current.ino()) != (opened.dev(), opened.ino()) {
            return Err("Pi image attachment directory changed".into());
        }
        Ok(())
    }

    fn parent_and_name(&self, path: &Path) -> Result<(File, CString), String> {
        if path
            .components()
            .any(|part| !matches!(part, Component::RootDir | Component::Normal(_)))
        {
            return Err("Refusing traversing image path".into());
        }
        let relative = path
            .strip_prefix(&self.path)
            .map_err(|_e| "Refusing image outside the Pi temp directory")?;
        let leaf = relative.file_name().ok_or("Missing image filename")?;
        self.verify_current()?;
        let mut directory = self.directory.try_clone().map_err(io_error)?;
        if let Some(parent) = relative.parent() {
            for part in parent.components() {
                let Component::Normal(part) = part else {
                    return Err("Invalid image ancestor".into());
                };
                directory = open_at(&directory, part, libc::O_RDONLY | libc::O_DIRECTORY)?;
            }
        }
        Ok((directory, name(leaf)?))
    }

    pub(super) fn open_source(&self, path: &Path) -> Result<File, String> {
        let (directory, leaf) = self.parent_and_name(path)?;
        let file = open_at(
            &directory,
            std::ffi::OsStr::from_bytes(leaf.as_bytes()),
            libc::O_RDONLY | libc::O_NONBLOCK,
        )?;
        if !file.metadata().map_err(io_error)?.is_file() {
            return Err("Image source is not a regular file".into());
        }
        Ok(file)
    }

    pub(super) fn create(&self, filename: &str) -> Result<File, String> {
        let path = Path::new(filename);
        if !matches!(path.components().next(), Some(Component::Normal(_)))
            || path.file_name() != Some(std::ffi::OsStr::new(filename))
        {
            return Err("Invalid generated image filename".into());
        }
        self.verify_current()?;
        open_at(
            &self.directory,
            std::ffi::OsStr::new(filename),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
        )
    }

    pub(super) fn unlink_owned(&self, path: &Path) -> Result<(), String> {
        if path.parent() != Some(self.path.as_path()) {
            return Err("Refusing non-generated image cleanup".into());
        }
        let leaf = name(path.file_name().ok_or("Missing image filename")?)?;
        if unsafe { libc::unlinkat(self.directory.as_raw_fd(), leaf.as_ptr(), 0) } < 0 {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        Ok(())
    }

    pub(super) fn remove(&self, path: &Path) -> Result<(), String> {
        self.open_source(path)?;
        let (directory, leaf) = self.parent_and_name(path)?;
        if unsafe { libc::unlinkat(directory.as_raw_fd(), leaf.as_ptr(), 0) } < 0 {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        Ok(())
    }
}
