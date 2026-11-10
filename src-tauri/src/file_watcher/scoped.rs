//! Explicit path ownership. On macOS directory interest is a vnode, never an
//! FSEvents ancestor or notify's implicit recursive kqueue discovery.
#[cfg(target_os = "macos")]
mod descriptor_capacity;

use super::{emit_event_for_path, FileWatchEvent, WatchInterests, WatchRoot, DEBOUNCE_WINDOW_MS};
use pivan_domain::watching::{
    is_git_metadata_path, is_git_watch_container as git_container, WatchScope,
};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{channel, Sender},
    Arc,
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq, Eq)]
struct Node {
    directory: bool,
    #[cfg(unix)]
    identity: (u64, u64),
}
type Plan = BTreeMap<PathBuf, Node>;

fn node(path: &Path) -> Result<Option<Node>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Failed to inspect watch path {}: {error}",
                path.display()
            ))
        }
    };
    if metadata.file_type().is_symlink() || !(metadata.is_dir() || metadata.is_file()) {
        return Ok(None);
    }
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Ok(Some(Node {
        directory: metadata.is_dir(),
        #[cfg(unix)]
        identity: (metadata.dev(), metadata.ino()),
    }))
}

fn workspace_path_allowed(scope: &WatchScope, path: &Path) -> bool {
    scope.accepts_native_workspace_path(path)
}

fn collect_tree(
    plan: &mut Plan,
    scope: &WatchScope,
    path: &Path,
    workspace: bool,
) -> Result<(), String> {
    if !(if workspace {
        workspace_path_allowed(scope, path)
    } else {
        is_git_metadata_path(path) || git_container(path)
    }) {
        return Ok(());
    }
    let Some(value) = node(path)? else {
        return Ok(());
    };
    let directory = value.directory;
    plan.insert(path.to_path_buf(), value);
    if directory {
        let entries = match fs::read_dir(path) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                plan.remove(path);
                return Ok(());
            }
            Err(error) => {
                return Err(format!(
                    "Failed to list watch path {}: {error}",
                    path.display()
                ))
            }
        };
        for entry in entries {
            let entry = entry.map_err(|error| {
                format!("Failed to list watch path {}: {error}", path.display())
            })?;
            collect_tree(plan, scope, &entry.path(), workspace)?;
        }
    }
    Ok(())
}

fn collect_plan(
    scope: &WatchScope,
    roots: &[WatchRoot],
    live_files: &[PathBuf],
) -> Result<Plan, String> {
    let mut plan = Plan::new();
    for root in roots {
        if root.create_if_missing {
            fs::create_dir_all(&root.path).map_err(|error| {
                format!(
                    "Failed to prepare watch root {}: {error}",
                    root.path.display()
                )
            })?;
        }
        if root.recursive {
            collect_tree(
                &mut plan,
                scope,
                &root.path,
                root.path == scope.workspace_root,
            )?;
        } else if let Some(value) = node(&root.path)? {
            plan.insert(root.path.clone(), value);
        }
    }
    // Explicit tabs and shallow browsing share descriptors, never discovery.
    // Only exact paths and directory inodes on their lexical ancestor chain.
    for file in live_files {
        let mut chain = Vec::new();
        let mut path = file.as_path();
        while path != scope.workspace_root {
            if !path.starts_with(&scope.workspace_root) {
                return Err("Live file lies outside selected workspace".into());
            }
            chain.push(path.to_path_buf());
            path = path.parent().ok_or("Live file has no workspace ancestor")?;
        }
        for path in chain.iter().rev() {
            let Some(value) = node(path)? else { break };
            if path != file && !value.directory {
                break;
            }
            plan.insert(path.clone(), value);
        }
    }
    Ok(plan)
}

/// Portable non-recursive backends name changed children; vnode backends name
/// directory inodes. Normalize only topology under an already planned physical
/// scratch parent, without inspecting or admitting the child (including aliases).
fn add_shallow_topology_hints(
    paths: &mut BTreeSet<PathBuf>,
    plan: &Plan,
    scratch_root: &Path,
    topology: bool,
) {
    if !topology {
        return;
    }
    let parents: Vec<_> = paths
        .iter()
        .filter(|path| !plan.contains_key(*path))
        .filter_map(|path| path.parent())
        .filter(|parent| {
            parent.starts_with(scratch_root) && plan.get(*parent).is_some_and(|node| node.directory)
        })
        .map(Path::to_path_buf)
        .collect();
    paths.extend(parents);
}

pub(super) struct ScopedWatch {
    active: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    controls: Sender<(WatchInterests, Sender<Result<(), String>>)>,
}
impl ScopedWatch {
    pub(super) fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }

    pub(super) fn update(&self, interests: WatchInterests) -> Result<(), String> {
        let (reply, result) = channel();
        self.controls
            .send((interests, reply))
            .map_err(|_| "Scoped watcher is stopped")?;
        result
            .recv()
            .map_err(|_| "Scoped watcher stopped during scope update".to_string())?
    }

    pub(super) fn start(
        scope: WatchScope,
        roots: impl Fn(bool) -> Result<Vec<WatchRoot>, String> + Send + 'static,
        interests: WatchInterests,
        sink: impl Fn(&str, FileWatchEvent) -> Result<(), String> + Send + 'static,
    ) -> Result<Self, String> {
        let plan = collect_plan(&scope, &roots(interests.git_live)?, &interests.paths())?;
        if !plan.contains_key(&scope.workspace_root) {
            return Err("Selected workspace watch root is unavailable or aliased".into());
        }
        let mut native = Native::new()?;
        native.reconcile(&Plan::new(), &plan)?;
        eprintln!(
            "[file_watcher] explicit scope: paths={} directories={} backend={}",
            plan.len(),
            plan.values().filter(|node| node.directory).count(),
            BACKEND
        );
        let active = Arc::new(AtomicBool::new(true));
        let running = active.clone();
        let (controls, updates) = channel::<(WatchInterests, Sender<Result<(), String>>)>();
        let thread = thread::Builder::new()
            .name("pivan-scoped-watch".into())
            .spawn(move || {
                let mut plan = plan;
                let mut interests = interests;
                while running.load(Ordering::Acquire) {
                    for (requested, reply) in updates.try_iter() {
                        let result = (|| {
                            let mut next: Plan = plan
                                .iter()
                                .filter(|(path, _)| workspace_path_allowed(&scope, path))
                                .map(|(path, value)| (path.clone(), value.clone()))
                                .collect();
                            let metadata_roots: Vec<_> = roots(requested.git_live)?
                                .into_iter()
                                .filter(|root| root.path != scope.workspace_root)
                                .collect();
                            next.extend(collect_plan(
                                &scope,
                                &metadata_roots,
                                &requested.paths(),
                            )?);
                            native.reconcile(&plan, &next)?;
                            eprintln!(
                                "[file_watcher] scope updated: paths={} git_live={} live_files={} shallow_directories={}",
                                next.len(),
                                requested.git_live,
                                requested.live_workspace_files.len(),
                                requested.shallow_workspace_directories.len()
                            );
                            plan = next;
                            interests = requested;
                            Ok::<_, String>(())
                        })();
                        if let Err(error) = &result {
                            eprintln!("[file_watcher] Scope update stopped observation: {error}");
                            if running.load(Ordering::Acquire) {
                                let _ = sink(
                                    "file-watcher-failed",
                                    FileWatchEvent {
                                        path: scope.workspace_root.display().to_string(),
                                        kind: error.clone(),
                                    },
                                );
                            }
                            running.store(false, Ordering::Release);
                        }
                        let _ = reply.send(result);
                        if !running.load(Ordering::Acquire) {
                            break;
                        }
                    }
                    if !running.load(Ordering::Acquire) {
                        break;
                    }
                    let result = (|| {
                        let window = Duration::from_millis(DEBOUNCE_WINDOW_MS);
                        let start = Instant::now();
                        let (mut paths, mut topology) = native.receive(window)?;
                        while !paths.is_empty()
                            && start.elapsed() < window
                            && running.load(Ordering::Acquire)
                        {
                            let (more, changed) =
                                native.receive(window.saturating_sub(start.elapsed()))?;
                            paths.extend(more);
                            topology |= changed;
                        }
                        if !running.load(Ordering::Acquire) {
                            return Ok(());
                        }
                        let scratch_root = scope.workspace_root.join("tmp");
                        add_shallow_topology_hints(&mut paths, &plan, &scratch_root, topology);
                        let mut scratch_hints: BTreeMap<PathBuf, bool> = paths.iter()
                            .filter(|path| path.starts_with(&scratch_root) && plan.get(*path).is_some_and(|node| node.directory))
                            .map(|path| (path.clone(), true)).collect();
                        if topology {
                            let scratch_only = paths.iter().all(|path| path.starts_with(&scratch_root));
                            let discovery = if scratch_only { Vec::new() } else { roots(interests.git_live)? };
                            let mut next: Plan = plan
                                .iter()
                                .filter(|(path, _)| if scratch_only { !path.starts_with(&scratch_root) } else { workspace_path_allowed(&scope, path) })
                                .map(|(path, value)| (path.clone(), value.clone()))
                                .collect();
                            // Reconcile only touched Workspace subtrees. External
                            // Git locks/topology never rescan all task artifacts.
                            let mut workspace_changes = BTreeSet::new();
                            for path in &paths {
                                if !workspace_path_allowed(&scope, path) {
                                    continue;
                                }
                                let directory = plan.get(path).is_some_and(|node| node.directory);
                                if let Some(root) = if directory {
                                    Some(path.as_path())
                                } else {
                                    path.parent()
                                } {
                                    workspace_changes.insert(root.to_path_buf());
                                }
                            }
                            for root in workspace_changes {
                                next.retain(|path, _| !path.starts_with(&root));
                                collect_tree(&mut next, &scope, &root, true)?;
                            }
                            let metadata_roots: Vec<_> = discovery
                                .into_iter()
                                .filter(|root| root.path != scope.workspace_root)
                                .collect();
                            next.extend(collect_plan(
                                &scope,
                                &metadata_roots,
                                &interests.paths(),
                            )?);
                            if !next.contains_key(&scope.workspace_root) {
                                return Err("Selected workspace watch root disappeared".into());
                            }
                            native.reconcile(&plan, &next)?;
                            for (path, value) in &next {
                                if plan.get(path) != Some(value) {
                                    paths.insert(path.clone());
                                }
                            }
                            for path in plan.keys() {
                                if !next.contains_key(path) {
                                    paths.insert(path.clone());
                                }
                            }
                            for path in &paths {
                                if path.starts_with(&scratch_root) && next.get(path).is_some_and(|node| node.directory) {
                                    scratch_hints.insert(path.clone(), true);
                                }
                            }
                            for (path, present) in &mut scratch_hints {
                                *present = next.get(path).is_some_and(|node| node.directory);
                            }
                            plan = next;
                        }
                        for path in paths {
                            if !running.load(Ordering::Acquire) {
                                break;
                            }
                            // Backend queues can retain external metadata from
                            // before a completed interest update. Recheck the
                            // current owner before any event-time observation.
                            if !interests.git_live
                                && scope.is_external_path(&path)
                                && is_git_metadata_path(&path)
                            {
                                continue;
                            }
                            if let Some(present) = scratch_hints.get(&path) {
                                // Inode topology facts only: no event-time stat through a
                                // removed/replaced alias, no recursive Workspace admission.
                                sink("directory-changed", FileWatchEvent {
                                    path: path.display().to_string(),
                                    kind: if *present { "modified" } else { "deleted" }.into(),
                                })?;
                            } else if !path.starts_with(&scratch_root) || interests.live_workspace_files.contains(&path) {
                                // Never stat an unadmitted scratch child just because a
                                // portable directory subscription named it in a hint.
                                emit_event_for_path(&path, &sink, &scope);
                            }
                        }
                        Ok::<_, String>(())
                    })();
                    if let Err(error) = result {
                        // Partial dynamic setup is not a successful watcher. Retire
                        // its resources and retain the actionable native failure.
                        eprintln!("[file_watcher] Scoped observation stopped: {error}");
                        if running.load(Ordering::Acquire) {
                            let _ = sink(
                                "file-watcher-failed",
                                FileWatchEvent {
                                    path: scope.workspace_root.display().to_string(),
                                    kind: error,
                                },
                            );
                        }
                        running.store(false, Ordering::Release);
                    }
                }
            })
            .map_err(|error| format!("Failed to start scoped watcher: {error}"))?;
        Ok(Self {
            active,
            thread: Some(thread),
            controls,
        })
    }
}
impl Drop for ScopedWatch {
    fn drop(&mut self) {
        self.active.store(false, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(target_os = "macos")]
type Native = macos::Native;
#[cfg(target_os = "macos")]
const BACKEND: &str = macos::BACKEND;
#[cfg(not(target_os = "macos"))]
type Native = portable::Native;
#[cfg(not(target_os = "macos"))]
const BACKEND: &str = portable::BACKEND;

#[cfg(target_os = "macos")]
mod macos {
    use super::{descriptor_capacity, fs, BTreeMap, BTreeSet, Duration, PathBuf, Plan};
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};

    /// Reading admitted files or Git metadata is observation, not mutation.
    /// Exclude access time but keep permissions/ownership and mutation stamps,
    /// so real attribute changes and unknown reads remain honest hints.
    #[derive(Clone, Debug, PartialEq, Eq)]
    struct MutationStamp {
        size: u64,
        mode: u32,
        uid: u32,
        gid: u32,
        links: u64,
        modified: (i64, i64),
        changed: (i64, i64),
    }
    fn mutation_stamp(path: &std::path::Path, file: &fs::File) -> Option<MutationStamp> {
        let metadata = file.metadata().ok()?;
        if !metadata.is_file() && !super::is_git_metadata_path(path) && !super::git_container(path)
        {
            return None;
        }
        Some(MutationStamp {
            size: metadata.len(),
            mode: metadata.mode(),
            uid: metadata.uid(),
            gid: metadata.gid(),
            links: metadata.nlink(),
            modified: (metadata.mtime(), metadata.mtime_nsec()),
            changed: (metadata.ctime(), metadata.ctime_nsec()),
        })
    }
    pub(super) const BACKEND: &str = "explicit-kqueue-vnode";
    pub(super) struct Native {
        queue: OwnedFd,
        files: BTreeMap<PathBuf, fs::File>,
        directories: BTreeSet<PathBuf>,
        mutation_stamps: BTreeMap<PathBuf, MutationStamp>,
        vnode_floor: libc::c_int,
        batches: u64,
        additions: u64,
        raw_events: u64,
        vanished: u64,
    }
    impl Native {
        pub(super) fn new() -> Result<Self, String> {
            // Choose from unchanged hard/kernel ceilings, not the inherited
            // soft limit (Finder commonly supplies only 256). Reconciliation
            // admits the full plan budget before opening any vnode descriptors.
            let vnode_floor = descriptor_capacity::vnode_floor()?;
            // SAFETY: kqueue returns a fresh descriptor, owned exactly once.
            let fd = unsafe { libc::kqueue() };
            if fd < 0 {
                return Err(format!(
                    "Failed to create kqueue: {}",
                    std::io::Error::last_os_error()
                ));
            }
            Ok(Self {
                queue: unsafe { OwnedFd::from_raw_fd(fd) },
                files: BTreeMap::new(),
                directories: BTreeSet::new(),
                mutation_stamps: BTreeMap::new(),
                vnode_floor,
                batches: 0,
                additions: 0,
                raw_events: 0,
                vanished: 0,
            })
        }
        pub(super) fn reconcile(&mut self, old: &Plan, next: &Plan) -> Result<(), String> {
            descriptor_capacity::ensure_capacity(next.len(), self.vnode_floor)?;
            self.files.retain(|path, _| old.get(path) == next.get(path));
            self.mutation_stamps
                .retain(|path, _| self.files.contains_key(path));
            let mut changes = Vec::new();
            for (path, value) in next {
                if old.get(path) == Some(value) && self.files.contains_key(path) {
                    continue;
                }
                let opened = fs::OpenOptions::new()
                    .read(true)
                    .custom_flags(libc::O_EVTONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
                    .open(path);
                let file = match opened {
                    Ok(file) => file,
                    Err(error)
                        if !old.is_empty() && error.kind() == std::io::ErrorKind::NotFound =>
                    {
                        // A producer may rename/remove its temporary file after
                        // discovery. Parent vnode interest remains registered;
                        // its queued topology event reconciles the final state.
                        self.vanished += 1;
                        continue;
                    }
                    Err(error) => {
                        return Err(format!(
                            "Failed to open watch path {}: {error}",
                            path.display()
                        ))
                    }
                };
                use std::os::unix::fs::MetadataExt;
                let actual = file.metadata().map_err(|error| {
                    format!(
                        "Failed to inspect opened watch path {}: {error}",
                        path.display()
                    )
                })?;
                if (actual.dev(), actual.ino()) != value.identity {
                    if old.is_empty() {
                        return Err(format!(
                            "Watch path replaced during registration: {}",
                            path.display()
                        ));
                    }
                    self.vanished += 1;
                    continue;
                }
                // SAFETY: duplicate the live file with close-on-exec; ownership
                // transfers once, and dropping the original releases its low fd.
                let fd = unsafe {
                    libc::fcntl(file.as_raw_fd(), libc::F_DUPFD_CLOEXEC, self.vnode_floor)
                };
                if fd < 0 {
                    return Err(format!(
                        "Failed to reserve vnode descriptor for {}: {}",
                        path.display(),
                        std::io::Error::last_os_error()
                    ));
                }
                let file = unsafe { fs::File::from_raw_fd(fd) };
                // SAFETY: kevent is a C value; all fields are initialized below.
                let mut change: libc::kevent = unsafe { std::mem::zeroed() };
                change.ident = file.as_raw_fd() as libc::uintptr_t;
                change.filter = libc::EVFILT_VNODE;
                change.flags = libc::EV_ADD | libc::EV_CLEAR | libc::EV_RECEIPT;
                change.fflags = libc::NOTE_WRITE
                    | libc::NOTE_DELETE
                    | libc::NOTE_RENAME
                    | libc::NOTE_ATTRIB
                    | libc::NOTE_EXTEND
                    | libc::NOTE_LINK
                    | libc::NOTE_REVOKE;
                changes.push(change);
                if let Some(stamp) = mutation_stamp(path, &file) {
                    self.mutation_stamps.insert(path.clone(), stamp);
                }
                self.files.insert(path.clone(), file);
            }
            self.directories = next
                .iter()
                .filter(|(path, value)| value.directory && self.files.contains_key(*path))
                .map(|(path, _)| path.clone())
                .collect();
            if changes.is_empty() {
                return Ok(());
            }
            self.batches += 1;
            self.additions += changes.len() as u64;
            let mut receipts = changes.clone();
            let timeout = libc::timespec {
                tv_sec: 0,
                tv_nsec: 0,
            };
            // SAFETY: live descriptors and initialized arrays with exact lengths;
            // EV_RECEIPT returns an individual registration result, not events.
            let count = unsafe {
                libc::kevent(
                    self.queue.as_raw_fd(),
                    changes.as_ptr(),
                    changes.len() as i32,
                    receipts.as_mut_ptr(),
                    receipts.len() as i32,
                    &timeout,
                )
            };
            if count < 0 {
                return Err(format!(
                    "Failed to batch native watch registration: {}",
                    std::io::Error::last_os_error()
                ));
            }
            if count as usize != changes.len() {
                return Err("Incomplete native watch registration receipts".into());
            }
            for receipt in receipts {
                if receipt.flags & libc::EV_ERROR == 0 {
                    return Err("Missing per-path native registration receipt".into());
                }
                if receipt.data != 0 {
                    let path = self
                        .files
                        .iter()
                        .find(|(_, file)| file.as_raw_fd() as libc::uintptr_t == receipt.ident)
                        .map(|(path, _)| path.display().to_string())
                        .unwrap_or_default();
                    return Err(format!(
                        "Failed to register watch path {path}: {}",
                        std::io::Error::from_raw_os_error(receipt.data as i32)
                    ));
                }
            }
            Ok(())
        }
        #[cfg(test)]
        pub(super) fn registered_paths(&self) -> BTreeSet<PathBuf> {
            self.files.keys().cloned().collect()
        }

        pub(super) fn receive(
            &mut self,
            window: Duration,
        ) -> Result<(BTreeSet<PathBuf>, bool), String> {
            let timeout = libc::timespec {
                tv_sec: window.as_secs() as _,
                tv_nsec: window.subsec_nanos() as _,
            };
            // SAFETY: initialized output array, valid kqueue descriptor and timeout.
            let mut events: [libc::kevent; 256] = unsafe { std::mem::zeroed() };
            let count = unsafe {
                libc::kevent(
                    self.queue.as_raw_fd(),
                    std::ptr::null(),
                    0,
                    events.as_mut_ptr(),
                    events.len() as i32,
                    &timeout,
                )
            };
            if count < 0 {
                let error = std::io::Error::last_os_error();
                if error.kind() == std::io::ErrorKind::Interrupted {
                    return Ok((BTreeSet::new(), false));
                }
                return Err(format!("Failed to receive native watch events: {error}"));
            }
            self.raw_events += count as u64;
            if count == 0 {
                return Ok((BTreeSet::new(), false));
            }
            let by_fd: BTreeMap<_, _> = self
                .files
                .iter()
                .map(|(path, file)| (file.as_raw_fd() as libc::uintptr_t, path))
                .collect();
            let mut paths = BTreeSet::new();
            let mut topology = false;
            for event in &events[..count as usize] {
                let ident = event.ident;
                if let Some(path) = by_fd.get(&ident) {
                    let stamp = self
                        .files
                        .get(*path)
                        .and_then(|file| mutation_stamp(path, file));
                    if let Some(stamp) = stamp {
                        let previous = self.mutation_stamps.insert((*path).clone(), stamp.clone());
                        if event.fflags == libc::NOTE_ATTRIB && previous.as_ref() == Some(&stamp) {
                            continue;
                        }
                    } else {
                        self.mutation_stamps.remove(*path);
                    }
                    topology |= self.directories.contains(*path)
                        || matches!(
                            path.file_name().and_then(|name| name.to_str()),
                            Some(".git" | "commondir")
                        )
                        || event.fflags
                            & (libc::NOTE_DELETE | libc::NOTE_RENAME | libc::NOTE_REVOKE)
                            != 0;
                    paths.insert((*path).clone());
                }
            }
            Ok((paths, topology))
        }
    }
    impl Drop for Native {
        fn drop(&mut self) {
            eprintln!("[file_watcher] native lifetime: descriptors={} registration_batches={} registrations={} raw_events={} vanished_during_reconcile={}", self.files.len(), self.batches, self.additions, self.raw_events, self.vanished);
        }
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        use std::os::unix::fs::PermissionsExt;

        #[test]
        fn delayed_workspace_source_access_is_not_a_content_mutation() {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("review.ts");
            fs::write(&path, "before").unwrap();
            let plan = Plan::from([(path.clone(), super::super::node(&path).unwrap().unwrap())]);
            let mut native = Native::new().unwrap();
            native.reconcile(&Plan::new(), &plan).unwrap();
            let before = mutation_stamp(&path, native.files.get(&path).unwrap())
                .expect("admitted source files need a non-access mutation signature");
            // APFS can leave an immediate same-tick read quiet. Exercise a later
            // access update, as selected-content/status follow-ups do in the app.
            std::thread::sleep(Duration::from_millis(1100));
            fs::read(&path).unwrap();
            assert_eq!(
                mutation_stamp(&path, native.files.get(&path).unwrap()),
                Some(before)
            );
            assert!(native
                .receive(Duration::from_millis(500))
                .unwrap()
                .0
                .is_empty());
            fs::write(&path, "after!").unwrap();
            assert!(native
                .receive(Duration::from_millis(500))
                .unwrap()
                .0
                .contains(&path));
            fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
            assert!(native
                .receive(Duration::from_millis(500))
                .unwrap()
                .0
                .contains(&path));
        }

        #[test]
        fn git_read_attributes_are_quiet_but_write_and_permission_changes_remain_facts() {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir(dir.path().join(".git")).unwrap();
            let path = dir.path().join(".git/index");
            fs::write(&path, "index fixture").unwrap();
            let plan = Plan::from([(path.clone(), super::super::node(&path).unwrap().unwrap())]);
            let mut native = Native::new().unwrap();
            native.reconcile(&Plan::new(), &plan).unwrap();
            for _ in 0..3 {
                fs::read(&path).unwrap();
            }
            assert!(native
                .receive(Duration::from_millis(250))
                .unwrap()
                .0
                .is_empty());
            fs::write(&path, "same size new").unwrap();
            assert!(native
                .receive(Duration::from_millis(250))
                .unwrap()
                .0
                .contains(&path));
            fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
            assert!(native
                .receive(Duration::from_millis(250))
                .unwrap()
                .0
                .contains(&path));
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod portable {
    use super::{BTreeSet, Duration, PathBuf, Plan};
    use notify::{Event, EventKind, RecursiveMode, Watcher};
    use std::path::Path;
    use std::sync::mpsc::{channel, Receiver};
    pub(super) const BACKEND: &str = "explicit-notify-paths";

    fn retire_result(path: &Path, result: notify::Result<()>) -> Result<(), String> {
        match result {
            Ok(()) => Ok(()),
            // inotify automatically removes watches when Git deletes its last
            // worktrees directory. This path belongs to the old plan and is
            // intentionally being retired; an already-retired watch is success.
            Err(error) if matches!(&error.kind, notify::ErrorKind::WatchNotFound) => Ok(()),
            Err(error) => Err(format!(
                "Failed to retire watch path {}: {error}",
                path.display()
            )),
        }
    }

    pub(super) struct Native {
        watcher: notify::RecommendedWatcher,
        events: Receiver<notify::Result<Event>>,
        directories: BTreeSet<PathBuf>,
    }
    impl Native {
        pub(super) fn new() -> Result<Self, String> {
            let (send, events) = channel();
            let watcher = notify::recommended_watcher(move |event| {
                let _ = send.send(event);
            })
            .map_err(|error| error.to_string())?;
            Ok(Self {
                watcher,
                events,
                directories: BTreeSet::new(),
            })
        }
        pub(super) fn reconcile(&mut self, old: &Plan, next: &Plan) -> Result<(), String> {
            for path in old.keys() {
                if !next.contains_key(path) {
                    retire_result(path, self.watcher.unwatch(path))?;
                }
            }
            let mut batch = self.watcher.paths_mut();
            for (path, value) in next {
                if old.get(path) != Some(value) {
                    batch
                        .add(path, RecursiveMode::NonRecursive)
                        .map_err(|error| {
                            format!("Failed to register watch path {}: {error}", path.display())
                        })?;
                }
            }
            batch
                .commit()
                .map_err(|error| format!("Failed to commit watch registration: {error}"))?;
            self.directories = next
                .iter()
                .filter(|(_, node)| node.directory)
                .map(|(path, _)| path.clone())
                .collect();
            Ok(())
        }
        pub(super) fn receive(
            &self,
            window: Duration,
        ) -> Result<(BTreeSet<PathBuf>, bool), String> {
            let first = match self.events.recv_timeout(window) {
                Ok(event) => event,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    return Ok((BTreeSet::new(), false))
                }
                Err(error) => return Err(error.to_string()),
            };
            let mut paths = BTreeSet::new();
            let mut topology = false;
            for event in std::iter::once(first).chain(self.events.try_iter()) {
                let event = event.map_err(|error| error.to_string())?;
                // Discovery opens watched directories. Access is observation,
                // not mutation; feeding it back into discovery self-triggers
                // indefinitely on inotify and publishes false change hints.
                if matches!(event.kind, EventKind::Access(_)) {
                    continue;
                }
                topology |= matches!(
                    event.kind,
                    EventKind::Create(_)
                        | EventKind::Remove(_)
                        | EventKind::Modify(notify::event::ModifyKind::Name(_))
                );
                for path in event.paths {
                    topology |= self.directories.contains(&path)
                        || matches!(
                            path.file_name().and_then(|name| name.to_str()),
                            Some(".git" | "commondir")
                        );
                    paths.insert(path);
                }
            }
            Ok((paths, topology))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::{retire_result, Native, PathBuf};
        use notify::event::{AccessKind, AccessMode, DataChange, ModifyKind};
        use notify::{Config, Event, EventKind, RecommendedWatcher, Watcher};
        use std::sync::mpsc::channel;
        use std::time::Duration;

        #[test]
        fn directory_access_neither_publishes_nor_triggers_discovery() {
            let (tx, events) = channel();
            let native = Native {
                watcher: RecommendedWatcher::new(|_| {}, Config::default()).unwrap(),
                events,
                directories: Default::default(),
            };
            // A real existing directory makes the former path.is_dir branch
            // observable without relying on platform-specific kernel timing.
            let directory = std::env::current_dir().unwrap();
            for access in [
                AccessKind::Open(AccessMode::Any),
                AccessKind::Close(AccessMode::Read),
                AccessKind::Close(AccessMode::Write),
            ] {
                tx.send(Ok(
                    Event::new(EventKind::Access(access)).add_path(directory.clone())
                ))
                .unwrap();
            }
            let (paths, topology) = native.receive(Duration::from_millis(1)).unwrap();
            assert!(paths.is_empty());
            assert!(!topology);

            let file = directory.join("changed-file");
            tx.send(Ok(Event::new(EventKind::Modify(ModifyKind::Data(
                DataChange::Any,
            )))
            .add_path(file.clone())))
                .unwrap();
            let (paths, _) = native.receive(Duration::from_millis(1)).unwrap();
            assert_eq!(paths, [file].into_iter().collect());
        }

        #[test]
        fn owned_watch_retirement_accepts_only_already_removed_interest() {
            let path = PathBuf::from("owned-git-metadata");
            assert!(retire_result(&path, Ok(())).is_ok());
            assert!(retire_result(
                &path,
                Err(notify::Error::new(notify::ErrorKind::WatchNotFound))
            )
            .is_ok());
            let error = retire_result(&path, Err(notify::Error::generic("unexpected failure")))
                .unwrap_err();
            assert!(error.contains("owned-git-metadata"));
            assert!(error.contains("unexpected failure"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_shallow_child_topology_uses_only_admitted_parent_facts() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let directory = root.join("tmp/expanded");
        fs::create_dir_all(&directory).unwrap();
        let mut plan = Plan::new();
        plan.insert(directory.clone(), node(&directory).unwrap().unwrap());
        let child = directory.join("missing-or-alias-child");
        let mut paths = BTreeSet::from([child.clone()]);
        add_shallow_topology_hints(&mut paths, &plan, &root.join("tmp"), false);
        assert_eq!(paths, BTreeSet::from([child.clone()]));
        add_shallow_topology_hints(&mut paths, &plan, &root.join("tmp"), true);
        assert!(paths.contains(&directory));
        assert_eq!(plan.len(), 1, "hints do not register children");
        let mut foreign = BTreeSet::from([root.join("foreign/child")]);
        add_shallow_topology_hints(&mut foreign, &plan, &root.join("tmp"), true);
        assert_eq!(foreign.len(), 1);
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(outside.path(), &child).unwrap();
            let mut aliases = BTreeSet::from([child.clone()]);
            add_shallow_topology_hints(&mut aliases, &plan, &root.join("tmp"), true);
            assert!(aliases.contains(&directory));
            assert!(!plan.contains_key(&child));
        }
    }

    #[test]
    fn shallow_scratch_plan_is_bounded_shared_and_no_follow() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let browsed = root.join("tmp/task/expanded");
        fs::create_dir_all(browsed.join("target/deep")).unwrap();
        for index in 0..1000 {
            fs::write(browsed.join(format!("entry-{index}")), "fixture").unwrap();
        }
        let open = browsed.join("open.md");
        fs::write(&open, "open").unwrap();
        let scope = WatchScope::new(root.clone(), None, None);
        let interests = WatchInterests {
            shallow_workspace_directories: vec![browsed.clone()],
            ..Default::default()
        };
        let roots = [WatchRoot::recursive(root.clone(), false)];
        let plan = collect_plan(&scope, &roots, &interests.paths()).unwrap();
        assert_eq!(
            plan.keys()
                .filter(|path| path.starts_with(root.join("tmp")))
                .count(),
            3
        );
        assert!(!plan.contains_key(&open));
        assert!(!plan.contains_key(&browsed.join("target")));
        let shared = WatchInterests {
            live_workspace_files: vec![open.clone()],
            ..interests
        };
        let plan = collect_plan(&scope, &roots, &shared.paths()).unwrap();
        assert!(plan.contains_key(&open));
        let live_only = collect_plan(&scope, &roots, &shared.live_workspace_files).unwrap();
        assert!(live_only.contains_key(&open));
        assert!(live_only.contains_key(&browsed));
        #[cfg(unix)]
        let foreign_temp = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        let foreign = foreign_temp.path().canonicalize().unwrap();
        #[cfg(unix)]
        {
            fs::create_dir_all(foreign.join("child")).unwrap();
            std::os::unix::fs::symlink(&foreign, root.join("tmp/alias")).unwrap();
            let aliased = collect_plan(&scope, &roots, &[root.join("tmp/alias/child")]).unwrap();
            assert!(!aliased
                .keys()
                .any(|path| path.starts_with(root.join("tmp/alias"))));
            assert!(!aliased.keys().any(|path| path.starts_with(&foreign)));
        }
        fs::rename(&browsed, root.join("tmp/task/removed")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&foreign, &browsed).unwrap();
        let replaced = collect_plan(&scope, &roots, &shared.paths()).unwrap();
        assert!(!replaced.contains_key(&browsed));
        assert!(!replaced.contains_key(&open));
    }
    #[test]
    fn native_plan_excludes_descendants_not_just_events() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for dir in [
            "epics/E0001/T0001",
            "tmp/build",
            "target/debug",
            ".git/objects/pack",
            ".git/refs/heads",
            "repos/legacy",
            "artifacts/build/target/tmp",
            ".pivan/artifact-backup",
        ] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            "README.md",
            "epics/E0001/T0001/checklist.md",
            "tmp/build/noise",
            "artifacts/build/target/tmp/retained.data",
            ".pivan/artifact-backup/rclone.conf",
            ".pivan/ordinary.json",
            "target/debug/noise",
            ".git/objects/pack/noise",
            ".git/refs/heads/main",
            ".git/HEAD",
        ] {
            fs::write(root.join(file), "before").unwrap();
        }
        let scope = WatchScope::new(root.clone(), None, None);
        let plan = collect_plan(
            &scope,
            &[
                WatchRoot::recursive(root.clone(), false),
                WatchRoot::recursive(root.join(".git"), false),
            ],
            &[],
        )
        .unwrap();
        assert!(plan.contains_key(&root.join("epics/E0001/T0001/checklist.md")));
        assert!(plan.contains_key(&root.join(".pivan/ordinary.json")));
        assert!(plan.contains_key(&root.join(".git/HEAD")));
        assert!(plan.contains_key(&root.join(".git/refs/heads/main")));
        for path in [
            "tmp",
            "target",
            "repos",
            ".git/objects",
            "artifacts",
            ".pivan/artifact-backup",
        ] {
            assert!(
                !plan.keys().any(|key| key.starts_with(root.join(path))),
                "{path}"
            );
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join(".git"), root.join("alias")).unwrap();
            let plan = collect_plan(
                &scope,
                &[WatchRoot::recursive(root.clone(), false)],
                &[root.join("alias/HEAD")],
            )
            .unwrap();
            assert!(!plan.keys().any(|key| key.starts_with(root.join("alias"))));
        }
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn actual_vnode_registration_excludes_churn_and_reports_partial_failure() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for dir in [
            "tmp/task",
            "target/debug",
            ".git/objects/pack",
            ".git/refs/heads",
            "source-build",
            "artifacts/build/target/tmp",
        ] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        fs::write(root.join("README.md"), "required").unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main").unwrap();
        let scope = WatchScope::new(root.clone(), None, None);
        let roots = [
            WatchRoot::recursive(root.clone(), false),
            WatchRoot::recursive(root.join(".git"), false),
        ];
        let plan = collect_plan(&scope, &roots, &[]).unwrap();
        let mut native = Native::new().unwrap();
        native.reconcile(&Plan::new(), &plan).unwrap();
        assert_eq!(native.registered_paths(), plan.keys().cloned().collect());
        for excluded in ["tmp", "target", ".git/objects", "artifacts"] {
            assert!(!native
                .registered_paths()
                .iter()
                .any(|path| path.starts_with(root.join(excluded))));
            for i in 0..100 {
                fs::write(root.join(excluded).join(format!("noise-{i}")), "generated").unwrap();
            }
        }
        let (events, _) = native.receive(Duration::from_millis(250)).unwrap();
        assert!(
            events.is_empty(),
            "Native (not routed) ignored-descendant events: {events:?}"
        );
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/task").unwrap();
        let (events, _) = native.receive(Duration::from_millis(250)).unwrap();
        assert!(events.contains(&root.join(".git/HEAD")));
        // Plan an existing path, remove it before native setup: error preserves
        // exact path and partial registration is never represented as success.
        let failure = collect_plan(&scope, &roots, &[]).unwrap();
        fs::remove_file(root.join("README.md")).unwrap();
        let mut partial = Native::new().unwrap();
        assert!(partial
            .reconcile(&Plan::new(), &failure)
            .unwrap_err()
            .contains("README.md"));
        drop(partial);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn representative_vnode_scope_preserves_child_stdio_spawn() {
        use std::os::unix::process::CommandExt;
        use std::process::{Command, Stdio};
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for index in 0..11_000 {
            fs::write(root.join(format!("artifact-{index}")), "required").unwrap();
        }
        let scope = WatchScope::new(root.clone(), None, None);
        let plan = collect_plan(&scope, &[WatchRoot::recursive(root, false)], &[]).unwrap();
        let mut native = Native::new().unwrap();
        native.reconcile(&Plan::new(), &plan).unwrap();
        assert_eq!(native.registered_paths().len(), 11_001);
        let mut command = Command::new("/usr/bin/true");
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        command.process_group(0);
        let mut child = command
            .spawn()
            .expect("vnode scope must not consume Darwin child stdio range");
        drop(child.stdin.take());
        assert!(child.wait().unwrap().success());
        drop(native);
    }

    #[test]
    fn live_scratch_files_never_expand_scratch_or_follow_aliases() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir_all(root.join("tmp/task")).unwrap();
        fs::write(root.join("tmp/task/open.txt"), "live").unwrap();
        fs::write(root.join("tmp/task/unrelated.txt"), "noise").unwrap();
        let scope = WatchScope::new(root.clone(), None, None);
        let plan = collect_plan(
            &scope,
            &[WatchRoot::recursive(root.clone(), false)],
            &[root.join("tmp/task/open.txt")],
        )
        .unwrap();
        assert!(plan.contains_key(&root.join("tmp/task/open.txt")));
        assert!(!plan.contains_key(&root.join("tmp/task/unrelated.txt")));
    }
}
