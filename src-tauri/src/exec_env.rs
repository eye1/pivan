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
mod tests;
