use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

static SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub(crate) fn replace(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    replace_with_mode(path, bytes, 0o600)
}

pub(crate) fn replace_with_mode(path: &Path, bytes: &[u8], mode: u32) -> std::io::Result<()> {
    replace_sibling(path, bytes, (mode != 0o600).then_some(mode))
}

pub(crate) fn replace_preserving_mode(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_symlink() => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "replacement target is a symlink",
        )),
        Ok(metadata) => replace_sibling(path, bytes, Some(metadata.permissions().mode() & 0o777)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let parent = path
                .parent()
                .ok_or_else(|| io::Error::other("missing parent directory"))?;
            let private = fs::Permissions::from_mode(0o700);
            let staging = tempfile::Builder::new()
                .prefix(".pivan-write-")
                .permissions(private.clone())
                .tempdir_in(parent)?;
            fs::set_permissions(staging.path(), private)?;
            write_replacement(path, &staging.path().join("file"), bytes, 0o666, None)
        }
        Err(error) => Err(error),
    }
}

#[derive(Debug)]
pub(crate) struct SetPermissionsError(io::Error);

impl std::fmt::Display for SetPermissionsError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        std::fmt::Display::fmt(&self.0, formatter)
    }
}

impl std::error::Error for SetPermissionsError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(&self.0)
    }
}

fn replace_sibling(path: &Path, bytes: &[u8], exact_mode: Option<u32>) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| std::io::Error::other("missing parent directory"))?;
    let name = path
        .file_name()
        .ok_or_else(|| std::io::Error::other("missing file name"))?;
    let temporary = parent.join(format!(
        ".{}.{}-{}.tmp",
        name.to_string_lossy(),
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    write_replacement(path, &temporary, bytes, 0o600, exact_mode)
}

fn write_replacement(
    path: &Path,
    temporary: &Path,
    bytes: &[u8],
    creation_mode: u32,
    exact_mode: Option<u32>,
) -> io::Result<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(creation_mode)
        .open(temporary)?;
    let result = (|| {
        file.write_all(bytes)?;
        if let Some(mode) = exact_mode {
            file.set_permissions(fs::Permissions::from_mode(mode))
                .map_err(|error| io::Error::new(error.kind(), SetPermissionsError(error)))?;
        }
        file.sync_all()?;
        fs::rename(temporary, path)
    })();
    if result.is_err()
        && fs::remove_file(temporary)
            .is_err_and(|error| error.kind() != std::io::ErrorKind::NotFound)
    {
        eprintln!("[atomic-file] Could not remove temporary replacement file");
    }
    result
}

#[cfg(test)]
mod tests;
