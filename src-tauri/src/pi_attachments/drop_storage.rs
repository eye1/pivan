use super::temp_storage::TempImageRoot;
use pivan_domain::pi_history::attachments::{
    dropped_file_extension, normalize_drop_source_path, DropSourceErrorKind,
};
use std::fs::{self, File, Metadata, OpenOptions, Permissions};
use std::io::{self, Read, Seek, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;

const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_STORED_BYTES: usize = 256 * 1024 * 1024;
const MAX_STORED_FILES: usize = 128;

static BYTES: AtomicUsize = AtomicUsize::new(0);
static FILES: AtomicUsize = AtomicUsize::new(0);
static SEQUENCE: AtomicU64 = AtomicU64::new(1);

pub(super) fn next_id() -> String {
    let n = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let ns = std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_nanos();
    format!("{:x}-{ns:x}-{n:x}", std::process::id())
}

pub(super) fn chat_drop_root() -> Result<Arc<TempImageRoot>, String> {
    chat_drop_root_in(&std::env::temp_dir())
}

pub(super) fn chat_drop_root_in(base: &Path) -> Result<Arc<TempImageRoot>, String> {
    TempImageRoot::chat_drop_root(base, &next_id())
        .map(Arc::new)
        .map_err(|_error| "Temporary attachment storage is unavailable.".into())
}

struct Reservation(usize);
impl Reservation {
    fn new(bytes: usize) -> Result<Self, &'static str> {
        let full = DropSourceErrorKind::TempStorageFull.refusal_reason();
        if FILES
            .try_update(Ordering::AcqRel, Ordering::Acquire, |n| {
                (n < MAX_STORED_FILES).then_some(n + 1)
            })
            .is_err()
        {
            return Err(full);
        }
        if BYTES
            .try_update(Ordering::AcqRel, Ordering::Acquire, |n| {
                (n + bytes <= MAX_STORED_BYTES).then_some(n + bytes)
            })
            .is_err()
        {
            FILES.fetch_sub(1, Ordering::AcqRel);
            return Err(full);
        }
        Ok(Self(bytes))
    }
}
impl Drop for Reservation {
    fn drop(&mut self) {
        BYTES.fetch_sub(self.0, Ordering::AcqRel);
        FILES.fetch_sub(1, Ordering::AcqRel);
    }
}

pub(super) fn classify_source_error(error: &io::Error, opening_leaf: bool) -> &'static str {
    let kind = match error.raw_os_error() {
        Some(libc::EPERM) => DropSourceErrorKind::MacosAccessDenied,
        Some(libc::EACCES) => DropSourceErrorKind::PermissionDenied,
        Some(libc::EISDIR) => DropSourceErrorKind::NonRegular,
        Some(libc::ELOOP) if opening_leaf => DropSourceErrorKind::NonRegular,
        #[cfg(target_os = "macos")]
        Some(libc::EFTYPE) if opening_leaf => DropSourceErrorKind::NonRegular,
        Some(libc::ELOOP) => DropSourceErrorKind::AncestorSymlinkLoop,
        Some(libc::ENOENT | libc::ENOTDIR) => DropSourceErrorKind::NotFound,
        Some(libc::ENAMETOOLONG) => DropSourceErrorKind::PathTooLong,
        _ if error.kind() == io::ErrorKind::PermissionDenied => {
            DropSourceErrorKind::PermissionDenied
        }
        _ if error.kind() == io::ErrorKind::NotFound => DropSourceErrorKind::NotFound,
        _ if error.kind() == io::ErrorKind::IsADirectory => DropSourceErrorKind::NonRegular,
        _ => DropSourceErrorKind::ReadFailed,
    };
    kind.refusal_reason()
}

fn open_regular(path: &Path) -> Result<File, String> {
    let clean =
        normalize_drop_source_path(path).map_err(|kind| kind.refusal_reason().to_owned())?;
    let observation = fs::symlink_metadata(&clean)
        .map_err(|error| classify_source_error(&error, false).to_owned())?;
    if !observation.file_type().is_file() {
        return Err(DropSourceErrorKind::NonRegular.refusal_reason().into());
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
        .open(&clean)
        .map_err(|error| classify_source_error(&error, true).to_owned())?;
    let found = file
        .metadata()
        .map_err(|error| classify_source_error(&error, true).to_owned())?;
    if !found.is_file() || (found.dev(), found.ino()) != (observation.dev(), observation.ino()) {
        return Err(DropSourceErrorKind::ChangedDuringPreparation
            .refusal_reason()
            .into());
    }
    Ok(file)
}

fn copy_bounded(source: &mut File, output: &mut File, limit: u64) -> Result<u64, String> {
    let unavailable = DropSourceErrorKind::TempStorageUnavailable.refusal_reason();
    let write_error = |error: io::Error| {
        if error.kind() == io::ErrorKind::StorageFull || error.raw_os_error() == Some(libc::ENOSPC)
        {
            DropSourceErrorKind::TempStorageFull
                .refusal_reason()
                .to_owned()
        } else {
            unavailable.to_owned()
        }
    };
    let mut remaining = limit;
    let mut written = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    while remaining > 0 {
        let max_chunk = usize::try_from(remaining.min(buffer.len() as u64)).unwrap_or(buffer.len());
        let Some(window) = buffer.get_mut(..max_chunk) else {
            return Err(unavailable.into());
        };
        let read = match source.read(window) {
            Ok(0) => break,
            Ok(n) => n,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(classify_source_error(&error, true).into()),
        };
        let Some(chunk) = window.get(..read) else {
            return Err(unavailable.into());
        };
        output.write_all(chunk).map_err(write_error)?;
        let count = read as u64;
        written += count;
        remaining -= count;
    }
    output.flush().map_err(write_error)?;
    Ok(written)
}

fn unchanged(a: &Metadata, b: &Metadata) -> bool {
    a.len() == b.len()
        && a.mtime() == b.mtime()
        && a.mtime_nsec() == b.mtime_nsec()
        && a.ctime() == b.ctime()
        && a.ctime_nsec() == b.ctime_nsec()
}

pub(super) struct Snapshot {
    root: Arc<TempImageRoot>,
    pub(super) path: PathBuf,
    pub(super) id: String,
    pub(super) mime: Option<&'static str>,
    pub(super) size: u64,
    _quota: Reservation,
}

impl Snapshot {
    pub(super) fn stage(root: Arc<TempImageRoot>, source: &Path) -> Result<Self, String> {
        let mut file = open_regular(source)?;
        let metadata = file
            .metadata()
            .map_err(|error| classify_source_error(&error, true).to_owned())?;
        let size = metadata.len();
        let oversized = DropSourceErrorKind::Oversized.refusal_reason();
        if size > MAX_FILE_BYTES {
            return Err(oversized.into());
        }
        let quota =
            Reservation::new(usize::try_from(size).map_err(|_error| oversized.to_owned())?)?;
        let mut header = Vec::with_capacity(16);
        (&mut file)
            .take(16)
            .read_to_end(&mut header)
            .map_err(|error| classify_source_error(&error, true).to_owned())?;
        file.rewind()
            .map_err(|error| classify_source_error(&error, true).to_owned())?;
        let mime = image::guess_format(&header).ok().and_then(|format| {
            if format == image::ImageFormat::Png {
                Some("image/png")
            } else if format == image::ImageFormat::Jpeg {
                Some("image/jpeg")
            } else if format == image::ImageFormat::Gif {
                Some("image/gif")
            } else if format == image::ImageFormat::WebP {
                Some("image/webp")
            } else {
                None
            }
        });
        let extension = dropped_file_extension(source, mime);
        let id = next_id();
        let filename = format!("drop-{id}.{extension}");
        let unavailable = DropSourceErrorKind::TempStorageUnavailable.refusal_reason();
        let mut output = root
            .create(&filename)
            .map_err(|_error| unavailable.to_owned())?;
        let copy = Self {
            path: root.path.join(filename),
            root,
            id,
            mime,
            size,
            _quota: quota,
        };
        let written = copy_bounded(&mut file, &mut output, size)?;
        let extra = file
            .read(&mut [0])
            .map_err(|error| classify_source_error(&error, true).to_owned())?;
        let after = file
            .metadata()
            .map_err(|error| classify_source_error(&error, true).to_owned())?;
        if written != size || extra != 0 || !unchanged(&metadata, &after) {
            return Err(DropSourceErrorKind::ChangedDuringPreparation
                .refusal_reason()
                .into());
        }
        output
            .set_permissions(Permissions::from_mode(0o400))
            .map_err(|_error| unavailable.to_owned())?;
        copy.root
            .verify_current()
            .map_err(|_error| unavailable.to_owned())?;
        Ok(copy)
    }

    pub(super) fn open(&self) -> Result<File, String> {
        let unavailable = DropSourceErrorKind::TempStorageUnavailable.refusal_reason();
        let file = self
            .root
            .open_source(&self.path)
            .map_err(|_error| unavailable.to_owned())?;
        let current_size = file
            .metadata()
            .map_err(|_error| unavailable.to_owned())?
            .len();
        if current_size != self.size {
            return Err("temporary attachment changed".into());
        }
        Ok(file)
    }
}

impl Drop for Snapshot {
    fn drop(&mut self) {
        if self.root.unlink_owned(&self.path).is_err() {
            eprintln!("[chat-drop] Could not remove an owned temporary copy");
        }
    }
}
