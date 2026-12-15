use std::fs;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, TryLockError};
use std::time::{Duration, Instant};

pub(super) const LOCK_NAME: &str = "pivan-creation-mutation.lock";
pub(super) const INTERACTIVE_WAIT: Duration = Duration::from_secs(3);
pub(super) const REFUSE: Duration = Duration::ZERO;
const POLL: Duration = Duration::from_millis(20);

pub(super) static GIT_SYNC_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Resource {
    NativeOwner,
    GitMutation,
}

pub(super) enum Admission<G> {
    Held(G),
    Busy(Resource),
}

impl<G> Admission<G> {
    pub(super) fn held(self) -> Result<G, String> {
        match self {
            Self::Held(guard) => Ok(guard),
            Self::Busy(Resource::NativeOwner) => {
                Err("Native Git busy; retry after the current operation finishes".into())
            }
            Self::Busy(Resource::GitMutation) => {
                Err("Task creation owns Git mutation; retry after it finishes".into())
            }
        }
    }
}

fn poll<T>(
    resource: Resource,
    wait: Duration,
    mut attempt: impl FnMut() -> Result<Option<T>, String>,
) -> Result<Admission<T>, String> {
    let deadline = Instant::now() + wait;
    loop {
        if let Some(held) = attempt()? {
            return Ok(Admission::Held(held));
        }
        if Instant::now() >= deadline {
            return Ok(Admission::Busy(resource));
        }
        std::thread::sleep(POLL);
    }
}

pub(super) fn native_owner(wait: Duration) -> Result<Admission<MutexGuard<'static, ()>>, String> {
    poll(Resource::NativeOwner, wait, || {
        match GIT_SYNC_LOCK.try_lock() {
            Ok(guard) => Ok(Some(guard)),
            Err(TryLockError::Poisoned(error)) => Err(format!("Git sync lock error: {error}")),
            Err(TryLockError::WouldBlock) => Ok(None),
        }
    })
}

pub(super) struct MutationGuard(fs::File);

impl Drop for MutationGuard {
    fn drop(&mut self) {
        use std::os::fd::AsRawFd;
        unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
}

fn safe(info: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    info.is_file()
        && info.nlink() == 1
        && info.uid() == unsafe { libc::geteuid() }
        && info.mode() & 0o022 == 0
}

fn identity(info: &fs::Metadata) -> (u64, u64) {
    use std::os::unix::fs::MetadataExt;
    (info.dev(), info.ino())
}

pub(super) fn git_mutation(
    common: &Path,
    anchor: &Path,
    wait: Duration,
) -> Result<Admission<MutationGuard>, String> {
    use std::os::fd::AsRawFd;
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
    let admission = poll(Resource::GitMutation, wait, || {
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            return Ok(Some(()));
        }
        let error = std::io::Error::last_os_error();
        if error.kind() == std::io::ErrorKind::WouldBlock {
            Ok(None)
        } else {
            Err(format!("Creation mutation exclusion failed: {error}"))
        }
    })?;
    if let Admission::Busy(resource) = admission {
        return Ok(Admission::Busy(resource));
    }
    let guard = MutationGuard(lock);
    let held = guard.0.metadata().map_err(|e| e.to_string())?;
    let named = fs::symlink_metadata(&path).map_err(|_| unsafe_lock())?;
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
