use super::*;
use std::cell::OnceCell;
use std::path::Component;

thread_local! {
    pub(super) static PROTECTED_HOME_OVERRIDE: OnceCell<PathBuf> = const { OnceCell::new() };
    static DISPOSABLE_HOME: std::io::Result<tempfile::TempDir> = tempfile::tempdir();
}

pub(super) fn protected_account_home() -> Option<&'static Path> {
    static HOME: OnceLock<Option<PathBuf>> = OnceLock::new();
    HOME.get_or_init(account_record_home_dir).as_deref()
}

pub(super) fn outside_protected_support(path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return false;
    }
    let outside = |home: &Path| !path.starts_with(home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR));
    protected_account_home().is_some_and(outside)
        && PROTECTED_HOME_OVERRIDE.with(|slot| slot.get().is_none_or(|home| outside(home)))
}

pub(super) fn isolate_app_support_home(home: PathBuf) -> Option<PathBuf> {
    if outside_protected_support(&home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR)) {
        return Some(home);
    }
    disposable_home().ok()
}

fn disposable_home() -> std::io::Result<PathBuf> {
    DISPOSABLE_HOME.with(|home| match home {
        Ok(home) => Ok(home.path().to_path_buf()),
        Err(error) => Err(std::io::Error::other(error.to_string())),
    })
}

pub(super) fn process_is_non_root() -> bool {
    process_uid_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .is_some_and(|uid| uid != 0)
}

pub(super) fn current_account_home_dir() -> Option<PathBuf> {
    account_home_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

pub(crate) fn test_runtime_support_dir() -> std::io::Result<PathBuf> {
    if let Some(dir) = current_account_home_dir()
        .map(|home| home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR))
        .filter(|dir| outside_protected_support(dir))
    {
        return Ok(dir);
    }
    disposable_home().map(|home| home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR))
}

fn account_home_override_slot() -> &'static Mutex<Option<PathBuf>> {
    static SLOT: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn process_uid_override_slot() -> &'static Mutex<Option<u32>> {
    static SLOT: OnceLock<Mutex<Option<u32>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

pub(crate) struct AccountHomeOverrideGuard(Option<PathBuf>);

pub(crate) fn set_account_home_override(home: Option<PathBuf>) -> AccountHomeOverrideGuard {
    let mut slot = account_home_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let previous = slot.clone();
    *slot = home;
    AccountHomeOverrideGuard(previous)
}

impl Drop for AccountHomeOverrideGuard {
    fn drop(&mut self) {
        *account_home_override_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = self.0.take();
    }
}

pub(crate) struct ProcessUidOverrideGuard(Option<u32>);

pub(crate) fn set_process_uid_override(uid: Option<u32>) -> ProcessUidOverrideGuard {
    let mut slot = process_uid_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let previous = *slot;
    *slot = uid;
    ProcessUidOverrideGuard(previous)
}

impl Drop for ProcessUidOverrideGuard {
    fn drop(&mut self) {
        *process_uid_override_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = self.0.take();
    }
}
