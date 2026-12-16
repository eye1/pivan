use std::fs;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, TryLockError};
use std::time::Duration;
#[cfg(test)]
use std::time::Instant;

pub(super) const LOCK_NAME: &str = "pivan-creation-mutation.lock";
pub(super) const INTERACTIVE_WAIT: Duration = Duration::from_secs(3);
pub(super) const REFUSE: Duration = Duration::ZERO;
use crate::writer_lock::{acquire, identity, poll};
pub(super) use crate::writer_lock::{Admission, MutationGuard, Resource};

pub(super) static GIT_SYNC_LOCK: Mutex<()> = Mutex::new(());

pub(super) fn native_owner(wait: Duration) -> Result<Admission<MutexGuard<'static, ()>>, String> {
    poll(Resource::NativeOwner, wait, || {
        match GIT_SYNC_LOCK.try_lock() {
            Ok(guard) => Ok(Some(guard)),
            Err(TryLockError::Poisoned(error)) => Err(format!("Git sync lock error: {error}")),
            Err(TryLockError::WouldBlock) => Ok(None),
        }
    })
}

fn safe(info: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    info.is_file()
        && info.nlink() == 1
        && info.uid() == unsafe { libc::geteuid() }
        && info.mode() & 0o022 == 0
}

pub(super) fn git_mutation(
    common: &Path,
    anchor: &Path,
    wait: Duration,
) -> Result<Admission<MutationGuard>, String> {
    use std::os::unix::fs::OpenOptionsExt;
    let unsafe_lock = || "Creation mutation workspace/lock identity changed".to_string();
    let before = fs::metadata(anchor).map_err(|e| e.to_string())?;
    let parent = fs::symlink_metadata(common).map_err(|e| e.to_string())?;
    let path = common.join(LOCK_NAME);
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .mode(0o600)
        .open(&path)
        .map_err(|e| format!("Creation mutation exclusion unavailable: {e}"))?;
    if !safe(&lock.metadata().map_err(|e| e.to_string())?) {
        return Err(unsafe_lock());
    }
    let guard = match acquire(lock, Resource::GitMutation, wait)? {
        Admission::Held(guard) => guard,
        Admission::Busy(resource) => return Ok(Admission::Busy(resource)),
    };
    let held = guard.0.metadata().map_err(|e| e.to_string())?;
    let named = fs::symlink_metadata(&path).map_err(|_e| unsafe_lock())?;
    let after = fs::metadata(anchor).map_err(|e| e.to_string())?;
    let current = fs::symlink_metadata(common).map_err(|e| e.to_string())?;
    if !safe(&held)
        || identity(&held) != identity(&named)
        || identity(&before) != identity(&after)
        || identity(&parent) != identity(&current)
    {
        return Err(unsafe_lock());
    }
    Ok(Admission::Held(guard))
}

#[cfg(test)]
mod tests;
