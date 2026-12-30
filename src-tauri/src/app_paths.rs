use std::env;
#[cfg(unix)]
use std::ffi::CStr;
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::sync::{Mutex, OnceLock};

pub(crate) const PIVAN_APP_SUPPORT_RELATIVE_DIR: &str = "Library/Application Support/com.pivan.app";
const PIVAN_REPOSITORIES_DIR_NAME: &str = "repositories";
pub(crate) const PIVAN_WORKTREES_DIR_NAME: &str = "worktrees";

pub(crate) fn pivan_app_support_dir() -> Option<PathBuf> {
    pivan_app_support_home_dir().map(|home| home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR))
}

pub(crate) fn pivan_app_support_home_dir() -> Option<PathBuf> {
    let home = match env_home_dir() {
        Some(home) if !should_ignore_home_env_for_app_support(&home) => Some(home),
        env_home => current_account_home_dir().or(env_home),
    };
    #[cfg(test)]
    let home = home.and_then(test_support::isolate_app_support_home);
    home
}

fn env_home_dir() -> Option<PathBuf> {
    env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
}

fn should_ignore_home_env_for_app_support(home: &Path) -> bool {
    home == Path::new("/var/root") && process_is_non_root()
}

#[cfg(all(unix, not(test)))]
fn process_is_non_root() -> bool {
    unsafe { libc::getuid() != 0 }
}

#[cfg(all(not(unix), not(test)))]
fn process_is_non_root() -> bool {
    false
}

#[cfg(not(test))]
use self::account_record_home_dir as current_account_home_dir;

#[cfg(unix)]
fn account_record_home_dir() -> Option<PathBuf> {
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

#[cfg(not(unix))]
fn account_record_home_dir() -> Option<PathBuf> {
    None
}

fn configured_root(key: &str) -> Option<PathBuf> {
    let root = env::var_os(key)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)?;
    #[cfg(test)]
    if !test_support::outside_protected_support(&root) {
        return None;
    }
    Some(root)
}

pub(crate) fn pivan_repositories_root() -> Option<PathBuf> {
    configured_root("PIVAN_REPOSITORIES_ROOT")
        .or_else(|| pivan_app_support_dir().map(|dir| dir.join(PIVAN_REPOSITORIES_DIR_NAME)))
}

pub(crate) fn pivan_worktrees_root() -> Option<PathBuf> {
    configured_root("PIVAN_WORKTREE_ROOT")
        .or_else(|| pivan_app_support_dir().map(|dir| dir.join(PIVAN_WORKTREES_DIR_NAME)))
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::{current_account_home_dir, process_is_non_root};
#[cfg(test)]
pub(crate) use test_support::{
    set_account_home_override, set_process_uid_override, test_runtime_support_dir,
};
