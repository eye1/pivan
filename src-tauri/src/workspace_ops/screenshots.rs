//! Descriptor-relative task evidence reads. Never follow source aliases or symlinks.
use base64::Engine;
use pivan_domain::workspace::files::{
    screenshot_mime, screenshot_task_parts, TaskScreenshot, MAX_SCREENSHOT_BYTES,
    MAX_SCREENSHOT_ENTRIES,
};
use std::ffi::{CStr, CString};
use std::fs::File;
use std::io::Read;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::Path;

fn child(parent: &File, name: &str, directory: bool) -> std::io::Result<File> {
    let name = CString::new(name).map_err(|_| std::io::ErrorKind::InvalidInput)?;
    let flags = libc::O_RDONLY
        | libc::O_NOFOLLOW
        | libc::O_CLOEXEC
        | libc::O_NONBLOCK
        | if directory { libc::O_DIRECTORY } else { 0 };
    // Parent remains open; each single component is no-follow and owned by File.
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

fn folder(
    root: &Path,
    workspace: &str,
    task: &str,
    evidence: bool,
) -> Result<Option<File>, String> {
    if Path::new(workspace) != root {
        return Err("Selected workspace changed".into());
    }
    let (epic, task) = screenshot_task_parts(root, Path::new(task))?;
    let root = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(root)
        .map_err(|e| e.to_string())?;
    let task_dir = child(
        &child(
            &child(&root, "epics", true).map_err(|e| e.to_string())?,
            &epic,
            true,
        )
        .map_err(|e| e.to_string())?,
        &task,
        true,
    )
    .map_err(|e| e.to_string())?;
    let checklist = child(&task_dir, "checklist.md", false).map_err(|e| e.to_string())?;
    if !checklist.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Task checklist is not a regular file".into());
    }
    let mut current = root;
    let mut parts = vec!["tmp", &epic[..5], &task[..5]];
    if evidence {
        parts.push("evidence");
    }
    parts.push("screenshots");
    for name in parts {
        match child(&current, name, true) {
            Ok(next) => current = next,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("Screenshot directory unavailable: {e}")),
        }
    }
    Ok(Some(current))
}

fn entry(file: &File, name: String) -> Result<TaskScreenshot, String> {
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Screenshot is not a regular file".into());
    }
    Ok(TaskScreenshot {
        name,
        size: meta.len(),
        modified_ms: (meta.mtime().max(0) as u64).saturating_mul(1000)
            + (meta.mtime_nsec().max(0) as u64) / 1_000_000,
        version: format!(
            "{}:{}:{}:{}:{}",
            meta.dev(),
            meta.ino(),
            meta.len(),
            meta.mtime(),
            meta.mtime_nsec()
        ),
    })
}

fn names(folder: &File) -> Result<Vec<String>, String> {
    let fd = unsafe { libc::dup(folder.as_raw_fd()) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let dir = unsafe { libc::fdopendir(fd) };
    if dir.is_null() {
        unsafe {
            libc::close(fd);
        }
        return Err(std::io::Error::last_os_error().to_string());
    }
    let mut names = Vec::new();
    // Only enumerate the pinned directory; never recurse. Close even at the cap.
    loop {
        let item = unsafe { libc::readdir(dir) };
        if item.is_null() {
            break;
        }
        let name = unsafe { CStr::from_ptr((*item).d_name.as_ptr()) }
            .to_string_lossy()
            .into_owned();
        if name != "." && name != ".." {
            names.push(name);
        }
        if names.len() > MAX_SCREENSHOT_ENTRIES {
            break;
        }
    }
    unsafe {
        libc::closedir(dir);
    }
    if names.len() > MAX_SCREENSHOT_ENTRIES {
        return Err("Screenshot directory exceeds 512-entry limit".into());
    }
    Ok(names)
}

pub(super) fn list(
    root: &Path,
    workspace: &str,
    task: &str,
) -> Result<Vec<TaskScreenshot>, String> {
    let mut result = Vec::new();
    let mut count = 0;
    for evidence in [false, true] {
        let Some(folder) = folder(root, workspace, task, evidence)? else {
            continue;
        };
        let selected = names(&folder)?;
        count += selected.len();
        if count > MAX_SCREENSHOT_ENTRIES {
            return Err("Screenshot directories exceed combined 512-entry limit".into());
        }
        for name in selected {
            if screenshot_mime(&name).is_none() {
                continue;
            }
            match child(&folder, &name, false) {
                Ok(file) => {
                    if file.metadata().map_err(|e| e.to_string())?.is_file() {
                        // Finite namespacing preserves legacy bookmarks and two
                        // same-named captures without adding a transport field.
                        let name = if evidence {
                            format!("evidence/screenshots/{name}")
                        } else {
                            name
                        };
                        result.push(entry(&file, name)?);
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("Screenshot {name} unavailable: {e}")),
            }
        }
    }
    result.sort_by(|a, b| a.modified_ms.cmp(&b.modified_ms).then(a.name.cmp(&b.name)));
    Ok(result)
}

pub(super) fn read(
    root: &Path,
    workspace: &str,
    task: &str,
    name: &str,
    version: &str,
) -> Result<String, String> {
    let (evidence, name) = name
        .strip_prefix("evidence/screenshots/")
        .map_or((false, name), |name| (true, name));
    let mime = screenshot_mime(name).ok_or("Unsupported screenshot filename")?;
    let folder =
        folder(root, workspace, task, evidence)?.ok_or("Screenshot directory no longer exists")?;
    let file = child(&folder, name, false).map_err(|e| e.to_string())?;
    let before = entry(&file, name.into())?;
    if before.version != version {
        return Err("Screenshot changed; refresh required".into());
    }
    if before.size > MAX_SCREENSHOT_BYTES {
        return Err("Screenshot exceeds 16-MiB limit".into());
    }
    let mut bytes = Vec::new();
    (&file)
        .take(MAX_SCREENSHOT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_SCREENSHOT_BYTES || entry(&file, name.into())?.version != version {
        return Err("Screenshot changed during read".into());
    }
    // Decode once at the native trust boundary to reject corrupt/partial/compressed bombs.
    let mut reader = image::ImageReader::new(std::io::Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let expected = match mime {
        "image/png" => image::ImageFormat::Png,
        "image/jpeg" => image::ImageFormat::Jpeg,
        "image/gif" => image::ImageFormat::Gif,
        _ => image::ImageFormat::WebP,
    };
    if reader.format() != Some(expected) {
        return Err("Screenshot format does not match filename".into());
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(160_000_000);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|e| format!("Invalid screenshot: {e}"))?;
    if u64::from(image.width()) * u64::from(image.height()) > 40_000_000 {
        return Err("Screenshot exceeds 40-million-pixel limit".into());
    }
    drop(image);
    // Fresh identity check also detects unlink/replacement while decoding.
    let fresh = child(&folder, name, false).map_err(|e| e.to_string())?;
    if entry(&fresh, name.into())?.version != version {
        return Err("Screenshot replaced during read".into());
    }
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[cfg(test)]
mod tests;
