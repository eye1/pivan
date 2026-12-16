#[cfg(target_os = "macos")]
mod descriptor_capacity;
#[cfg(all(test, target_os = "macos"))]
pub(super) use descriptor_capacity::test_support::{expects_high_vnodes, fixture_ceiling};

use super::{emit_event_for_path, FileWatchEvent, WatchInterests, WatchRoot, DEBOUNCE_WINDOW_MS};
use pivan_domain::watching::{
    is_git_metadata_path, is_git_watch_container as git_container, WatchScope,
};
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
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

const TERMINAL_TASK_FILES: [&str; 3] = ["checklist.md", "kanban.json", ".lock"];

fn is_task_folder(scope: &WatchScope, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(&scope.workspace_root) else {
        return false;
    };
    let mut parts = relative
        .components()
        .map(|part| part.as_os_str().to_string_lossy());
    parts.next().as_deref() == Some("epics")
        && parts.next().is_some_and(|epic| {
            epic.len() > 6
                && epic.starts_with('E')
                && epic
                    .as_bytes()
                    .get(1..5)
                    .is_some_and(|id| id.iter().all(u8::is_ascii_digit))
                && epic.as_bytes().get(5) == Some(&b'-')
        })
        && parts.next().is_some_and(|task| task.starts_with('T'))
        && parts.next().is_none()
}

fn is_terminal_task_folder(scope: &WatchScope, path: &Path) -> bool {
    if !is_task_folder(scope, path) {
        return false;
    }
    let checklist = path.join("checklist.md");
    let Ok(metadata) = fs::symlink_metadata(&checklist) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    use std::io::Read;
    let mut head = Vec::new();
    let Ok(file) = fs::File::open(&checklist) else {
        return false;
    };
    if file
        .take(STATUS_PREFIX_BYTES)
        .read_to_end(&mut head)
        .is_err()
    {
        return false;
    }
    let (status, _, _) =
        pivan_domain::task::metadata::parse_task_status(&String::from_utf8_lossy(&head));
    pivan_domain::task::metadata::is_terminal_task_status(status.as_deref())
}

const STATUS_PREFIX_BYTES: u64 = 16 * 1024;

fn checklist_task_folder(scope: &WatchScope, path: &Path) -> Option<PathBuf> {
    let folder = path.parent()?;
    (path.file_name()? == "checklist.md" && is_task_folder(scope, folder))
        .then(|| folder.to_path_buf())
}

fn replan_task_folders(
    plan: &mut Plan,
    scope: &WatchScope,
    folders: &BTreeSet<PathBuf>,
) -> Result<(), String> {
    for folder in folders {
        plan.retain(|path, _| !path.starts_with(folder));
        collect_tree(plan, scope, folder, true)?;
    }
    Ok(())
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
    if directory && workspace && is_terminal_task_folder(scope, path) {
        for name in TERMINAL_TASK_FILES {
            let file = path.join(name);
            if let Some(value) = node(&file)?.filter(|value| !value.directory) {
                plan.insert(file, value);
            }
        }
        return Ok(());
    }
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
                            let released: BTreeSet<_> = interests
                                .live_workspace_files
                                .iter()
                                .filter(|path| !requested.live_workspace_files.contains(path))
                                .filter_map(|path| path.parent())
                                .filter(|folder| is_task_folder(&scope, folder))
                                .map(Path::to_path_buf)
                                .collect();
                            replan_task_folders(&mut next, &scope, &released)?;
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
                        topology |= paths
                            .iter()
                            .any(|path| checklist_task_folder(&scope, path).is_some());
                        let scratch_root = scope.workspace_root.join(WORKSPACE_SCRATCH_DIR);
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
                            if !interests.git_live
                                && scope.is_external_path(&path)
                                && is_git_metadata_path(&path)
                            {
                                continue;
                            }
                            if let Some(present) = scratch_hints.get(&path) {
                                sink("directory-changed", FileWatchEvent {
                                    path: path.display().to_string(),
                                    kind: if *present { "modified" } else { "deleted" }.into(),
                                })?;
                            } else if !path.starts_with(&scratch_root) || interests.live_workspace_files.contains(&path) {
                                emit_event_for_path(&path, &sink, &scope);
                            }
                        }
                        Ok::<_, String>(())
                    })();
                    if let Err(error) = result {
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
    #[cfg(test)]
    mod test_support;
    use super::{descriptor_capacity, fs, BTreeMap, BTreeSet, Duration, PathBuf, Plan};
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};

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
            let vnode_floor = descriptor_capacity::vnode_floor()?;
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

        pub(super) fn receive(
            &mut self,
            window: Duration,
        ) -> Result<(BTreeSet<PathBuf>, bool), String> {
            let timeout = libc::timespec {
                tv_sec: window.as_secs() as _,
                tv_nsec: window.subsec_nanos() as _,
            };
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
            for event in events.get(..count as usize).unwrap_or(&[]) {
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
    mod tests;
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
    mod tests;
}

#[cfg(test)]
mod tests;
