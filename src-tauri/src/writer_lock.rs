use std::fs;
use std::os::fd::{AsRawFd, RawFd};
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, Instant};

const POLL: Duration = Duration::from_millis(20);
pub(crate) const COMMAND_WAIT: Duration = Duration::from_secs(5);
pub(crate) const WORKER_OWNED: &str = "Start or Resume refused: this session or task already has a live or not-yet-reaped Pivan worker. Keep that worker and inspect its session; close it there when safe. If its window was lost, preserve the work and check lifecycle diagnostics instead of launching another worker.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Resource {
    NativeOwner,
    GitMutation,
    Kanban(Duration),
    CreatorOrigin,
    CreatorName,
    Worker,
    StartChannel,
    StartStore,
    SuccessorLedger,
    WorkspaceAdmission,
    StorageAncestor,
    StorageRoot,
    ScanSample,
    ScanCache,
    SessionGrouping,
    SkillCache,
    LocalCiHistory,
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
            Self::Busy(Resource::CreatorOrigin) => Err(
                "task-created origin already active in another session; return to that session".into(),
            ),
            Self::Busy(Resource::CreatorName) => Err("Creator naming lease is busy".into()),
            Self::Busy(Resource::Worker) => Err(WORKER_OWNED.into()),
            Self::Busy(Resource::StartChannel) => {
                Err("Task-start channel lease is held by a live session".into())
            }
            Self::Busy(Resource::StartStore) => Err(
                "Task-start channel store is busy; no session was started. Retry the launch.".into(),
            ),
            Self::Busy(Resource::SuccessorLedger) => Err(
                "Successor ledger is busy; no change was made. Retry, and inspect the chain rather than inferring the other operation's outcome.".into(),
            ),
            Self::Busy(Resource::GitMutation) => {
                Err("Task creation owns Git mutation; retry after it finishes".into())
            }
            Self::Busy(Resource::WorkspaceAdmission) => Err(
                "Workspace maintenance is reclaiming task resources; retry admission shortly".into(),
            ),
            Self::Busy(Resource::StorageAncestor) => {
                Err("Storage deletion ancestor busy before effects".into())
            }
            Self::Busy(Resource::StorageRoot) => Err(
                "Storage root is busy (a scan or another change holds it); nothing was changed. Retry after it finishes.".into(),
            ),
            Self::Busy(Resource::ScanSample) => Err("filesystem-changed".into()),
            Self::Busy(Resource::ScanCache) => Err("cache-writer-busy".into()),
            Self::Busy(Resource::SessionGrouping) => Err("Grouping storage busy".into()),
            Self::Busy(Resource::SkillCache) => Err(
                "Skill cache is busy (another session is preparing it); retry session preparation after the other writer finishes".into(),
            ),
            Self::Busy(Resource::LocalCiHistory) => Err(
                "Local CI history is busy; this record was not written and the monitor result is unchanged".into(),
            ),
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
    let admission = exclusive(&lock, resource, wait)?;
    if let Admission::Busy(resource) = admission {
        return Ok(Admission::Busy(resource));
    }
    Ok(Admission::Held(MutationGuard(lock)))
}

pub(crate) fn exclusive(
    lock: &fs::File,
    resource: Resource,
    wait: Duration,
) -> Result<Admission<()>, String> {
    try_flock(lock, libc::LOCK_EX, resource, wait)
}

pub(crate) fn shared(
    lock: &fs::File,
    resource: Resource,
    wait: Duration,
) -> Result<Admission<()>, String> {
    try_flock(lock, libc::LOCK_SH, resource, wait)
}

fn try_flock(
    lock: &fs::File,
    operation: libc::c_int,
    resource: Resource,
    wait: Duration,
) -> Result<Admission<()>, String> {
    poll(resource, wait, || loop {
        if unsafe { libc::flock(lock.as_raw_fd(), operation | libc::LOCK_NB) } == 0 {
            return Ok(Some(()));
        }
        let error = std::io::Error::last_os_error();
        match error.kind() {
            std::io::ErrorKind::WouldBlock => return Ok(None),
            std::io::ErrorKind::Interrupted => continue,
            _ => return Err(format!("{resource:?} exclusion failed: {error}")),
        }
    })
}

pub(crate) fn exclusive_until_free(lock: &fs::File, resource: Resource) -> Result<(), String> {
    loop {
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX) } == 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::Interrupted {
            return Err(format!("{resource:?} exclusion failed: {error}"));
        }
    }
}

pub(crate) struct InheritedLease(fs::File);

impl InheritedLease {
    pub(crate) fn share(&self) -> Result<Self, String> {
        self.0.try_clone().map(Self).map_err(|e| e.to_string())
    }

    pub(crate) fn names(&self, path: &Path) -> bool {
        match (path.symlink_metadata(), self.0.metadata()) {
            (Ok(named), Ok(held)) => named.is_file() && identity(&named) == identity(&held),
            _ => false,
        }
    }
}

pub(crate) fn inherited_lease(
    file: fs::File,
    resource: Resource,
) -> Result<Admission<InheritedLease>, String> {
    Ok(match exclusive(&file, resource, Duration::ZERO)? {
        Admission::Held(()) => Admission::Held(InheritedLease(file)),
        Admission::Busy(resource) => Admission::Busy(resource),
    })
}

pub(crate) fn keep_across_exec<'a>(
    command: &mut Command,
    leases: impl IntoIterator<Item = &'a InheritedLease>,
) {
    let fds: Vec<RawFd> = leases
        .into_iter()
        .map(|lease| lease.0.as_raw_fd())
        .collect();
    unsafe {
        command.pre_exec(move || {
            for fd in &fds {
                let flags = libc::fcntl(*fd, libc::F_GETFD);
                if flags < 0 || libc::fcntl(*fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
            }
            Ok(())
        });
    }
}

pub(crate) struct FileLease {
    guard: MutationGuard,
    parent: (u64, u64),
}

fn canonical_parent(path: &Path) -> Result<(u64, u64), String> {
    let parent = path.parent().ok_or("Missing lease directory")?;
    let info = parent.symlink_metadata().map_err(|e| e.to_string())?;
    if !info.is_dir() || parent.canonicalize().map_err(|e| e.to_string())? != parent {
        return Err("Noncanonical lease directory".into());
    }
    Ok(identity(&info))
}

impl FileLease {
    pub(crate) fn file(&self) -> &fs::File {
        &self.guard.0
    }

    pub(crate) fn verify(&self, path: &Path) -> Result<(), String> {
        verify_lease(path, self.file(), self.parent)
    }
}

fn verify_lease(path: &Path, file: &fs::File, parent: (u64, u64)) -> Result<(), String> {
    use std::os::unix::fs::MetadataExt;
    let named = path.symlink_metadata().map_err(|e| e.to_string())?;
    let held = file.metadata().map_err(|e| e.to_string())?;
    if !named.is_file()
        || held.nlink() != 1
        || identity(&named) != identity(&held)
        || parent != canonical_parent(path)?
    {
        return Err("Lease target replaced or unsafe".into());
    }
    Ok(())
}

pub(crate) fn file_lease(
    path: &Path,
    resource: Resource,
    options: &mut fs::OpenOptions,
) -> Result<Admission<FileLease>, String> {
    let parent = canonical_parent(path)?;
    let before = match path.symlink_metadata() {
        Ok(info) if info.is_file() => Some(identity(&info)),
        Ok(_) => return Err("Unsafe lease target".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    let file = options
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|e| e.to_string())?;
    let opened = identity(&file.metadata().map_err(|e| e.to_string())?);
    if before.is_some_and(|id| id != opened) {
        return Err("Lease target changed".into());
    }
    verify_lease(path, &file, parent)?;
    let result = exclusive(&file, resource, Duration::ZERO)?;
    verify_lease(path, &file, parent)?;
    Ok(match result {
        Admission::Busy(resource) => Admission::Busy(resource),
        Admission::Held(()) => Admission::Held(FileLease {
            guard: MutationGuard(file),
            parent,
        }),
    })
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
