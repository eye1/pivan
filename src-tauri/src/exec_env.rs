//! Shared executable resolution and PATH augmentation.
//!
//! A macOS app launched from Finder/launchd inherits a deliberately limited
//! `PATH` (roughly `/usr/bin:/bin:/usr/sbin:/sbin`). That PATH does not include
//! Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`), npm global bins, or nvm
//! node version bins — so tools the operator installed in a terminal (`pi`,
//! `gh`, …) appear "missing" to Pivan even though `which pi` works in a
//! normal shell.
//!
//! This module centralizes executable lookup for both automatic startup checks
//! and explicit runtime launches. Automatic checks use the prompt-safe path
//! builder so startup never evaluates shell profile code merely to connect a
//! workspace, while explicit runtime launches can still opt into the richer
//! login-shell PATH when spawning operator-requested tooling.

use std::collections::HashSet;
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// Where an executable was found, and whether the app's inherited PATH could
/// see it. `KnownLocation` means Pivan had to look beyond the limited launch
/// PATH (Homebrew/npm/nvm/login-shell) to find it — i.e. it is installed but
/// not visible to the app environment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ExecResolution {
    /// Resolvable via the PATH the app actually inherited at launch.
    InPath(String),
    /// Only resolvable via augmented known install locations.
    KnownLocation(String),
    /// Not found anywhere Pivan knows to look.
    NotFound,
}

impl ExecResolution {
    pub(crate) fn path(&self) -> Option<&str> {
        match self {
            ExecResolution::InPath(path) | ExecResolution::KnownLocation(path) => Some(path),
            ExecResolution::NotFound => None,
        }
    }
}

/// Resolve an executable by name (or absolute/relative path), preferring the
/// app's inherited PATH and falling back to known install locations.
pub(crate) fn resolve_executable(name: &str) -> ExecResolution {
    if matches!(name, "git" | "gh") {
        return crate::managed_git_tools::select(name)
            .map(|selected| {
                if env::var("PATH")
                    .unwrap_or_default()
                    .split(':')
                    .any(|directory| Path::new(directory).join(name) == Path::new(&selected.path))
                {
                    ExecResolution::InPath(selected.path)
                } else {
                    ExecResolution::KnownLocation(selected.path)
                }
            })
            .unwrap_or(ExecResolution::NotFound);
    }
    // Caller passed an explicit path rather than a bare program name.
    if name.contains('/') {
        return if is_executable_file(Path::new(name)) {
            ExecResolution::InPath(name.to_string())
        } else {
            ExecResolution::NotFound
        };
    }

    if let Ok(current) = env::var("PATH") {
        if let Some(hit) = find_in_dirs(name, current.split(':')) {
            return ExecResolution::InPath(hit);
        }
    }

    let known = known_bin_dirs()
        .into_iter()
        .map(|dir| dir.display().to_string())
        .collect::<Vec<_>>();
    if let Some(hit) = find_in_dirs(name, known.iter().map(String::as_str)) {
        return ExecResolution::KnownLocation(hit);
    }

    ExecResolution::NotFound
}

/// Convenience: return the resolved absolute path if the executable exists.
pub(crate) fn resolved_path(name: &str) -> Option<String> {
    resolve_executable(name).path().map(str::to_string)
}

/// A `PATH` value that augments the app's limited launch environment with the
/// login-shell PATH and known Homebrew/npm/nvm/local install directories. Use
/// this only for explicit operator/runtime actions where evaluating shell
/// profile code is an acceptable compatibility tradeoff.
pub(crate) fn augmented_path() -> String {
    let mut sources = startup_path_sources();
    if let Some(login) = login_shell_path() {
        sources.push(login);
    }
    merge_paths(&sources)
}

/// Prompt-safe `PATH` for automatic startup and readiness probes. It preserves
/// the inherited app environment plus known install directories, but never runs
/// the operator's login shell or profile scripts while connecting a workspace.
pub(crate) fn startup_safe_augmented_path() -> String {
    merge_paths(&startup_path_sources())
}

fn startup_path_sources() -> Vec<String> {
    let mut sources: Vec<String> = Vec::new();
    if let Ok(current) = env::var("PATH") {
        sources.push(current);
    }
    let known = known_bin_dirs()
        .into_iter()
        .map(|dir| dir.display().to_string())
        .collect::<Vec<_>>()
        .join(":");
    if !known.is_empty() {
        sources.push(known);
    }
    sources
}

/// Known directories where Homebrew, npm global installs, nvm node versions,
/// and user-local binaries commonly live. Only existing directories are
/// returned. User/nvm locations are ordered before system Homebrew so a
/// user-scoped install wins, matching prior resolver behavior.
fn known_bin_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();

    if let Ok(home) = env::var("HOME") {
        let home = PathBuf::from(home);
        // nvm node version bins, newest first.
        dirs.extend(nvm_bin_dirs(&home));
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join("bin"));
        // Common custom npm global prefixes.
        dirs.push(home.join(".npm-global/bin"));
        dirs.push(home.join(".npm-packages/bin"));
    }

    // Homebrew (Apple Silicon + Intel) and standard local installs.
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/opt/homebrew/sbin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    dirs.push(PathBuf::from("/usr/local/sbin"));

    dirs.into_iter().filter(|dir| dir.is_dir()).collect()
}

fn nvm_bin_dirs(home: &Path) -> Vec<PathBuf> {
    let root = home.join(".nvm/versions/node");
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut versions: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect();
    // Lexical sort then reverse approximates newest-first for vN.N.N dirs and
    // matches the prior resolver ordering used by Pivan.
    versions.sort();
    versions.reverse();
    versions.into_iter().map(|path| path.join("bin")).collect()
}

/// Best-effort, bounded query of the operator's login-shell PATH. This is the
/// only place we evaluate shell profile code, and it is run non-interactively
/// (`-lc`), with stdin disabled and a hard timeout, so a slow or hanging
/// profile cannot block setup. Known directories above cover the common cases
/// even when this returns `None`.
fn login_shell_path() -> Option<String> {
    static CACHE: OnceLock<Option<String>> = OnceLock::new();
    CACHE.get_or_init(query_login_shell_path).clone()
}

fn query_login_shell_path() -> Option<String> {
    let shell = env::var("SHELL")
        .ok()
        .filter(|value| !value.trim().is_empty())?;
    let mut child = Command::new(&shell)
        .args(["-lc", "printf %s \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let timeout = Duration::from_secs(3);
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                break;
            }
            Ok(None) if start.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(25));
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }

    let output = child.wait_with_output().ok()?;
    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if path.is_empty() {
        None
    } else {
        Some(path)
    }
}

/// Merge several `PATH`-style strings into one, preserving first-seen order and
/// dropping empty/duplicate entries.
fn merge_paths(sources: &[String]) -> String {
    let mut seen: HashSet<&str> = HashSet::new();
    let mut ordered: Vec<&str> = Vec::new();
    for source in sources {
        for part in source.split(':') {
            if part.is_empty() {
                continue;
            }
            if seen.insert(part) {
                ordered.push(part);
            }
        }
    }
    ordered.join(":")
}

fn find_in_dirs<'a>(name: &str, dirs: impl Iterator<Item = &'a str>) -> Option<String> {
    for dir in dirs {
        if dir.is_empty() {
            continue;
        }
        let candidate = Path::new(dir).join(name);
        if is_executable_file(&candidate) {
            return Some(candidate.display().to_string());
        }
    }
    None
}

/// A regular file we treat as a runnable candidate. Matches the prior resolver
/// behavior (existence is enough); the executable bit is not required because
/// some installs and test fixtures lack it.
fn is_executable_file(path: &Path) -> bool {
    std::fs::metadata(path)
        .map(|meta| meta.is_file())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{env_guard, HomeGuard};
    use std::fs;
    use tempfile::tempdir;

    struct PathGuard(Option<std::ffi::OsString>);
    impl PathGuard {
        fn set(value: &str) -> Self {
            let previous = env::var_os("PATH");
            env::set_var("PATH", value);
            Self(previous)
        }
    }
    impl Drop for PathGuard {
        fn drop(&mut self) {
            match &self.0 {
                Some(previous) => env::set_var("PATH", previous),
                None => env::remove_var("PATH"),
            }
        }
    }

    fn touch_exec(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "#!/bin/sh\nexit 0\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(path).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(path, perms).unwrap();
        }
    }

    #[test]
    fn merge_paths_dedupes_and_preserves_order() {
        let merged = merge_paths(&[
            "/usr/bin:/bin".to_string(),
            "/opt/homebrew/bin:/usr/bin".to_string(),
            String::new(),
            "/opt/homebrew/bin".to_string(),
        ]);
        assert_eq!(merged, "/usr/bin:/bin:/opt/homebrew/bin");
    }

    #[test]
    fn startup_safe_augmented_path_does_not_query_login_shell() {
        let _env = env_guard();
        let home = tempdir().unwrap();
        let _home = HomeGuard::set(home.path());
        let _path = PathGuard::set("/usr/bin:/bin");
        let shell_dir = tempdir().unwrap();
        let shell_path = shell_dir.path().join("login-shell");
        let marker_path = shell_dir.path().join("queried-marker");
        fs::write(
            &shell_path,
            format!(
                "#!/bin/sh\nprintf touched > \"{}\"\nprintf %s /shell-only/bin\n",
                marker_path.display()
            ),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&shell_path).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&shell_path, perms).unwrap();
        }
        env::set_var("SHELL", &shell_path);

        let safe = startup_safe_augmented_path();

        assert!(safe.starts_with("/usr/bin:/bin"));
        assert!(!safe.contains("/shell-only/bin"));
        assert!(
            !marker_path.exists(),
            "startup path must not run login shell"
        );
    }

    #[test]
    fn resolve_prefers_inherited_path() {
        let _env = env_guard();
        let dir = tempdir().unwrap();
        touch_exec(&dir.path().join("gadget"));
        let _path = PathGuard::set(&format!("{}:/usr/bin:/bin", dir.path().display()));

        match resolve_executable("gadget") {
            ExecResolution::InPath(path) => {
                assert_eq!(path, dir.path().join("gadget").to_string_lossy());
            }
            other => panic!("expected InPath, got {other:?}"),
        }
    }

    #[test]
    fn resolve_falls_back_to_known_nvm_location() {
        let _env = env_guard();
        let home = tempdir().unwrap();
        let _home = HomeGuard::set(home.path());
        let _path = PathGuard::set("/usr/bin:/bin");
        touch_exec(&home.path().join(".nvm/versions/node/v20.0.0/bin/widget"));
        touch_exec(&home.path().join(".nvm/versions/node/v22.0.0/bin/widget"));

        match resolve_executable("widget") {
            ExecResolution::KnownLocation(path) => {
                assert_eq!(
                    path,
                    home.path()
                        .join(".nvm/versions/node/v22.0.0/bin/widget")
                        .to_string_lossy()
                );
            }
            other => panic!("expected KnownLocation, got {other:?}"),
        }
    }

    #[test]
    fn resolve_reports_not_found_for_unknown_binary() {
        let _env = env_guard();
        let home = tempdir().unwrap();
        let _home = HomeGuard::set(home.path());
        let _path = PathGuard::set("/usr/bin:/bin");

        assert_eq!(
            resolve_executable("pivan-nonexistent-binary-xyz"),
            ExecResolution::NotFound
        );
    }

    #[test]
    fn resolve_accepts_absolute_path() {
        let _env = env_guard();
        let dir = tempdir().unwrap();
        let exe = dir.path().join("tool");
        touch_exec(&exe);

        assert_eq!(
            resolve_executable(&exe.to_string_lossy()),
            ExecResolution::InPath(exe.to_string_lossy().to_string())
        );
        assert_eq!(
            resolve_executable("/no/such/tool"),
            ExecResolution::NotFound
        );
    }
}
