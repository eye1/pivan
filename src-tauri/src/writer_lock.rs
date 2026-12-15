use std::fs;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::time::{Duration, Instant};

const POLL: Duration = Duration::from_millis(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Resource {
    NativeOwner,
    GitMutation,
    Kanban(Duration),
}

pub(crate) enum Admission<G> {
    Held(G),
    Busy(Resource),
}

impl<G> Admission<G> {
    pub(crate) fn held(self) -> Result<G, String> {
        match self {
            Self::Held(guard) => Ok(guard),
            Self::Busy(Resource::NativeOwner) => {
                Err("Native Git busy; retry after the current operation finishes".into())
            }
            Self::Busy(Resource::Kanban(_)) => Err(
                "Kanban is busy (another writer holds it); no change was made. Inspect the card and retry.".into(),
            ),
            Self::Busy(Resource::GitMutation) => {
                Err("Task creation owns Git mutation; retry after it finishes".into())
            }
        }
    }
}

pub(crate) fn poll<T>(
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
        std::thread::sleep(POLL.min(deadline.saturating_duration_since(Instant::now())));
    }
}

pub(crate) struct MutationGuard(pub(crate) fs::File);

impl Drop for MutationGuard {
    fn drop(&mut self) {
        use std::os::fd::AsRawFd;
        unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
}

pub(crate) fn identity(info: &fs::Metadata) -> (u64, u64) {
    use std::os::unix::fs::MetadataExt;
    (info.dev(), info.ino())
}

pub(crate) fn acquire(
    lock: fs::File,
    resource: Resource,
    wait: Duration,
) -> Result<Admission<MutationGuard>, String> {
    use std::os::fd::AsRawFd;
    let admission = poll(resource, wait, || {
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            return Ok(Some(()));
        }
        let error = std::io::Error::last_os_error();
        if error.kind() == std::io::ErrorKind::WouldBlock {
            Ok(None)
        } else {
            Err(format!("{resource:?} exclusion failed: {error}"))
        }
    })?;
    if let Admission::Busy(resource) = admission {
        return Ok(Admission::Busy(resource));
    }
    Ok(Admission::Held(MutationGuard(lock)))
}

pub(crate) fn kanban(path: &Path, wait: Duration) -> Result<Admission<MutationGuard>, String> {
    let inspect = || -> Result<_, String> {
        let named = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
        if !named.is_dir() || path.canonicalize().map_err(|e| e.to_string())? != path {
            return Err("Kanban writer directory is not canonical".into());
        }
        Ok(identity(&named))
    };
    let before = inspect()?;
    let file = fs::File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(path)
        .map_err(|e| e.to_string())?;
    let opened = identity(&file.metadata().map_err(|e| e.to_string())?);
    let result = acquire(file, Resource::Kanban(wait), wait)?;
    if opened != before || inspect()? != opened {
        return Err("Kanban writer directory changed".into());
    }
    Ok(result)
}
