use super::temp_storage::{name, open_at, open_directory, TempImageRoot};
use std::fs::{File, Metadata};
use std::io::{self, Read, Seek, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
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

struct Reservation(usize);
impl Reservation {
    fn new(bytes: usize) -> Result<Self, &'static str> {
        let error = "temporary attachment storage is full";
        if FILES
            .try_update(Ordering::AcqRel, Ordering::Acquire, |n| {
                (n < MAX_STORED_FILES).then_some(n + 1)
            })
            .is_err()
        {
            return Err(error);
        }
        if BYTES
            .try_update(Ordering::AcqRel, Ordering::Acquire, |n| {
                (n + bytes <= MAX_STORED_BYTES).then_some(n + bytes)
            })
            .is_err()
        {
            FILES.fetch_sub(1, Ordering::AcqRel);
            return Err(error);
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

fn source_io_error(error: io::Error) -> String {
    format!("could not read file ({:?})", error.kind())
}

fn open_regular(path: &Path) -> Result<File, String> {
    let unavailable = "file unavailable or access denied";
    let parent = open_directory(path.parent().ok_or(unavailable)?)?;
    let leaf = path.file_name().ok_or(unavailable)?;
    let c_name = name(leaf)?;
    let mut observation = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            c_name.as_ptr(),
            observation.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        return Err(unavailable.into());
    }
    let observation = unsafe { observation.assume_init() };
    if observation.st_mode & libc::S_IFMT != libc::S_IFREG {
        return Err("only regular files are supported (no folders or links)".into());
    }
    let file = open_at(&parent, leaf, libc::O_RDONLY | libc::O_NONBLOCK)?;
    let found = file.metadata().map_err(source_io_error)?;
    let observed_device = i128::from(observation.st_dev).rem_euclid(i128::from(u64::MAX) + 1);
    if !found.is_file()
        || i128::from(found.dev()) != observed_device
        || u128::from(found.ino()) != u128::from(observation.st_ino)
    {
        return Err("file changed during preparation".into());
    }
    Ok(file)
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
        let file = open_regular(source)?;
        let extension = source
            .extension()
            .and_then(|part| part.to_str())
            .filter(|part| {
                !part.is_empty()
                    && part.len() <= 12
                    && part.bytes().all(|c| c.is_ascii_alphanumeric())
            });
        Self::copy(root, file, extension)
    }

    fn copy(
        root: Arc<TempImageRoot>,
        mut file: File,
        extension: Option<&str>,
    ) -> Result<Self, String> {
        let metadata = file.metadata().map_err(source_io_error)?;
        let size = metadata.len();
        let oversized = "files must be 32 MiB or smaller";
        if size > MAX_FILE_BYTES {
            return Err(oversized.into());
        }
        let quota = Reservation::new(
            usize::try_from(size).map_err(|error| format!("{oversized} ({error})"))?,
        )?;
        let mut header = Vec::with_capacity(16);
        (&mut file)
            .take(16)
            .read_to_end(&mut header)
            .map_err(source_io_error)?;
        file.rewind().map_err(source_io_error)?;
        let mime = match image::guess_format(&header) {
            Ok(image::ImageFormat::Png) => Some("image/png"),
            Ok(image::ImageFormat::Jpeg) => Some("image/jpeg"),
            Ok(image::ImageFormat::Gif) => Some("image/gif"),
            Ok(image::ImageFormat::WebP) => Some("image/webp"),
            _ => None,
        };
        let extension = mime
            .map(pivan_domain::pi_history::attachments::prompt_image_extension)
            .or(extension)
            .unwrap_or("file");
        let id = next_id();
        let filename = format!("drop-{id}.{extension}");
        let mut output = root.create(&filename)?;
        let copy = Self {
            path: root.path.join(filename),
            root,
            id,
            mime,
            size,
            _quota: quota,
        };
        let written = io::copy(&mut (&mut file).take(size), &mut output)
            .and_then(|written| {
                output.flush()?;
                Ok(written)
            })
            .map_err(|error| format!("could not copy file ({:?})", error.kind()))?;
        if written != size
            || file.read(&mut [0]).map_err(source_io_error)? != 0
            || !unchanged(&metadata, &file.metadata().map_err(source_io_error)?)
        {
            return Err("file changed during preparation".into());
        }
        copy.root.verify_current()?;
        Ok(copy)
    }

    pub(super) fn open(&self) -> Result<File, String> {
        self.root.open_source(&self.path)
    }

    pub(super) fn for_prompt(&self) -> Result<Self, String> {
        Self::copy(
            self.root.clone(),
            self.open()?,
            self.path.extension().and_then(|v| v.to_str()),
        )
    }
}

impl Drop for Snapshot {
    fn drop(&mut self) {
        if self.root.unlink_owned(&self.path).is_err() {
            eprintln!("[chat-drop] Could not remove an owned temporary copy");
        }
    }
}
