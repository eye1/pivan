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
mod tests {
    use super::{list, read};
    use std::path::Path;
    fn fixture(root: &Path) -> (String, std::path::PathBuf) {
        let task = root.join("epics/E0005-Ü space/T1180-test");
        std::fs::create_dir_all(&task).unwrap();
        std::fs::write(task.join("checklist.md"), "task").unwrap();
        (
            task.display().to_string(),
            root.join("tmp/E0005/T1180/screenshots"),
        )
    }
    #[test]
    fn isolation_empty_invalid_changed_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let workspace = root.to_str().unwrap();
        let (task, folder) = fixture(root);
        assert!(list(root, workspace, &task).unwrap().is_empty());
        std::fs::create_dir_all(&folder).unwrap();
        image::RgbaImage::new(2, 2)
            .save(folder.join("Ü image.png"))
            .unwrap();
        std::fs::write(folder.join(".partial.png"), "partial").unwrap();
        std::fs::write(folder.join("evil.svg"), "svg").unwrap();
        let items = list(root, workspace, &task).unwrap();
        assert_eq!(items.len(), 1);
        assert!(
            read(root, workspace, &task, &items[0].name, &items[0].version)
                .unwrap()
                .starts_with("data:image/png")
        );
        assert!(read(root, workspace, &task, "../Ü image.png", &items[0].version).is_err());
        assert!(list(root, "/foreign", &task).is_err());
        assert!(list(root, workspace, &task.replace("T1180-test", "T1181-test")).is_err());
        std::fs::write(folder.join("Ü image.png"), "corrupt").unwrap();
        assert!(read(root, workspace, &task, &items[0].name, &items[0].version).is_err());
        let corrupt = list(root, workspace, &task).unwrap();
        assert!(read(
            root,
            workspace,
            &task,
            &corrupt[0].name,
            &corrupt[0].version
        )
        .unwrap_err()
        .contains("format"));
        std::fs::remove_file(folder.join("Ü image.png")).unwrap();
        assert!(read(root, workspace, &task, &items[0].name, &items[0].version).is_err());
        assert!(list(root, workspace, &task).unwrap().is_empty());
    }
    #[test]
    fn categorized_and_legacy_names_are_distinct_confined_and_bounded() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let workspace = root.to_str().unwrap();
        let (task, legacy) = fixture(root);
        let evidence = legacy.parent().unwrap().join("evidence/screenshots");
        for folder in [&legacy, &evidence] {
            std::fs::create_dir_all(folder).unwrap();
            image::RgbaImage::new(2, 2)
                .save(folder.join("same.png"))
                .unwrap();
        }
        let items = list(root, workspace, &task).unwrap();
        assert_eq!(items.len(), 2);
        assert!(items.iter().any(|item| item.name == "same.png"));
        assert!(items
            .iter()
            .any(|item| item.name == "evidence/screenshots/same.png"));
        for item in &items {
            assert!(read(root, workspace, &task, &item.name, &item.version).is_ok());
        }
        for name in [
            "evidence/screenshots/../same.png",
            "disposable/screenshots/same.png",
            "evidence/screenshots/sub/same.png",
        ] {
            assert!(read(root, workspace, &task, name, &items[0].version).is_err());
        }
        for n in 0..511 {
            std::fs::write(evidence.join(format!("{n}.txt")), "").unwrap();
        }
        assert!(list(root, workspace, &task)
            .unwrap_err()
            .contains("combined 512"));
        std::fs::remove_dir_all(evidence.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(root, legacy.parent().unwrap().join("evidence")).unwrap();
        assert!(list(root, workspace, &task).is_err());
    }

    #[test]
    fn raster_formats_partial_and_dimension_bounds() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let workspace = root.to_str().unwrap();
        let (task, folder) = fixture(root);
        std::fs::create_dir_all(&folder).unwrap();
        for extension in ["png", "gif", "webp"] {
            image::RgbaImage::new(2, 2)
                .save(folder.join(format!("proof.{extension}")))
                .unwrap();
        }
        image::RgbImage::new(2, 2)
            .save(folder.join("proof.jpg"))
            .unwrap();
        for item in list(root, workspace, &task).unwrap() {
            assert!(read(root, workspace, &task, &item.name, &item.version).is_ok());
        }
        std::fs::write(folder.join("partial.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        let partial = list(root, workspace, &task)
            .unwrap()
            .into_iter()
            .find(|item| item.name == "partial.png")
            .unwrap();
        assert!(
            read(root, workspace, &task, &partial.name, &partial.version)
                .unwrap_err()
                .contains("Invalid screenshot")
        );
        image::RgbaImage::new(8193, 1)
            .save(folder.join("wide.png"))
            .unwrap();
        let wide = list(root, workspace, &task)
            .unwrap()
            .into_iter()
            .find(|item| item.name == "wide.png")
            .unwrap();
        assert!(read(root, workspace, &task, &wide.name, &wide.version).is_err());
    }

    #[test]
    fn repeated_task_ids_are_confined_to_epic_and_checklist_is_no_follow() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let workspace = root.to_str().unwrap();
        let (task, folder) = fixture(root);
        std::fs::create_dir_all(&folder).unwrap();
        image::RgbaImage::new(2, 2)
            .save(folder.join("first.png"))
            .unwrap();
        let other = root.join("epics/E0006-other/T1180-test");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("checklist.md"), "task").unwrap();
        assert!(list(root, workspace, other.to_str().unwrap())
            .unwrap()
            .is_empty());
        let checklist = Path::new(&task).join("checklist.md");
        std::fs::remove_file(&checklist).unwrap();
        std::os::unix::fs::symlink(other.join("checklist.md"), checklist).unwrap();
        assert!(list(root, workspace, &task).is_err());
        assert!(list(root, workspace, &format!("{task}/../T1180-test")).is_err());
    }

    #[test]
    fn rejects_symlinks_and_limits() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let workspace = root.to_str().unwrap();
        let (task, folder) = fixture(root);
        std::fs::create_dir_all(&folder).unwrap();
        std::os::unix::fs::symlink(root.join("secret.png"), folder.join("escape.png")).unwrap();
        assert!(list(root, workspace, &task).is_err());
        std::fs::remove_file(folder.join("escape.png")).unwrap();
        let large = std::fs::File::create(folder.join("large.png")).unwrap();
        large.set_len(16 * 1024 * 1024 + 1).unwrap();
        let items = list(root, workspace, &task).unwrap();
        assert!(
            read(root, workspace, &task, &items[0].name, &items[0].version)
                .unwrap_err()
                .contains("16-MiB")
        );
        for n in 0..512 {
            std::fs::write(folder.join(format!("{n}.txt")), "").unwrap();
        }
        assert!(list(root, workspace, &task).unwrap_err().contains("512"));
        std::fs::remove_dir_all(&folder).unwrap();
        std::os::unix::fs::symlink(root, &folder).unwrap();
        assert!(list(root, workspace, &task).is_err());
    }
}
