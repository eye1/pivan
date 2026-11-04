//! A hint source for one private origin, not a receipt reader or effect owner.
//! macOS watches only the directory vnode: no ancestor or implicit recursive scan.
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Identity {
    #[cfg(unix)]
    device: u64,
    #[cfg(unix)]
    inode: u64,
}

pub(super) fn identity(path: &Path) -> Result<Identity, String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| "publication directory unavailable")?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("publication directory replaced".into());
    }
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Ok(Identity {
        #[cfg(unix)]
        device: metadata.dev(),
        #[cfg(unix)]
        inode: metadata.ino(),
    })
}

type Inventory = BTreeMap<PathBuf, (u64, Option<std::time::SystemTime>)>;
fn inventory(directory: &Path) -> Result<Inventory, String> {
    let mut inventory = Inventory::new();
    let entries = fs::read_dir(directory).map_err(|_| "publication directory unavailable")?;
    for (index, entry) in entries.enumerate() {
        if index >= 512 {
            return Err("publication notification capacity exceeded".into());
        }
        let entry = entry.map_err(|_| "publication inventory unavailable")?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        // Immutable producer inputs and result progression only. Ack/config/temp
        // writes must not become a self-sustaining reconciliation loop.
        if !name.ends_with(".json")
            || name.ends_with("capability.json")
            || !["receipt-", "pending-", "ready-", "outcome-"]
                .iter()
                .any(|prefix| name.starts_with(prefix))
        {
            continue;
        }
        let metadata =
            fs::symlink_metadata(entry.path()).map_err(|_| "publication inventory unavailable")?;
        inventory.insert(entry.path(), (metadata.len(), metadata.modified().ok()));
    }
    Ok(inventory)
}

pub(super) struct Notification {
    _inventory_reads: Arc<std::sync::atomic::AtomicUsize>,
    active: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}
impl Notification {
    pub(super) fn start(
        directory: PathBuf,
        expected: Identity,
        sink: impl Fn(bool) + Send + 'static,
    ) -> Result<Self, String> {
        if identity(&directory)? != expected {
            return Err("publication directory replaced".into());
        }
        let mut native = Native::new(&directory)?;
        // Watch before inventory; caller reconciles authoritatively after this barrier.
        let mut previous = inventory(&directory)?;
        let active = Arc::new(AtomicBool::new(true));
        let running = active.clone();
        let inventory_reads = Arc::new(std::sync::atomic::AtomicUsize::new(1));
        let reads = inventory_reads.clone();
        let thread = thread::Builder::new()
            .name("pivan-publication-hints".into())
            .spawn(move || {
                while running.load(Ordering::Acquire) {
                    match native.changed() {
                        Ok(false) => continue,
                        Ok(true) => {}
                        Err(_) => {
                            if running.swap(false, Ordering::AcqRel) {
                                sink(false);
                            }
                            break;
                        }
                    }
                    // One bounded coalescing window; no periodic directory/receipt IO.
                    thread::sleep(Duration::from_millis(25));
                    if !running.load(Ordering::Acquire) {
                        break;
                    }
                    let next = (|| {
                        if identity(&directory)? != expected {
                            return Err("publication directory replaced".into());
                        }
                        reads.fetch_add(1, Ordering::Relaxed);
                        inventory(&directory)
                    })();
                    match next {
                        Ok(next) => {
                            if next != previous {
                                previous = next;
                                sink(true);
                            }
                        }
                        Err(_) => {
                            running.store(false, Ordering::Release);
                            sink(false);
                            break;
                        }
                    }
                }
                running.store(false, Ordering::Release);
            })
            .map_err(|_| "publication notification thread unavailable")?;
        Ok(Self {
            active,
            thread: Some(thread),
            _inventory_reads: inventory_reads,
        })
    }
    pub(super) fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }
}
impl Drop for Notification {
    fn drop(&mut self) {
        self.active.store(false, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(target_os = "macos")]
struct Native {
    queue: std::os::fd::OwnedFd,
    _directory: fs::File,
}
#[cfg(target_os = "macos")]
impl Native {
    fn new(path: &Path) -> Result<Self, String> {
        use std::os::{
            fd::{AsRawFd, FromRawFd},
            unix::fs::OpenOptionsExt,
        };
        let directory = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_EVTONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(path)
            .map_err(|_| "publication vnode unavailable")?;
        // SAFETY: fresh descriptor, owned once; initialized change has no pointer data.
        let fd = unsafe { libc::kqueue() };
        if fd < 0 {
            return Err("publication event queue unavailable".into());
        }
        let queue = unsafe { std::os::fd::OwnedFd::from_raw_fd(fd) };
        let mut change: libc::kevent = unsafe { std::mem::zeroed() };
        change.ident = directory.as_raw_fd() as libc::uintptr_t;
        change.filter = libc::EVFILT_VNODE;
        change.flags = libc::EV_ADD | libc::EV_CLEAR;
        change.fflags = libc::NOTE_WRITE
            | libc::NOTE_EXTEND
            | libc::NOTE_RENAME
            | libc::NOTE_DELETE
            | libc::NOTE_REVOKE;
        if unsafe {
            libc::kevent(
                queue.as_raw_fd(),
                &change,
                1,
                std::ptr::null_mut(),
                0,
                std::ptr::null(),
            )
        } < 0
        {
            return Err("publication vnode registration failed".into());
        }
        Ok(Self {
            queue,
            _directory: directory,
        })
    }
    fn changed(&mut self) -> Result<bool, String> {
        use std::os::fd::AsRawFd;
        let mut event: libc::kevent = unsafe { std::mem::zeroed() };
        let timeout = libc::timespec {
            tv_sec: 0,
            tv_nsec: 250_000_000,
        };
        // SAFETY: valid owned queue and initialized output/timeout values.
        let count = unsafe {
            libc::kevent(
                self.queue.as_raw_fd(),
                std::ptr::null(),
                0,
                &mut event,
                1,
                &timeout,
            )
        };
        if count < 0
            || (count > 0
                && (event.flags & libc::EV_ERROR != 0
                    || event.fflags & (libc::NOTE_RENAME | libc::NOTE_DELETE | libc::NOTE_REVOKE)
                        != 0))
        {
            return Err("publication notification unavailable".into());
        }
        Ok(count > 0)
    }
}

#[cfg(not(target_os = "macos"))]
struct Native {
    _watcher: notify::RecommendedWatcher,
    events: std::sync::mpsc::Receiver<notify::Result<notify::Event>>,
}
#[cfg(not(target_os = "macos"))]
impl Native {
    fn new(path: &Path) -> Result<Self, String> {
        use notify::Watcher;
        let (send, events) = std::sync::mpsc::sync_channel(1);
        let mut watcher = notify::recommended_watcher(move |event| {
            let _ = send.try_send(event);
        })
        .map_err(|_| "publication notification unavailable")?;
        watcher
            .watch(path, notify::RecursiveMode::NonRecursive)
            .map_err(|_| "publication notification registration failed")?;
        Ok(Self {
            _watcher: watcher,
            events,
        })
    }
    fn changed(&mut self) -> Result<bool, String> {
        match self.events.recv_timeout(Duration::from_millis(250)) {
            Ok(Ok(event)) if event.need_rescan() => {
                Err("publication notification rescan required".into())
            }
            Ok(Ok(event)) => Ok(!matches!(event.kind, notify::EventKind::Access(_))),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Ok(false),
            _ => Err("publication notification unavailable".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    #[test]
    fn atomic_publication_rename_notifies_but_ack_and_partial_writes_do_not() {
        let root = tempfile::tempdir().unwrap();
        let (send, events) = channel();
        let watch = Notification::start(
            root.path().into(),
            identity(root.path()).unwrap(),
            move |available| {
                send.send(available).unwrap();
            },
        )
        .unwrap();
        fs::write(root.path().join("temporary"), b"partial").unwrap();
        fs::write(root.path().join("acknowledged"), b"1").unwrap();
        assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
        fs::rename(
            root.path().join("temporary"),
            root.path().join("receipt-1.json"),
        )
        .unwrap();
        assert!(events.recv_timeout(Duration::from_secs(2)).unwrap());
        assert!(watch.is_active());
        drop(watch);
        fs::write(root.path().join("receipt-2.json"), b"new").unwrap();
        assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
    }

    #[test]
    fn settled_idle_watchers_do_no_inventory_io_and_capacity_fails_closed() {
        let roots: Vec<_> = (0..3).map(|_| tempfile::tempdir().unwrap()).collect();
        let watches: Vec<_> = roots
            .iter()
            .map(|root| {
                Notification::start(root.path().into(), identity(root.path()).unwrap(), |_| {})
                    .unwrap()
            })
            .collect();
        let count = || {
            watches
                .iter()
                .map(|watch| watch._inventory_reads.load(Ordering::Relaxed))
                .sum::<usize>()
        };
        let before = count();
        thread::sleep(Duration::from_millis(600));
        assert_eq!(count(), before);
        drop(watches);
        for index in 0..513 {
            fs::write(roots[0].path().join(format!("receipt-{index}.json")), b"{}").unwrap();
        }
        assert!(Notification::start(
            roots[0].path().into(),
            identity(roots[0].path()).unwrap(),
            |_| {}
        )
        .is_err());
    }

    #[test]
    fn directory_replacement_stops_owner_without_observing_replacement() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("origin");
        fs::create_dir(&path).unwrap();
        let (send, events) = channel();
        let watch = Notification::start(path.clone(), identity(&path).unwrap(), move |available| {
            send.send(available).unwrap();
        })
        .unwrap();
        fs::rename(&path, root.path().join("old")).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(!events.recv_timeout(Duration::from_secs(2)).unwrap());
        drop(watch);
    }
}
