use pivan_application::workspace::dropped_entries::{self, Entry, EntryKind, MoveError, Transfer};
use pivan_domain::workspace::dropped_entries::{DropResult, DroppedEntry};
use std::ffi::CString;
use std::fs::{self, File, FileTimes, OpenOptions};
use std::io;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{symlink, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub(super) fn import(
    workspace_root: &Path,
    target_dir: &Path,
    sources: &[DroppedEntry],
) -> Result<Vec<DropResult>, String> {
    static IMPORT: Mutex<()> = Mutex::new(());
    let _guard = IMPORT
        .try_lock()
        .map_err(|_e| "A file drop is already in progress.")?;
    let root = super::current_workspace_root()?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if workspace_root.canonicalize().ok().as_ref() != Some(&root) {
        return Err("The selected workspace changed before the drop.".into());
    }
    dropped_entries::import(&NativeTransfer, &root, target_dir, sources)
}

struct NativeTransfer;

impl Transfer for NativeTransfer {
    fn canonical_path(&self, path: &Path) -> Result<PathBuf, String> {
        path.canonicalize().map_err(|error| error.to_string())
    }

    fn entry(&self, path: &Path) -> Result<Option<Entry>, String> {
        let metadata = match path.symlink_metadata() {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        let kind = if metadata.is_symlink() {
            EntryKind::Symlink
        } else if metadata.is_dir() {
            EntryKind::Directory
        } else if metadata.is_file() {
            EntryKind::File
        } else {
            EntryKind::Unsupported
        };
        Ok(Some(Entry {
            kind,
            device: metadata.dev(),
            inode: metadata.ino(),
        }))
    }

    fn move_exclusive(&self, source: &Path, destination: &Path) -> Result<(), MoveError> {
        rename_exclusive(source, destination).map_err(|error| {
            if error.raw_os_error() == Some(libc::EXDEV) {
                MoveError::CrossDevice
            } else {
                MoveError::Failed(error.to_string())
            }
        })
    }

    fn copy_exclusive(&self, source: &Path, destination: &Path) -> Result<(), String> {
        stage_copy(source, destination).map_err(|error| error.to_string())
    }

    fn trash(&self, path: &Path) -> Result<(), String> {
        unchanged_parent(path)
            .and_then(|_| trash_item(path))
            .map_err(|error| error.to_string())
    }
}

fn stage_copy(source: &Path, destination: &Path) -> io::Result<()> {
    let parent = unchanged_parent(destination)?;
    let staging = tempfile::Builder::new()
        .prefix(".pivan-drop-")
        .tempdir_in(parent)?;
    let staged = staging.path().join("entry");
    copy_tree(source, &staged)?;
    rename_exclusive(&staged, destination)
}

fn unchanged_parent(path: &Path) -> io::Result<&Path> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("Missing drop folder."))?;
    if parent.canonicalize()? != parent {
        return Err(io::Error::other("The drop folder changed."));
    }
    Ok(parent)
}

fn rename_exclusive(source: &Path, destination: &Path) -> io::Result<()> {
    let parent = unchanged_parent(destination)?;
    let directory = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(parent)?;
    let opened = directory.metadata()?;
    let current = unchanged_parent(destination)?.symlink_metadata()?;
    if (opened.dev(), opened.ino()) != (current.dev(), current.ino()) {
        return Err(io::Error::other("The drop folder changed."));
    }
    let source = CString::new(source.as_os_str().as_bytes())?;
    let name = CString::new(destination.file_name().unwrap_or_default().as_bytes())?;
    #[cfg(target_os = "macos")]
    let rc = unsafe {
        libc::renameatx_np(
            libc::AT_FDCWD,
            source.as_ptr(),
            directory.as_raw_fd(),
            name.as_ptr(),
            libc::RENAME_EXCL,
        )
    };
    #[cfg(target_os = "linux")]
    let rc = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            source.as_ptr(),
            directory.as_raw_fd(),
            name.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if rc == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

fn copy_tree(source: &Path, destination: &Path) -> io::Result<()> {
    let metadata = source.symlink_metadata()?;
    if metadata.is_symlink() {
        return symlink(fs::read_link(source)?, destination);
    }
    let output = if metadata.is_dir() {
        fs::create_dir(destination)?;
        for entry in source.read_dir()? {
            let entry = entry?;
            copy_tree(&entry.path(), &destination.join(entry.file_name()))?;
        }
        File::open(destination)?
    } else if metadata.is_file() {
        let mut input = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(source)?;
        if !input.metadata()?.is_file() {
            return Err(io::Error::other("The source file changed."));
        }
        let mut output = File::options()
            .write(true)
            .create_new(true)
            .open(destination)?;
        io::copy(&mut input, &mut output)?;
        output.set_permissions(metadata.permissions())?;
        output
    } else {
        return Err(io::Error::other("This kind of file cannot be copied."));
    };
    if let Ok(modified) = metadata.modified() {
        output.set_times(FileTimes::new().set_modified(modified))?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn trash_item(path: &Path) -> io::Result<()> {
    use objc2_foundation::{NSFileManager, NSURL};
    objc2::rc::autoreleasepool(|_| {
        let url =
            NSURL::from_file_path(path).ok_or_else(|| io::Error::other("Invalid Trash path."))?;
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|error| io::Error::other(error.localizedDescription().to_string()))
    })
}

#[cfg(not(target_os = "macos"))]
fn trash_item(_path: &Path) -> io::Result<()> {
    Err(io::Error::other(
        "Moving items to the Trash requires macOS.",
    ))
}

#[cfg(test)]
mod tests;
