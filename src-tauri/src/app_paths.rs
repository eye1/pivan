//! Shared app-owned path resolution; capability policy stays with callers.
use std::env;
#[cfg(all(unix, not(test)))]
use std::ffi::CStr;
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::sync::{Mutex, OnceLock};

pub(crate) const PIVAN_APP_SUPPORT_RELATIVE_DIR: &str = "Library/Application Support/com.pivan.app";
const PIVAN_REPOSITORIES_DIR_NAME: &str = "repositories";
pub(crate) const PIVAN_WORKTREES_DIR_NAME: &str = "worktrees";

/// App-owned support directory, or `None` when the current user's home cannot
/// be resolved.
pub(crate) fn pivan_app_support_dir() -> Option<PathBuf> {
    pivan_app_support_home_dir().map(|home| home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR))
}

pub(crate) fn pivan_app_support_home_dir() -> Option<PathBuf> {
    let env_home = env_home_dir();
    if let Some(home) = env_home.as_ref() {
        if !should_ignore_home_env_for_app_support(home) {
            return Some(home.clone());
        }
    }
    current_account_home_dir().or(env_home)
}

fn env_home_dir() -> Option<PathBuf> {
    env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
}

fn should_ignore_home_env_for_app_support(home: &Path) -> bool {
    home == Path::new("/var/root") && current_process_uid().is_some_and(|uid| uid != 0)
}

#[cfg(all(unix, not(test)))]
fn current_process_uid() -> Option<u32> {
    Some(unsafe { libc::getuid() as u32 })
}

#[cfg(all(not(unix), not(test)))]
fn current_process_uid() -> Option<u32> {
    None
}

#[cfg(all(unix, not(test)))]
fn current_account_home_dir() -> Option<PathBuf> {
    unsafe {
        let passwd = libc::getpwuid(libc::getuid());
        if passwd.is_null() || (*passwd).pw_dir.is_null() {
            return None;
        }
        let home = CStr::from_ptr((*passwd).pw_dir);
        if home.to_bytes().is_empty() {
            None
        } else {
            Some(PathBuf::from(home.to_string_lossy().into_owned()))
        }
    }
}

#[cfg(all(not(unix), not(test)))]
fn current_account_home_dir() -> Option<PathBuf> {
    None
}

pub(crate) fn pivan_repositories_root() -> Option<PathBuf> {
    if let Some(root) = env::var_os("PIVAN_REPOSITORIES_ROOT").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(root));
    }
    pivan_app_support_dir().map(|dir| dir.join(PIVAN_REPOSITORIES_DIR_NAME))
}

pub(crate) fn pivan_worktrees_root() -> Option<PathBuf> {
    if let Some(root) = env::var_os("PIVAN_WORKTREE_ROOT").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(root));
    }
    pivan_app_support_dir().map(|dir| dir.join(PIVAN_WORKTREES_DIR_NAME))
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::{current_account_home_dir, current_process_uid};
#[cfg(test)]
pub(crate) use test_support::{set_account_home_override, set_process_uid_override};
