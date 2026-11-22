//! Narrow native admission and descriptor-safe bounded tail IO. No watcher or mutations.
use super::current_workspace_root;
use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};
use pivan_domain::workspace::log_tail::{LogTailRequest, LogTailSnapshot, MAX_LOG_TAIL_BYTES};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
const MAX_LOG_HEADER_BYTES: usize = 512;
fn binary_controls(text: &str) -> bool {
    text.chars()
        .any(|c| c == '\0' || (c.is_control() && !matches!(c, '\n' | '\r' | '\t' | '\u{1b}')))
}

pub(crate) fn read(request: LogTailRequest) -> Result<LogTailSnapshot, String> {
    let workspace = current_workspace_root()?;
    if workspace.to_str() != Some(request.workspace.as_str()) {
        return Ok(LogTailSnapshot::unavailable(
            "rejected",
            &request.path,
            "Origin workspace is no longer selected",
        ));
    }
    let roots = authorized_roots(&workspace)?;
    let snapshot = read_with_roots(&request.path, &roots);
    if current_workspace_root()?.as_path() != workspace {
        return Ok(LogTailSnapshot::unavailable(
            "rejected",
            &request.path,
            "Selected workspace changed during read",
        ));
    }
    Ok(snapshot)
}

pub(super) fn bounded_text(path: &Path) -> Option<String> {
    let mut bytes = Vec::new();
    open_regular(path)
        .ok()?
        .take(4097)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 4096 {
        return None;
    }
    String::from_utf8(bytes).ok()
}

pub(super) fn authorized_roots(workspace: &Path) -> Result<Vec<PathBuf>, String> {
    let mut roots = vec![workspace.canonicalize().map_err(|e| e.to_string())?];
    // The configured direct-clone catalog is the same catalog used by workspace
    // scanning. Admit concrete Git checkouts, never its parent or arbitrary children.
    if let Some(catalog) = pivan_repositories_root().and_then(|root| root.canonicalize().ok()) {
        if let Ok(entries) = fs::read_dir(&catalog) {
            for entry in entries.flatten().take(256) {
                let checkout = entry.path();
                if checkout.is_symlink()
                    || checkout.join(".git").is_symlink()
                    || !checkout.join(".git").is_dir()
                {
                    continue;
                }
                let Ok(checkout) = checkout.canonicalize() else {
                    continue;
                };
                if !checkout.starts_with(&catalog) {
                    continue;
                }
                roots.push(checkout.clone());
                // Git's registration, not every directory below the app's worktree
                // parent, establishes task-worktree membership in this catalog.
                let registry = checkout.join(".git/worktrees");
                if registry.is_symlink() {
                    continue;
                }
                let Some(worktrees) = pivan_worktrees_root().and_then(|p| p.canonicalize().ok())
                else {
                    continue;
                };
                if let Ok(entries) = fs::read_dir(registry) {
                    for entry in entries.flatten().take(256) {
                        let registration = entry.path();
                        if registration.is_symlink() {
                            continue;
                        }
                        let Some(gitdir) = bounded_text(&registration.join("gitdir")) else {
                            continue;
                        };
                        let gitdir = PathBuf::from(gitdir.trim());
                        let Some(target) = gitdir.parent().and_then(|p| p.canonicalize().ok())
                        else {
                            continue;
                        };
                        if !target.starts_with(&worktrees) {
                            continue;
                        }
                        let Some(pointer) = bounded_text(&target.join(".git")) else {
                            continue;
                        };
                        let Some(pointer) = pointer.trim().strip_prefix("gitdir: ") else {
                            continue;
                        };
                        if let (Ok(pointer), Ok(registration)) = (
                            Path::new(pointer).canonicalize(),
                            registration.canonicalize(),
                        ) {
                            if pointer == registration {
                                roots.push(target);
                            }
                        }
                    }
                }
            }
        }
    }
    for root in [std::env::temp_dir(), PathBuf::from("/tmp")] {
        if let Ok(root) = root.canonicalize() {
            // TMPDIR is configurable: never allow it to authorize home, Library
            // or an arbitrary parent. Admit the concrete Darwin per-user T leaf
            // and the platform's /tmp alias, not the folders hierarchy.
            let darwin_temp =
                root.strip_prefix("/private/var/folders")
                    .ok()
                    .is_some_and(|suffix| {
                        let parts: Vec<_> = suffix.components().collect();
                        parts.len() == 3 && suffix.file_name().is_some_and(|name| name == "T")
                    });
            if root == Path::new("/tmp") || root == Path::new("/private/tmp") || darwin_temp {
                roots.push(root);
            }
        }
    }
    roots.sort();
    roots.dedup();
    Ok(roots)
}

fn canonical_allow_missing(path: &Path) -> Result<PathBuf, String> {
    let mut existing = path.to_path_buf();
    let mut suffix = vec![];
    loop {
        match fs::symlink_metadata(&existing) {
            Ok(_) => break,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                suffix.push(existing.file_name().ok_or("Invalid path")?.to_os_string());
                if !existing.pop() {
                    return Err("Invalid path".into());
                }
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    let mut canonical = existing.canonicalize().map_err(|e| e.to_string())?;
    for part in suffix.into_iter().rev() {
        canonical.push(part);
    }
    Ok(canonical)
}

#[cfg(unix)]
fn open_regular(path: &Path) -> Result<File, String> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    let mut directory = File::open("/").map_err(|e| e.to_string())?;
    let components: Vec<_> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(v) => Some(v),
            _ => None,
        })
        .collect();
    for (index, component) in components.iter().enumerate() {
        let name = CString::new(component.as_bytes()).map_err(|e| e.to_string())?;
        let last = index + 1 == components.len();
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_NONBLOCK
            | libc::O_CLOEXEC
            | if last { 0 } else { libc::O_DIRECTORY };
        // Each component is opened relative to a held directory descriptor.
        // Canonical admission may follow aliases; this walk never follows a
        // subsequently swapped symlink, including an intermediate component.
        let fd = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let next = unsafe { File::from_raw_fd(fd) };
        if last {
            if !next.metadata().map_err(|e| e.to_string())?.is_file() {
                return Err("Not a regular file".into());
            }
            return Ok(next);
        }
        directory = next;
    }
    Err("Not a regular file".into())
}
#[cfg(not(unix))]
fn open_regular(_path: &Path) -> Result<File, String> {
    Err("Safe log reads are unavailable on this platform".into())
}

fn read_with_roots(path: &str, roots: &[PathBuf]) -> LogTailSnapshot {
    let unavailable = |state, message: &str| LogTailSnapshot::unavailable(state, path, message);
    let requested = Path::new(path);
    if !requested.is_absolute()
        || requested
            .components()
            .any(|c| matches!(c, Component::ParentDir))
        || path.len() > 8192
    {
        return unavailable(
            "rejected",
            "Expected a concrete absolute path without traversal",
        );
    }
    let canonical = match canonical_allow_missing(requested) {
        Ok(v) => v,
        Err(e) => return unavailable("unavailable", &e),
    };
    if !roots
        .iter()
        .any(|root| canonical.starts_with(root) && canonical != *root)
    {
        return unavailable("rejected", "Path is outside the selected workspace, catalog checkouts, registered worktrees and system temporary roots");
    }
    let display = canonical.to_string_lossy().to_string();
    let unavailable = |state, message: &str| LogTailSnapshot::unavailable(state, &display, message);
    if !canonical.exists() {
        let mut result =
            LogTailSnapshot::unavailable("missing", &display, "Waiting for file to be created");
        result.path = display;
        return result;
    }
    let mut file = match open_regular(&canonical) {
        Ok(v) => v,
        Err(e) => return LogTailSnapshot::unavailable("unavailable", &display, &e),
    };
    let metadata = match file.metadata() {
        Ok(v) => v,
        Err(e) => return unavailable("unavailable", &e.to_string()),
    };
    // Tail-only text cannot certify an obvious binary header. Peek a separately
    // bounded sample; never scan the intervening file or count all its lines.
    let mut header = [0; MAX_LOG_HEADER_BYTES];
    let count = match file.read(&mut header) {
        Ok(count) => count,
        Err(e) => return unavailable("unavailable", &e.to_string()),
    };
    let sample = match std::str::from_utf8(&header[..count]) {
        Ok(text) => text,
        Err(e) if e.error_len().is_none() => {
            std::str::from_utf8(&header[..e.valid_up_to()]).unwrap_or("")
        }
        Err(_) => return unavailable("nontext", "File header is not UTF-8 text"),
    };
    if binary_controls(sample) {
        return unavailable("nontext", "File header contains binary control data");
    }
    let size = metadata.len();
    let mut start = size.saturating_sub(MAX_LOG_TAIL_BYTES);
    if let Err(e) = file.seek(SeekFrom::Start(start)) {
        return unavailable("unavailable", &e.to_string());
    }
    let mut bytes = Vec::with_capacity(MAX_LOG_TAIL_BYTES as usize);
    if let Err(e) = file.take(MAX_LOG_TAIL_BYTES).read_to_end(&mut bytes) {
        return unavailable("unavailable", &e.to_string());
    }
    // A seek into a UTF-8 sequence may omit at most its three continuation bytes.
    if start > 0 {
        let skip = bytes
            .iter()
            .take(3)
            .take_while(|byte| **byte & 0xc0 == 0x80)
            .count();
        bytes.drain(..skip);
        start += skip as u64;
    }
    let text = match std::str::from_utf8(&bytes) {
        Ok(v) => v.to_string(),
        Err(e) if e.error_len().is_none() => match std::str::from_utf8(&bytes[..e.valid_up_to()]) {
            Ok(v) => v.to_string(),
            Err(_) => return unavailable("nontext", "File is not UTF-8 text"),
        },
        Err(_) => return unavailable("nontext", "File is not UTF-8 text"),
    };
    if binary_controls(&text) {
        return unavailable("nontext", "File contains binary control data");
    }
    #[cfg(unix)]
    let version = {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}", metadata.dev(), metadata.ino())
    };
    #[cfg(not(unix))]
    let version = String::new();
    LogTailSnapshot {
        state: "ready".into(),
        path: display,
        text,
        message: None,
        size,
        start,
        version,
        omitted_prefix: start > 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn log_tail_production_roots_bind_workspace_catalog_and_registered_worktrees() {
        use crate::test_support::{env_guard, EnvVarGuard, HomeGuard};
        use crate::workspace_ops::RuntimeWorkspaceRootGuard;
        let _environment = env_guard();
        let fixture = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(fixture.path());
        let workspace = fixture.path().join("workspace");
        let catalog = fixture.path().join("catalog");
        let trees = fixture.path().join("trees");
        fs::create_dir_all(workspace.join("epics")).unwrap();
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        fs::write(workspace.join("AGENTS.md"), "fixture instructions").unwrap();
        fs::write(workspace.join("README.md"), "fixture workspace").unwrap();
        fs::create_dir_all(&catalog).unwrap();
        fs::create_dir_all(&trees).unwrap();
        let workspace = workspace.canonicalize().unwrap();
        let _runtime = RuntimeWorkspaceRootGuard::set(&workspace);
        let _catalog = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", &catalog);
        let _trees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", &trees);
        let checkout = catalog.join("fixture");
        let tree = trees.join("registered");
        let git = |cwd: &Path, args: &[&str]| {
            let result = std::process::Command::new("git")
                .current_dir(cwd)
                .args(args)
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
        };
        git(&catalog, &["init", checkout.to_str().unwrap()]);
        git(
            &checkout,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "--allow-empty",
                "-m",
                "fixture",
            ],
        );
        git(
            &checkout,
            &["worktree", "add", "--detach", tree.to_str().unwrap()],
        );
        let roots = authorized_roots(&workspace).unwrap();
        assert!(roots.contains(&checkout.canonicalize().unwrap()));
        assert!(roots.contains(&tree.canonicalize().unwrap()));
        assert!(!roots.contains(&catalog.canonicalize().unwrap()));
        assert!(!roots.contains(&trees.canonicalize().unwrap()));
        let request = |path: &Path| LogTailRequest {
            workspace: workspace.to_string_lossy().into_owned(),
            path: path.to_string_lossy().into_owned(),
        };
        for root in [&workspace, &checkout, &tree] {
            let path = root.join("text");
            fs::write(&path, "authorized").unwrap();
            assert_eq!(read(request(&path)).unwrap().text, "authorized");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&tree, workspace.join("source-alias")).unwrap();
            assert_eq!(
                read(request(&workspace.join("source-alias/text")))
                    .unwrap()
                    .path,
                tree.canonicalize().unwrap().join("text").to_string_lossy()
            );
        }
        assert_eq!(
            read(request(Path::new("/usr/bin/true"))).unwrap().state,
            "rejected"
        );
        let foreign = LogTailRequest {
            workspace: "/foreign".into(),
            path: workspace.join("text").to_string_lossy().into_owned(),
        };
        assert_eq!(read(foreign).unwrap().state, "rejected");
        let _malformed_temp = EnvVarGuard::set("TMPDIR", fixture.path());
        assert!(
            !authorized_roots(&workspace)
                .unwrap()
                .contains(&fixture.path().canonicalize().unwrap()),
            "An environment variable cannot authorize a broad home/temp parent"
        );
    }
    #[test]
    fn log_tail_bounds_text_and_tracks_replacement() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let path = root.join("odd-extension");
        fs::write(&path, format!("{}日本語", "a".repeat(100_000))).unwrap();
        let snapshot = read_with_roots(path.to_str().unwrap(), std::slice::from_ref(&root));
        assert_eq!(snapshot.state, "ready");
        assert!(snapshot.text.len() <= MAX_LOG_TAIL_BYTES as usize);
        assert!(snapshot.omitted_prefix);
        assert!(snapshot.text.ends_with("日本語"));
        fs::remove_file(&path).unwrap();
        assert_eq!(
            read_with_roots(path.to_str().unwrap(), std::slice::from_ref(&root)).state,
            "missing"
        );
        fs::write(&path, "short\r\nlast").unwrap();
        let replaced = read_with_roots(path.to_str().unwrap(), &[root]);
        assert_eq!(replaced.text, "short\r\nlast");
        assert_eq!(replaced.start, 0);
        fs::write(&path, format!("\0{}", "a".repeat(100_000))).unwrap();
        assert_eq!(
            read_with_roots(
                path.to_str().unwrap(),
                &[path.parent().unwrap().to_path_buf()]
            )
            .state,
            "nontext",
            "An obvious binary header is not hidden by a text-looking tail"
        );
    }
    #[cfg(unix)]
    #[test]
    fn log_tail_rejects_escape_special_binary_and_symlink_swaps() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let secret = outside.path().join("outside");
        fs::write(&secret, "secret").unwrap();
        symlink(&secret, root.join("escape")).unwrap();
        assert_eq!(
            read_with_roots(
                root.join("escape").to_str().unwrap(),
                std::slice::from_ref(&root)
            )
            .state,
            "rejected"
        );
        symlink(&root, root.join("safe")).unwrap();
        fs::write(root.join("text"), "okay").unwrap();
        assert_eq!(
            read_with_roots(
                root.join("safe/text").to_str().unwrap(),
                std::slice::from_ref(&root)
            )
            .text,
            "okay"
        );
        fs::write(root.join("binary"), b"a\0b").unwrap();
        assert_eq!(
            read_with_roots(
                root.join("binary").to_str().unwrap(),
                std::slice::from_ref(&root)
            )
            .state,
            "nontext"
        );
        assert_eq!(
            read_with_roots(
                root.join("safe").to_str().unwrap(),
                std::slice::from_ref(&root)
            )
            .state,
            "rejected"
        );
        let fifo = root.join("fifo");
        let name = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        assert_eq!(
            read_with_roots(fifo.to_str().unwrap(), std::slice::from_ref(&root)).state,
            "unavailable"
        );
        // Production descriptor walk refuses a final or intermediate swapped alias.
        assert!(open_regular(&root.join("safe/text")).is_err());
        assert!(open_regular(&root.join("escape")).is_err());
        assert_eq!(
            read_with_roots(root.join("../outside").to_str().unwrap(), &[root]).state,
            "rejected"
        );
    }
}
