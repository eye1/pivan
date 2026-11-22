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

#[cfg(test)]
fn current_process_uid() -> Option<u32> {
    *process_uid_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(all(unix, not(test)))]
fn current_process_uid() -> Option<u32> {
    Some(unsafe { libc::getuid() as u32 })
}

#[cfg(all(not(unix), not(test)))]
fn current_process_uid() -> Option<u32> {
    None
}

#[cfg(test)]
fn current_account_home_dir() -> Option<PathBuf> {
    account_home_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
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

#[cfg(test)]
fn account_home_override_slot() -> &'static Mutex<Option<PathBuf>> {
    static SLOT: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

#[cfg(test)]
fn process_uid_override_slot() -> &'static Mutex<Option<u32>> {
    static SLOT: OnceLock<Mutex<Option<u32>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

#[cfg(test)]
pub(crate) struct AccountHomeOverrideGuard(Option<PathBuf>);

#[cfg(test)]
pub(crate) fn set_account_home_override(home: Option<PathBuf>) -> AccountHomeOverrideGuard {
    let mut slot = account_home_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let previous = slot.clone();
    *slot = home;
    AccountHomeOverrideGuard(previous)
}

#[cfg(test)]
impl Drop for AccountHomeOverrideGuard {
    fn drop(&mut self) {
        *account_home_override_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = self.0.take();
    }
}

#[cfg(test)]
pub(crate) struct ProcessUidOverrideGuard(Option<u32>);

#[cfg(test)]
pub(crate) fn set_process_uid_override(uid: Option<u32>) -> ProcessUidOverrideGuard {
    let mut slot = process_uid_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let previous = *slot;
    *slot = uid;
    ProcessUidOverrideGuard(previous)
}

#[cfg(test)]
impl Drop for ProcessUidOverrideGuard {
    fn drop(&mut self) {
        *process_uid_override_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = self.0.take();
    }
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
mod tests {
    use super::*;
    use crate::test_support::{env_guard, EnvVarGuard};

    #[test]
    fn missing_home_uses_account_home_and_unknown_home_stays_unresolved() {
        let _environment = env_guard();
        let _home = EnvVarGuard::set("HOME", "");
        let account = tempfile::tempdir().unwrap();
        let account_override = set_account_home_override(Some(account.path().to_path_buf()));
        assert_eq!(
            pivan_app_support_dir(),
            Some(account.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR))
        );
        drop(account_override);
        assert_eq!(pivan_app_support_dir(), None);
        assert_eq!(pivan_repositories_root(), None);
        assert_eq!(pivan_worktrees_root(), None);
    }

    #[test]
    fn explicit_roots_do_not_require_a_home() {
        let _environment = env_guard();
        let _home = EnvVarGuard::set("HOME", "");
        let _repositories = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", "/fixture/repositories");
        let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", "/fixture/worktrees");
        assert_eq!(
            pivan_repositories_root(),
            Some(PathBuf::from("/fixture/repositories"))
        );
        assert_eq!(
            pivan_worktrees_root(),
            Some(PathBuf::from("/fixture/worktrees"))
        );
    }
}
