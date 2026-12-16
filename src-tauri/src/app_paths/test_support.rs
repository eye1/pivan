use super::*;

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
    if let Some(home) = current_account_home_dir() {
        return Ok(home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR));
    }
    thread_local! {
        static SUPPORT: std::io::Result<tempfile::TempDir> = tempfile::tempdir();
    }
    SUPPORT.with(|support| match support {
        Ok(directory) => Ok(directory.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR)),
        Err(error) => Err(std::io::Error::other(error.to_string())),
    })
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
