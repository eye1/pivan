use std::collections::HashSet;
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ExecResolution {
    InPath(String),
    KnownLocation(String),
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

pub(crate) fn resolved_path(name: &str) -> Option<String> {
    resolve_executable(name).path().map(str::to_string)
}

pub(crate) fn augmented_path() -> String {
    let mut sources = startup_path_sources();
    if let Some(login) = login_shell_path() {
        sources.push(login);
    }
    merge_paths(&sources)
}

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

fn known_bin_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();

    if let Ok(home) = env::var("HOME") {
        let home = PathBuf::from(home);
        dirs.extend(nvm_bin_dirs(&home));
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join("bin"));
        dirs.push(home.join(".npm-global/bin"));
        dirs.push(home.join(".npm-packages/bin"));
    }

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
    versions.sort();
    versions.reverse();
    versions.into_iter().map(|path| path.join("bin")).collect()
}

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

fn is_executable_file(path: &Path) -> bool {
    std::fs::metadata(path)
        .map(|meta| meta.is_file())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests;
