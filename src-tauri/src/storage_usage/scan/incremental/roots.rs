//! Selected-scope root inventory, fair cursors and reusable committed samples.
//! The existing descriptor-relative walker remains the traversal authority.
use super::{
    io_reason, open_at, pin, Category, Cycle, Directory, Node, Session, Unit, MAX_BYTES,
    MAX_FRAMES, MAX_PATH,
};
use accounting::{
    aggregate, Membership, Sample, MAX_DIRECTORY_IDS, MAX_IDENTITIES, MAX_ROOTS,
    MAX_ROOT_PATH_BYTES,
};
pub(super) use accounting::{DirectoryIndex, DirectorySet, SharedMap, SharedRecognition};
use catalog::{Catalog, Descriptor};
use policy::{Life, Policy};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ffi::CString;
use std::fs::File;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Component, Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
mod accounting;
mod cache;
mod catalog;
mod policy;
pub(super) mod shallow;
#[cfg(test)]
mod tests;

const BOOTSTRAP_STEPS: usize = 10_000_000;
const BOOTSTRAP_TIME: Duration = Duration::from_secs(120);
const MAINTENANCE_STEPS: usize = 500_000;
const MAINTENANCE_TIME: Duration = Duration::from_secs(10);
const CATALOG_STEPS: usize = 4096;
const SLICE: usize = 1024;
const MAX_CURSORS: usize = 8;
type PhysicalIdentity = (u64, u64, Option<[i64; 2]>);

pub(super) use crate::scheduler_observations::StorageRefreshFacts as RefreshFacts;
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Provenance {
    pub version: u8,
    pub oldest_at: Option<i64>,
    pub newest_at: Option<i64>,
    pub due_at: Option<i64>,
    pub roots: usize,
    pub unknown_roots: usize,
    pub reused_roots: usize,
    pub historical_roots: usize,
    pub clock_uncertain: bool,
    #[serde(skip)]
    pub native_due: Option<Instant>,
}
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum RootFailure {
    UnsafeOrUnreadable,
    IoError,
    FilesystemChanged,
    UnsafeDescendant,
    OverlappingRoot,
    DeviceChanged,
    ResourceBound,
    DepthBound,
    NumericOverflow,
    CatalogError,
    CacheInvalid,
}
impl RootFailure {
    fn from_reason(reason: &str) -> Self {
        match reason {
            "io-error" => Self::IoError,
            "filesystem-changed" => Self::FilesystemChanged,
            "unsafe-descendant" => Self::UnsafeDescendant,
            "overlapping-root" => Self::OverlappingRoot,
            "device-changed" => Self::DeviceChanged,
            "resource-bound" => Self::ResourceBound,
            "depth-bound" => Self::DepthBound,
            "numeric-overflow" => Self::NumericOverflow,
            "catalog-error" => Self::CatalogError,
            "cache-invalid" => Self::CacheInvalid,
            _ => Self::UnsafeOrUnreadable,
        }
    }
    fn reason(self) -> &'static str {
        match self {
            Self::UnsafeOrUnreadable => "unsafe-or-unreadable",
            Self::IoError => "io-error",
            Self::FilesystemChanged => "filesystem-changed",
            Self::UnsafeDescendant => "unsafe-descendant",
            Self::OverlappingRoot => "overlapping-root",
            Self::DeviceChanged => "device-changed",
            Self::ResourceBound => "resource-bound",
            Self::DepthBound => "depth-bound",
            Self::NumericOverflow => "numeric-overflow",
            Self::CatalogError => "catalog-error",
            Self::CacheInvalid => "cache-invalid",
        }
    }
}
#[derive(Serialize, Deserialize)]
struct Record {
    desc: Descriptor,
    sample: Option<Sample>,
    policy: Policy,
    #[serde(skip)]
    admitted: bool,
    #[serde(default)]
    error: Option<RootFailure>,
    #[serde(skip)]
    failure_stage: Option<&'static str>,
    #[serde(skip)]
    resource_limit: Option<&'static str>,
    #[serde(default)]
    last_attempt: Option<i64>,
    #[serde(default)]
    retry_at: Option<i64>,
    #[serde(skip)]
    sampled_mono: Option<Instant>,
    #[serde(skip)]
    age_at_bind: u64,
    #[serde(skip)]
    retry_mono: Option<Instant>,
    #[serde(skip)]
    final_mono: Option<Instant>,
    #[serde(skip)]
    content_revision: u64,
}
impl Record {
    fn rebase(&mut self, now: i64, mono: Instant) {
        self.sampled_mono = self.sample.as_ref().map(|_| mono);
        self.age_at_bind = self
            .sample
            .as_ref()
            .map_or(0, |s| now.saturating_sub(s.end).max(0) as u64);
        if self.sample.as_ref().is_some_and(|s| now < s.end) {
            self.policy.dirty = true;
        }
        self.retry_mono = self.retry_at.map(|at| {
            mono + Duration::from_millis(at.saturating_sub(now).clamp(0, self.policy.age()) as u64)
        });
        self.final_mono = self.policy.final_until.map(|at| {
            mono + Duration::from_millis(
                at.saturating_sub(now).clamp(0, policy::FINAL_WINDOW) as u64
            )
        });
    }
    fn deadline(&self, mono: Instant) -> Option<Instant> {
        if self.policy.dirty
            || self.error.is_some()
            || (matches!(self.policy.life, Life::Closed(_)) && self.policy.final_until.is_some())
        {
            return Some(mono);
        }
        self.sampled_mono
            .map(|at| {
                at + Duration::from_millis(
                    (self.policy.age() as u64).saturating_sub(self.age_at_bind),
                )
            })
            .or(self.sample.as_ref().map(|_| mono))
    }
    fn due(&self, now: i64, mono: Instant) -> bool {
        self.sample.is_none()
            || self.policy.dirty
            || self.deadline(mono).is_some_and(|at| mono >= at)
            || self
                .sample
                .as_ref()
                .is_some_and(|s| now.saturating_sub(s.end) >= self.policy.age())
            || (matches!(self.policy.life, Life::Closed(_))
                && self.policy.final_until.is_some()
                && self.final_mono.is_none_or(|at| mono <= at))
    }
    fn fail(&mut self, reason: &str, now: i64, mono: Instant) {
        let failure = RootFailure::from_reason(reason);
        let delay = if matches!(
            failure,
            RootFailure::ResourceBound | RootFailure::DepthBound | RootFailure::NumericOverflow
        ) {
            self.policy.age()
        } else {
            300_000
        };
        self.error = Some(failure);
        self.failure_stage = None;
        self.resource_limit = None;
        self.last_attempt = Some(now);
        self.retry_at = Some(now.saturating_add(delay));
        self.retry_mono = Some(mono + Duration::from_millis(delay as u64));
    }
    fn selectable(&self, now: i64, mono: Instant) -> bool {
        let retry_due = self.retry_at.is_none_or(|at| {
            now >= at
                || self.retry_mono.is_some_and(|at| mono >= at)
                || self.last_attempt.is_some_and(|last| now < last)
        });
        retry_due && (self.error.is_some() || self.due(now, mono))
    }
}
struct Walking {
    key: String,
    walker: Session,
    start: i64,
    end: i64,
    last_wall: i64,
    clock_changed: bool,
    identity: Node,
    content_revision: u64,
}
#[derive(Default)]
pub(in super::super::super) struct RootSession {
    binding: Option<(PathBuf, u64, Option<PathBuf>, Option<PathBuf>)>,
    physical_binding: Option<Vec<Option<PhysicalIdentity>>>,
    records: BTreeMap<String, Record>,
    directory_index: Rc<RefCell<DirectoryIndex>>,
    shared_recognition: Rc<RefCell<SharedRecognition>>,
    catalog: Option<Catalog>,
    task_paths: BTreeMap<(String, String), PathBuf>,
    ambiguous_tasks: HashSet<(String, String)>,
    category_errors: [Option<&'static str>; 6],
    empty_checked: [Option<i64>; 6],
    cursors: Vec<Walking>,
    ordinal: u64,
    initialized: bool,
    bootstrapped: bool,
    next_hint: usize,
    life_hints: BTreeMap<PathBuf, (Node, Life)>,
    worktree_hints: BTreeMap<String, (i64, Instant, Option<PathBuf>)>,
    last_wall: Option<i64>,
    last_mono: Option<Instant>,
    catalog_checked_at: Option<i64>,
    catalog_due_mono: Option<Instant>,
    cache: Option<cache::Cache>,
    cache_status: &'static str,
    checkpoint_dirty: bool,
    shallow: shallow::Observer,
}
fn open_small(path: &Path, cap: u64) -> Option<File> {
    let parent = pin(path.parent()?).ok()?;
    let name = CString::new(path.file_name()?.as_bytes()).ok()?;
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
        )
    };
    if fd < 0 {
        return None;
    }
    use std::os::fd::FromRawFd;
    let file = unsafe { File::from_raw_fd(fd) };
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > cap {
        return None;
    }
    Some(file)
}
fn read_small(path: &Path, cap: u64) -> Option<String> {
    use std::io::Read;
    let file = open_small(path, cap)?;
    let mut text = String::new();
    file.take(cap + 1).read_to_string(&mut text).ok()?;
    (text.len() as u64 <= cap).then_some(text)
}
impl RootSession {
    fn remove_record(&mut self, key: &str) {
        self.cursors.retain(|w| w.key != key);
        if let Some(record) = self.records.remove(key) {
            if let Some(sample) = record.sample {
                self.directory_index
                    .borrow_mut()
                    .remove(key, &sample.directories);
                self.shared_recognition.borrow_mut().remove(&sample.shared);
            }
        }
        self.worktree_hints.remove(key);
    }
    fn rebuild_directory_index(&mut self) -> Result<(), &'static str> {
        self.ordinal = self
            .records
            .values()
            .map(|r| {
                r.policy
                    .selected
                    .max(r.sample.as_ref().map_or(0, |s| s.sequence))
            })
            .max()
            .unwrap_or(0);
        self.directory_index = Rc::default();
        self.shared_recognition = Rc::default();
        for (key, r) in &self.records {
            if let Some(s) = &r.sample {
                self.directory_index
                    .borrow_mut()
                    .replace(key, &[], &s.directories)?;
                self.shared_recognition.borrow_mut().prepare(&s.shared)?;
                self.shared_recognition.borrow_mut().apply(&[], &s.shared);
            }
        }
        Ok(())
    }
    fn admit(&mut self, desc: Descriptor) -> Result<(), &'static str> {
        let key = desc.key();
        let bytes = self
            .records
            .values()
            .map(|r| r.desc.path.capacity())
            .sum::<usize>();
        let old_bytes = self.records.get(&key).map_or(0, |r| r.desc.path.capacity());
        if bytes
            .saturating_sub(old_bytes)
            .saturating_add(desc.path.capacity())
            > MAX_ROOT_PATH_BYTES
        {
            return Err("resource-bound");
        }
        if !self.records.contains_key(&key) && self.records.len() >= MAX_ROOTS {
            return Err("resource-bound");
        }
        if self
            .records
            .get(&key)
            .is_some_and(|r| !r.desc.identity.same_directory(desc.identity))
        {
            self.remove_record(&key);
            self.checkpoint_dirty = true;
        }
        let record = self.records.entry(key.clone()).or_insert_with(|| Record {
            desc: desc.clone(),
            sample: None,
            policy: Policy::default(),
            admitted: true,
            error: None,
            failure_stage: None,
            resource_limit: None,
            last_attempt: None,
            retry_at: None,
            sampled_mono: None,
            age_at_bind: 0,
            retry_mono: None,
            final_mono: None,
            content_revision: 0,
        });
        // A surviving recursive root is not evidence that its contents are
        // unchanged. Compare against the sample, not the last catalog
        // descriptor: partial catalogs/reloads must not consume the dirty hint.
        if matches!(desc.category, 0..=3 | 5)
            && !desc.container
            && record
                .sample
                .as_ref()
                .is_some_and(|s| s.identity.stamp != desc.identity.stamp)
        {
            record.policy.dirty = true;
            record.content_revision = record.content_revision.saturating_add(1);
            self.checkpoint_dirty = true;
        }
        record.desc = desc;
        record.admitted = true;
        Ok(())
    }
    fn root_sample_lease(&self, desc: &Descriptor) -> Result<Vec<File>, &'static str> {
        if desc.category >= 4 || desc.container {
            return Ok(vec![]);
        }
        let mut paths = Vec::with_capacity(3);
        if matches!(desc.category, 2 | 3) {
            let workspace = &self.binding.as_ref().ok_or("catalog-error")?.0;
            paths.push(workspace.join(if desc.category == 2 {
                "epics"
            } else {
                "artifacts"
            }));
            if desc.category == 2 {
                paths.push(desc.path.parent().ok_or("catalog-error")?.to_owned());
            }
        }
        paths.push(desc.path.clone());
        let mut leases = Vec::with_capacity(3);
        for path in paths {
            let file = pin(&path).map_err(io_reason)?;
            if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) } != 0 {
                return Err("filesystem-changed");
            }
            let original = Node::file(&file).map_err(io_reason)?;
            let current = pin(&path).and_then(|f| Node::file(&f)).map_err(io_reason)?;
            if !original.same_directory(current) {
                return Err("filesystem-changed");
            }
            leases.push(file);
        }
        Ok(leases)
    }
    /// Observe the allocator/cleanup task-inode transaction only at sample
    /// boundaries. Never wait or hold a lease across a walk; cleanup keeps its
    /// independent authority. The helper advances the root stamp under EX before
    /// effects, so a partial/crashed mutation cannot race a fresh cache sample.
    fn scratch_sample_lease(&self, desc: &Descriptor) -> Result<Option<File>, &'static str> {
        if desc.category != 5 || desc.container {
            return Ok(None);
        }
        let Some((workspace, _, _, _)) = &self.binding else {
            return Err("catalog-error");
        };
        if self.category_errors[2].is_some()
            || self.catalog.as_ref().is_some_and(|c| !c.tasks_complete)
        {
            return Err("catalog-error"); // an incomplete owner inventory is not absence
        }
        let Some((_, task)) = self
            .task_paths
            .iter()
            .find(|((epic, task), _)| desc.path == workspace.join("tmp").join(epic).join(task))
        else {
            return Ok(None); // no canonical cleanup owner (e.g. an orphan root)
        };
        let file = pin(task).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "catalog-error" // missing owner is not disappearance of the measured scratch root
            } else {
                io_reason(error)
            }
        })?;
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) } != 0 {
            return Err("filesystem-changed");
        }
        Ok(Some(file))
    }
    fn commit(
        &mut self,
        key: &str,
        mut sample: Sample,
        attempted_at: i64,
        mono: Instant,
    ) -> Result<(), &'static str> {
        let desc = &self.records.get(key).ok_or("catalog-error")?.desc;
        let _lease = self.scratch_sample_lease(desc)?;
        let _root_lease = self.root_sample_lease(desc)?;
        let content_changed = if matches!(desc.category, 0..=3 | 5) && !desc.container {
            let current = pin(&desc.path)
                .and_then(|f| Node::file(&f))
                .map_err(io_reason)?;
            if !current.same_directory(sample.identity) {
                return Err("filesystem-changed");
            }
            current.stamp != sample.identity.stamp
        } else {
            false
        };
        self.ordinal = self
            .ordinal
            .checked_add(1)
            .filter(|n| *n <= MAX_BYTES)
            .ok_or("resource-bound")?;
        sample.sequence = self.ordinal;
        sample
            .shared
            .sort_by_key(|m| (m.node.identity(), m.category));
        sample.directories.sort_unstable();
        // Validate the whole prospective generation before replacing either the
        // root or its memberships. A rejected stage cannot corrupt old totals.
        aggregate(self.records.iter().filter_map(|(k, r)| {
            if k == key {
                Some((k.as_str(), &sample))
            } else {
                r.sample.as_ref().map(|s| (k.as_str(), s))
            }
        }))?;
        let record = self.records.get_mut(key).ok_or("catalog-error")?;
        let old_dirs = record
            .sample
            .as_ref()
            .map_or(&[][..], |s| s.directories.as_slice());
        let old_shared = record
            .sample
            .as_ref()
            .map_or(&[][..], |s| s.shared.as_slice());
        self.directory_index
            .borrow_mut()
            .prepare(key, old_dirs, &sample.directories)?;
        self.shared_recognition
            .borrow_mut()
            .prepare(&sample.shared)?;
        self.directory_index
            .borrow_mut()
            .apply(key, old_dirs, &sample.directories);
        self.shared_recognition
            .borrow_mut()
            .apply(old_shared, &sample.shared);
        if record.desc.container
            && record.sample.as_ref().is_some_and(|old| {
                old.non_shared_sample_bytes == sample.non_shared_sample_bytes
                    && old.shared == sample.shared
                    && old.identity.same_directory(sample.identity)
            })
        {
            self.checkpoint_dirty |= record.error.is_some()
                || record.retry_at.is_some()
                || record
                    .sample
                    .as_ref()
                    .is_some_and(|old| old.clock_changed != sample.clock_changed);
            record.sample = Some(sample);
            record.error = None;
            record.failure_stage = None;
            record.resource_limit = None;
            record.retry_at = None;
            record.retry_mono = None;
            record.sampled_mono = Some(mono);
            record.age_at_bind = 0;
            return Ok(());
        }
        record.last_attempt = Some(attempted_at);
        record.sample = Some(sample);
        record.error = None;
        record.failure_stage = None;
        record.resource_limit = None;
        record.retry_at = None;
        record.retry_mono = None;
        record.final_mono = None;
        record.sampled_mono = Some(mono);
        record.age_at_bind = 0;
        record.policy.complete();
        // Finish this finite interval even during churn, but never promote a
        // pre-invalidation walk to current. The next ordinary opportunity
        // replaces it; no equal-sweep/quiet-interval completion requirement.
        record.policy.dirty |= content_changed;
        self.checkpoint_dirty = true;
        Ok(())
    }
    fn lifecycle(
        &mut self,
        desc: &Descriptor,
        now: i64,
        mono: Instant,
        bytes: &mut usize,
    ) -> Option<Life> {
        if desc.container {
            return Some(Life::Unknown);
        }
        let parts: Vec<_> = desc
            .path
            .components()
            .filter_map(|c| {
                if let Component::Normal(n) = c {
                    n.to_str()
                } else {
                    None
                }
            })
            .collect();
        let owner = if desc.category == 5 && parts.len() >= 2 {
            self.task_paths
                .get(&(
                    parts[parts.len() - 2].to_owned(),
                    parts[parts.len() - 1].to_owned(),
                ))
                .cloned()
        } else if desc.category == 2 && self.task_paths.values().any(|p| *p == desc.path) {
            Some(desc.path.clone())
        } else {
            None
        };
        let owner = if desc.category == 1 {
            let key = desc.key();
            if self
                .worktree_hints
                .get(&key)
                .is_none_or(|(at, checked, _)| {
                    now < *at
                        || now.saturating_sub(*at) >= policy::UNKNOWN_AGE
                        || mono.saturating_duration_since(*checked)
                            >= Duration::from_millis(policy::UNKNOWN_AGE as u64)
                })
            {
                if *bytes < 40960 {
                    return None;
                }
                *bytes -= 40960;
                let path = self.binding.as_ref().and_then(|(workspace, _, repos, _)| {
                    repos
                        .as_ref()
                        .and_then(|repos| policy::worktree_task(desc, workspace, repos))
                });
                self.worktree_hints.insert(key.clone(), (now, mono, path));
            }
            self.worktree_hints
                .get(&key)
                .and_then(|(_, _, p)| p.clone())
                .filter(|p| self.task_paths.values().any(|known| known == p))
        } else {
            owner
        };
        match owner {
            Some(path) => policy::task_life_cached(&path, &mut self.life_hints, bytes),
            None => Some(Life::Unknown),
        }
    }
    fn bounds(&self, key: &str) -> (usize, usize, usize) {
        let mut directories = 0usize;
        let mut memberships = 0usize;
        let mut streams = 3usize;
        for w in &self.cursors {
            if w.key != key {
                directories = directories.saturating_add(w.walker.directories.len());
                memberships = memberships.saturating_add(w.walker.shared.len());
                streams = streams.saturating_add(w.walker.frame_count());
            }
        }
        (
            MAX_FRAMES.saturating_sub(streams),
            MAX_DIRECTORY_IDS.saturating_sub(directories),
            MAX_IDENTITIES.saturating_sub(memberships),
        )
    }
    fn start(&self, key: &str, now: i64) -> Result<Walking, &'static str> {
        let record = self.records.get(key).ok_or("catalog-error")?;
        let _lease = self.scratch_sample_lease(&record.desc)?;
        let _root_lease = self.root_sample_lease(&record.desc)?;
        let file = pin(&record.desc.path).map_err(io_reason)?;
        let identity = Node::file(&file).map_err(io_reason)?;
        if !identity.same_directory(record.desc.identity) {
            return Err("filesystem-changed");
        }
        let binding = self.binding.clone().ok_or("catalog-error")?;
        let (frames, directories, shared) = self.bounds(key);
        let mut walker = Session {
            binding: Some(binding.clone()),
            retain_completed: true,
            scratch_root: Some(binding.0.join("tmp")),
            rows: std::array::from_fn(|_| Category::empty()),
            frame_limit: Some(frames),
            directory_limit: Some(directories),
            shared_limit: Some(shared),
            directories: DirectorySet::bound(self.directory_index.clone(), Arc::from(key)),
            shared: SharedMap::bound(self.shared_recognition.clone()),
            ..Session::default()
        };
        // Preserve all six canonical slots in the mature walker. Only one
        // physically admitted data unit is live; discovery belongs to Catalog.
        walker.units = [0, 1, 2, 3, 5]
            .into_iter()
            .map(|category| Unit {
                root: None,
                category,
                started: true,
                done: true,
                frames: vec![],
            })
            .collect();
        let unit = if record.desc.category == 5 {
            4
        } else {
            record.desc.category
        };
        walker.units[unit].root = Some(record.desc.path.clone());
        walker.units[unit].done = false;
        walker.push(
            unit,
            file,
            record.desc.path.clone(),
            record.desc.category,
            0,
            0,
        )?;
        Ok(Walking {
            key: key.to_owned(),
            walker,
            start: now,
            end: now,
            last_wall: now,
            clock_changed: false,
            identity,
            content_revision: record.content_revision,
        })
    }
    pub(in super::super::super) fn cycle(
        &mut self,
        workspace: &Path,
        generation: u64,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        cancelled: &AtomicBool,
    ) -> Cycle {
        let cache =
            crate::workspace_ops::pivan_app_support_dir().map(|p| p.join("storage-usage-cache"));
        self.cycle_with_clock(
            workspace,
            generation,
            repositories,
            worktrees,
            cancelled,
            || chrono::Utc::now().timestamp_millis(),
            Instant::now,
            None,
            cache.as_deref(),
        )
    }
    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    fn cycle_at(
        &mut self,
        workspace: &Path,
        generation: u64,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        cancelled: &AtomicBool,
        now: i64,
        budget: Option<usize>,
        cache_dir: Option<&Path>,
    ) -> Cycle {
        let mono = self
            .last_mono
            .zip(self.last_wall)
            .map(|(at, previous)| {
                at.checked_add(Duration::from_millis(
                    now.saturating_sub(previous).max(0) as u64
                ))
                .unwrap_or(at)
            })
            .unwrap_or_else(Instant::now);
        self.cycle_with_clock(
            workspace,
            generation,
            repositories,
            worktrees,
            cancelled,
            || now,
            || mono,
            budget,
            cache_dir,
        )
    }
    #[allow(clippy::too_many_arguments)]
    fn cycle_with_clock(
        &mut self,
        workspace: &Path,
        generation: u64,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        cancelled: &AtomicBool,
        wall_clock: impl Fn() -> i64,
        monotonic: impl Fn() -> Instant,
        budget: Option<usize>,
        cache_dir: Option<&Path>,
    ) -> Cycle {
        let now = wall_clock();
        let mono = monotonic();
        let work_started = Instant::now();
        if cancelled.load(Ordering::Acquire) {
            self.cursors.clear();
            self.shallow = shallow::Observer::default();
            self.catalog = None;
            self.catalog_checked_at = None;
            self.catalog_due_mono = None;
            for r in self.records.values_mut() {
                r.admitted = false;
            }
            return Cycle {
                rows: std::array::from_fn(|_| Category::unknown()),
                stage: "collecting",
                cause: "cancelled",
                steps: 0,
                covered_steps: 0,
                shared_inodes: 0,
                unresolved_shared: 0,
                outcome: "cancelled",
                churn_observed: false,
                refresh: None,
            };
        }
        let binding = (
            workspace.to_owned(),
            generation,
            repositories.map(Path::to_owned),
            worktrees.map(Path::to_owned),
        );
        let mut resolution_error = false;
        let physical: Vec<_> = [Some(workspace), repositories, worktrees]
            .into_iter()
            .map(|path| {
                path.filter(|p| {
                    p.as_os_str().len() <= MAX_PATH && p.is_absolute() && *p != Path::new("/")
                })
                .and_then(|p| match pin(p).and_then(|f| Node::file(&f)) {
                    Ok(n) => Some((n.device, n.inode, n.birth)),
                    Err(e) => {
                        if e.kind() != std::io::ErrorKind::NotFound {
                            resolution_error = true;
                        }
                        None
                    }
                })
            })
            .collect();
        if self.binding.as_ref() != Some(&binding)
            || (!resolution_error && self.physical_binding.as_ref() != Some(&physical))
        {
            *self = Self::default();
            self.binding = Some(binding);
            self.physical_binding = Some(physical);
            self.cache_status = "memory-only";
            if let Some(path) = cache_dir {
                match cache::Cache::open(path, workspace, repositories, worktrees) {
                    Ok(mut cache) => {
                        if let Ok(records) = cache.load_cancelled(cancelled) {
                            self.records = records;
                            for r in self.records.values_mut() {
                                r.rebase(now, mono);
                            }
                            if self.rebuild_directory_index().is_err() {
                                self.records.clear();
                                self.directory_index = Rc::default();
                                self.shared_recognition = Rc::default();
                                cache.state = "rejected";
                            }
                        }
                        self.cache_status = cache.state;
                        self.cache = Some(cache);
                    }
                    Err(reason) => self.cache_status = reason,
                }
            }
        }
        let roots: Vec<_> = [
            Some(workspace.join("epics")),
            Some(workspace.join("artifacts")),
            Some(workspace.join("tmp")),
            repositories.map(Path::to_owned),
            worktrees.map(Path::to_owned),
        ]
        .into_iter()
        .flatten()
        .collect();
        let unsafe_scope = !workspace.is_absolute()
            || workspace == Path::new("/")
            || workspace.as_os_str().len() > MAX_PATH
            || roots.iter().any(|p| {
                !p.is_absolute()
                    || p == Path::new("/")
                    || p.as_os_str().len() > MAX_PATH
                    || p.components()
                        .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
            })
            || roots.iter().enumerate().any(|(i, a)| {
                roots
                    .iter()
                    .skip(i + 1)
                    .any(|b| a.starts_with(b) || b.starts_with(a))
            });
        let bootstrap = !self.bootstrapped;
        let max = budget.unwrap_or(if bootstrap {
            BOOTSTRAP_STEPS
        } else {
            MAINTENANCE_STEPS
        });
        let duration = if bootstrap {
            BOOTSTRAP_TIME
        } else {
            MAINTENANCE_TIME
        };
        let started = work_started;
        let (mut steps, mut refreshed, mut removed) = (0, 0, 0);
        let mut refreshed_keys = HashSet::new();
        let mut cycle_churn = false;
        let mut cause = "no-work";
        let mut failure = unsafe_scope;
        if unsafe_scope {
            cause = "unsafe-or-unreadable";
        }
        if self.catalog.is_none()
            && !unsafe_scope
            && self.catalog_checked_at.is_none_or(|at| {
                now < at
                    || now.saturating_sub(at) >= 300_000
                    || self.catalog_due_mono.is_some_and(|at| mono >= at)
            })
        {
            self.task_paths.clear();
            self.ambiguous_tasks.clear();
            for record in self.records.values_mut() {
                record.admitted = false;
            }
            self.catalog = Some(Catalog::new(
                workspace,
                repositories,
                worktrees,
                self.shared_recognition.clone(),
            ));
        }
        for _ in 0..CATALOG_STEPS.min(max) {
            if self.catalog.is_none() {
                break;
            }
            if unsafe_scope || cancelled.load(Ordering::Acquire) || started.elapsed() >= duration {
                break;
            }
            steps += 1;
            let event_at = wall_clock();
            let event = self
                .catalog
                .as_mut()
                .ok_or("catalog-error")
                .and_then(|c| c.step(event_at));
            let mut catalog_reason = None;
            match event {
                Ok(event) => {
                    if let Some(prefix) = event.gone {
                        let gone: Vec<_> = self
                            .records
                            .iter()
                            .filter(|(_, r)| r.desc.path.starts_with(&prefix))
                            .map(|(key, _)| key.clone())
                            .collect();
                        cycle_churn |= !gone.is_empty();
                        removed += gone.len();
                        self.checkpoint_dirty |= !gone.is_empty();
                        for key in gone {
                            self.remove_record(&key);
                        }
                        self.task_paths.retain(|_, p| !p.starts_with(&prefix));
                    }
                    if let Some((key, path)) = event.task {
                        if self.task_paths.get(&key).is_some_and(|p| *p != path) {
                            self.task_paths.remove(&key);
                            self.ambiguous_tasks.insert(key);
                        } else if !self.ambiguous_tasks.contains(&key) {
                            self.task_paths.insert(key, path);
                        }
                    }
                    for desc in event.roots {
                        if let Err(e) = self.admit(desc) {
                            cause = e;
                            failure = true;
                            catalog_reason = Some(e);
                            break;
                        }
                    }
                    if let Some((desc, sample)) = event.sample {
                        if let Err(e) = self.commit(&desc.key(), sample, event_at, monotonic()) {
                            cause = e;
                            failure = true;
                            catalog_reason = Some(e);
                        }
                    }
                }
                Err(e) => {
                    cause = e;
                    failure = true;
                    catalog_reason = Some(e);
                }
            }
            cycle_churn |= self.catalog.as_ref().is_some_and(|c| c.churn);
            if let Some(reason) = catalog_reason {
                if let Some(c) = &mut self.catalog {
                    c.abandon_current();
                    self.category_errors[c.last_category] = Some(reason);
                    for r in self
                        .records
                        .values_mut()
                        .filter(|r| r.desc.category == c.last_category)
                    {
                        r.admitted = false;
                    }
                }
            }
            if self.catalog.as_ref().is_some_and(|c| c.complete) {
                let Some(c) = self.catalog.take() else {
                    cause = "catalog-error";
                    failure = true;
                    break;
                };
                {
                    self.catalog_checked_at = Some(event_at);
                    self.catalog_due_mono = Some(monotonic() + Duration::from_secs(300));
                    let before = self.records.len();
                    let absent: Vec<_> = self
                        .records
                        .iter()
                        .filter(|(k, r)| {
                            c.completed_categories[r.desc.category] && !c.seen.contains(*k)
                        })
                        .map(|(k, _)| k.clone())
                        .collect();
                    for key in absent {
                        let record = &self.records[&key];
                        let inadmissible_residual = record.desc.category <= 1
                            && !record.desc.container
                            && !matches!(pin(&record.desc.path), Err(e) if e.kind() == std::io::ErrorKind::NotFound);
                        if inadmissible_residual {
                            if let Some(record) = self.records.get_mut(&key) {
                                record.admitted = false;
                                record.fail("unsafe-or-unreadable", event_at, monotonic());
                            }
                            self.checkpoint_dirty = true;
                        } else {
                            self.remove_record(&key);
                        }
                    }
                    self.cursors
                        .retain(|w| self.records.get(&w.key).is_some_and(|r| r.admitted));
                    self.worktree_hints
                        .retain(|key, _| self.records.contains_key(key));
                    if !c.failed {
                        self.life_hints
                            .retain(|p, _| self.task_paths.values().any(|known| known == p));
                    }
                    removed = before - self.records.len();
                    self.initialized |= !c.failed;
                    for i in [0, 1, 2, 3, 5] {
                        if c.completed_categories[i] {
                            self.category_errors[i] = None;
                            if !self.records.values().any(|r| r.desc.category == i) {
                                self.empty_checked[i] = Some(now);
                                if i == 5 {
                                    self.empty_checked[4] = Some(now);
                                }
                            }
                        }
                    }
                    self.checkpoint_dirty |= removed > 0;
                }
                break;
            }
        }
        if repositories.is_none() {
            self.category_errors[0] = Some("unsafe-or-unreadable");
        }
        if worktrees.is_none() {
            self.category_errors[1] = Some("unsafe-or-unreadable");
        }
        if let Some(error) = self.category_errors.iter().flatten().next() {
            failure = true;
            cause = error;
        }
        // Wall clock is only historical age. Policy selection is completion-
        // delayed by the owner's monotonic clock, including after rollback.
        let rollback = self.last_wall.is_some_and(|previous| now < previous);
        let clock_shift = rollback
            || self
                .last_wall
                .zip(self.last_mono)
                .is_some_and(|(previous, at)| {
                    let elapsed = mono
                        .saturating_duration_since(at)
                        .as_millis()
                        .min(i64::MAX as u128) as i64;
                    now.saturating_sub(previous)
                        .saturating_sub(elapsed)
                        .unsigned_abs()
                        > 1000
                });
        self.last_wall = Some(now);
        self.last_mono = Some(mono);
        if clock_shift {
            for r in self.records.values_mut() {
                if let Some(sample) = &mut r.sample {
                    if !sample.clock_changed {
                        sample.clock_changed = true;
                        self.checkpoint_dirty = true;
                    }
                }
                if rollback && !r.desc.container {
                    r.policy.dirty = true;
                }
            }
        }
        let expired: HashSet<_> = self
            .records
            .iter_mut()
            .filter_map(|(key, r)| {
                if r.sample.is_some()
                    && r.policy.final_until.is_some_and(|until| {
                        now > until || r.final_mono.is_some_and(|at| mono >= at)
                    })
                {
                    r.policy.final_until = None;
                    r.final_mono = None;
                    Some(key.clone())
                } else {
                    None
                }
            })
            .collect();
        if !expired.is_empty() {
            self.checkpoint_dirty = true;
            self.cursors.retain(|w| !expired.contains(&w.key));
        }
        let keys: Vec<_> = self.records.keys().cloned().collect();
        let count = keys.len();
        let hint_steps = (max - steps) / 4;
        let mut hint_bytes = 16 * 1024 * 1024;
        let mut hint_reads = 0;
        let mut hint_deferred = 0;
        let mut hint_positions = 0;
        for offset in 0..count {
            if hint_reads >= hint_steps
                || cancelled.load(Ordering::Acquire)
                || started.elapsed() >= duration / 4
            {
                break;
            }
            hint_positions += 1;
            let key = &keys[(self.next_hint + offset) % keys.len()];
            let r = &self.records[key];
            if r.desc.container
                || !r.admitted
                || (matches!(r.desc.category, 1 | 5)
                    && (self.category_errors[2].is_some()
                        || self.catalog.as_ref().is_some_and(|c| !c.tasks_complete)))
            {
                continue;
            }
            let desc = r.desc.clone();
            steps += 1;
            hint_reads += 1;
            let Some(hint) = self.lifecycle(&desc, now, mono, &mut hint_bytes) else {
                hint_deferred += 1;
                continue;
            };
            if let Some(r) = self.records.get_mut(key) {
                self.checkpoint_dirty |= r.policy.life != hint;
                let reset_retry = matches!(&hint, Life::Active)
                    || matches!(&hint,Life::Closed(episode) if r.policy.final_episode.as_ref()!=Some(episode));
                if reset_retry && r.policy.life != hint {
                    r.retry_at = None;
                    r.retry_mono = None;
                }
                let old_final = r.policy.final_until;
                r.policy.hint(hint, now);
                if old_final != r.policy.final_until {
                    r.final_mono = r.policy.final_until.map(|until| {
                        mono + Duration::from_millis(
                            until.saturating_sub(now).clamp(0, policy::FINAL_WINDOW) as u64,
                        )
                    });
                }
            }
        }
        if !keys.is_empty() {
            self.next_hint = (self.next_hint + hint_positions) % keys.len();
        }
        hint_deferred += self
            .records
            .values()
            .filter(|r| r.admitted && !r.desc.container)
            .count()
            .saturating_sub(hint_reads);
        // Use the existing shallow work allowance, never recursive observation.
        // One pass may span opportunities; an incomplete pass proves no equality.
        for _ in 0..CATALOG_STEPS.min(max.saturating_sub(steps) / 4) {
            if unsafe_scope || cancelled.load(Ordering::Acquire) || started.elapsed() >= duration {
                break;
            }
            steps += 1;
            match self.shallow.step(&mut self.records) {
                Ok(false) => break,
                Ok(true) => self.checkpoint_dirty |= self.shallow.changed,
                Err(_) => {
                    self.checkpoint_dirty |= self.shallow.changed;
                    // Admission/normal root refresh owns the truthful error. An
                    // interrupted metadata pass must not manufacture equality.
                    break;
                }
            }
        }
        let mut failed_keys = HashSet::new();
        while !unsafe_scope
            && steps < max
            && started.elapsed() < duration
            && !cancelled.load(Ordering::Acquire)
        {
            let candidate = self
                .records
                .iter()
                .filter(|(key, r)| {
                    r.admitted
                        && !r.desc.container
                        && !failed_keys.contains(*key)
                        && !refreshed_keys.contains(*key)
                        && (self.cursors.iter().any(|w| &w.key == *key) || r.selectable(now, mono))
                        && (self.cursors.iter().any(|w| &w.key == *key)
                            || self.cursors.len() < MAX_CURSORS)
                })
                .min_by_key(|(_, r)| r.policy.selected)
                .map(|(k, _)| k.clone());
            let Some(key) = candidate else {
                break;
            };
            self.ordinal = self.ordinal.saturating_add(1);
            if let Some(r) = self.records.get_mut(&key) {
                r.policy.selected = self.ordinal;
            }
            if !self.cursors.iter().any(|w| w.key == key) {
                match self.start(&key, wall_clock()) {
                    Ok(w) => {
                        steps += 1;
                        self.cursors.push(w);
                    }
                    Err("root-missing") => {
                        steps += 1;
                        self.remove_record(&key);
                        removed += 1;
                        self.checkpoint_dirty = true;
                        continue;
                    }
                    Err(e) => {
                        steps += 1;
                        cause = e;
                        failure = true;
                        failed_keys.insert(key.clone());
                        if let Some(r) = self.records.get_mut(&key) {
                            r.fail(e, now, monotonic());
                            r.failure_stage = Some("start");
                        }
                        continue;
                    }
                }
            }
            if steps >= max {
                break;
            }
            let Some(index) = self.cursors.iter().position(|w| w.key == key) else {
                cause = "catalog-error";
                failure = true;
                break;
            };
            let slice = (max - steps).min(SLICE);
            let (frames, directories, shared) = self.bounds(&key);
            let walk = &mut self.cursors[index];
            walk.walker.frame_limit = Some(frames);
            walk.walker.directory_limit = Some(directories);
            walk.walker.shared_limit = Some(shared);
            let result = walk.walker.cycle_with_budget(
                workspace,
                generation,
                repositories,
                worktrees,
                cancelled,
                slice,
                duration.saturating_sub(started.elapsed()),
            );
            let sampled_wall = wall_clock();
            walk.clock_changed |= sampled_wall < walk.last_wall;
            walk.last_wall = sampled_wall;
            walk.start = walk.start.min(sampled_wall);
            walk.end = walk.end.max(sampled_wall);
            steps += result.steps as usize;
            cycle_churn |= result.churn_observed;
            cause = result.cause;
            if result.outcome == "success" {
                let walk = self.cursors.remove(index);
                let sampled_at = wall_clock();
                let content_changed = self.records[&key].content_revision != walk.content_revision;
                let sample = Sample {
                    shallow: (self.records[&key].desc.category < 4).then_some(walk.walker.shallow),
                    identity: walk.identity,
                    start: walk.start.min(sampled_at),
                    end: walk.end.max(sampled_at),
                    sequence: 0,
                    clock_changed: walk.clock_changed,
                    non_shared_sample_bytes: std::array::from_fn(|i| {
                        walk.walker.rows[i].allocated_bytes.unwrap_or(0)
                    }),
                    shared: walk
                        .walker
                        .shared
                        .values()
                        .map(|s| Membership {
                            node: s.node,
                            category: s.owner,
                            uncertain: s.uncertain,
                        })
                        .collect(),
                    directories: walk.walker.directories.iter().copied().collect(),
                    churn: result.churn_observed,
                };
                if let Err(e) = self.commit(&key, sample, sampled_at, monotonic()) {
                    cause = e;
                    failure = true;
                    if let Some(r) = self.records.get_mut(&key) {
                        r.fail(e, now, monotonic());
                        r.failure_stage = Some("commit");
                        r.resource_limit = (e == "resource-bound").then_some("accounting");
                    }
                    failed_keys.insert(key.clone());
                } else {
                    if content_changed {
                        if let Some(record) = self.records.get_mut(&key) {
                            record.policy.dirty = true;
                        }
                    }
                    refreshed += 1;
                    refreshed_keys.insert(key.clone());
                }
            } else if result.cause == "root-missing" {
                self.cursors.remove(index);
                self.remove_record(&key);
                removed += 1;
                self.checkpoint_dirty = true;
            } else if result.outcome == "failure" || result.outcome == "cancelled" {
                let walk = self.cursors.remove(index);
                failure = true;
                if let Some(r) = self.records.get_mut(&key) {
                    r.fail(result.cause, now, monotonic());
                    r.failure_stage = Some("walk");
                    r.resource_limit = walk.walker.resource_limit;
                }
                failed_keys.insert(key.clone());
            }
            // Service all admitted due roots once, then rotate again. Continuous
            // hints cannot reset a completed root's age or selection ordinal.
            if result.steps == 0 && result.outcome == "incomplete" {
                break;
            }
            let streams: usize = self.cursors.iter().map(|w| w.walker.frame_count()).sum();
            let directories: usize = self
                .cursors
                .iter()
                .map(|w| w.walker.directories.len())
                .sum();
            let shared: usize = self.cursors.iter().map(|w| w.walker.shared.len()).sum();
            if streams > MAX_FRAMES || directories > MAX_DIRECTORY_IDS || shared > MAX_IDENTITIES {
                cause = "resource-bound";
                failure = true;
                self.cursors.clear();
                break;
            }
        }
        self.checkpoint_dirty |= !failed_keys.is_empty();
        if self.initialized && self.records.values().all(|r| r.sample.is_some()) {
            self.bootstrapped = true;
        }
        let observed_now = wall_clock();
        let observed_mono = monotonic();
        let partial: BTreeMap<_, _> = self
            .cursors
            .iter()
            .filter(|w| self.records.get(&w.key).is_some_and(|r| r.sample.is_none()))
            .map(|w| {
                (
                    w.key.clone(),
                    Sample {
                        shallow: None,
                        identity: w.identity,
                        start: w.start.min(observed_now),
                        end: w.end.max(observed_now),
                        sequence: self.ordinal.saturating_add(1),
                        clock_changed: w.clock_changed || observed_now < w.last_wall,
                        non_shared_sample_bytes: std::array::from_fn(|i| {
                            w.walker.rows[i].allocated_bytes.unwrap_or(0)
                        }),
                        shared: w
                            .walker
                            .shared
                            .values()
                            .map(|s| Membership {
                                node: s.node,
                                category: s.owner,
                                uncertain: s.uncertain,
                            })
                            .collect(),
                        directories: vec![],
                        churn: w.walker.churn_observed,
                    },
                )
            })
            .collect();
        let unresolved_categories: [bool; 6] = std::array::from_fn(|i| {
            self.records.values().any(|r| {
                r.desc.category < i && (r.sample.is_none() || !r.admitted || r.error.is_some())
            })
        });
        let totals = aggregate(self.records.iter().filter_map(|(k, r)| {
            r.sample
                .as_ref()
                .or_else(|| partial.get(k))
                .map(|s| (k.as_str(), s))
        }));
        let mut shared = 0;
        let mut uncertain = 0;
        let mut churn = cycle_churn;
        let mut rows = std::array::from_fn(|_| Category::empty());
        match totals {
            Ok(t) => {
                shared = t.shared;
                uncertain = t.uncertain;
                churn |= t.churn && refreshed > 0;
                for (i, (row, bytes)) in rows.iter_mut().zip(t.bytes).enumerate() {
                    row.allocated_bytes = Some(if unresolved_categories[i] {
                        uncertain = (uncertain + t.shared_counts[i]).min(shared);
                        bytes - t.shared_bytes[i]
                    } else {
                        bytes
                    });
                }
            }
            Err(e) => {
                failure = true;
                cause = e;
                for row in &mut rows {
                    row.allocated_bytes = None;
                }
            }
        }
        let mut pending = 0;
        let reused = self
            .records
            .iter()
            .filter(|(key, r)| {
                !r.desc.container && r.sample.is_some() && !refreshed_keys.contains(*key)
            })
            .count();
        for (i, row) in rows.iter_mut().enumerate() {
            let relevant: Vec<_> = self
                .records
                .values()
                .filter(|r| r.desc.category == i || (i == 4 && r.desc.category == 5))
                .collect();
            let unknown = relevant.iter().filter(|r| r.sample.is_none()).count();
            let historical = relevant.iter().filter(|r| !r.admitted).count();
            let oldest = relevant
                .iter()
                .filter_map(|r| {
                    r.sample
                        .as_ref()
                        .or_else(|| partial.get(&r.desc.key()))
                        .map(|s| s.start)
                })
                .min();
            let newest = relevant
                .iter()
                .filter_map(|r| {
                    r.sample
                        .as_ref()
                        .or_else(|| partial.get(&r.desc.key()))
                        .map(|s| s.end)
                })
                .max();
            let native_due = relevant
                .iter()
                .filter(|r| !r.desc.container)
                .filter_map(|r| r.deadline(observed_mono))
                .min();
            let due_at = native_due.map(|at| {
                observed_now.saturating_add(
                    at.saturating_duration_since(observed_mono)
                        .as_millis()
                        .min(i64::MAX as u128) as i64,
                )
            });
            let clock_uncertain = relevant
                .iter()
                .filter_map(|r| r.sample.as_ref().or_else(|| partial.get(&r.desc.key())))
                .any(|s| s.clock_changed);
            let due = relevant
                .iter()
                .filter(|r| {
                    !r.desc.container
                        && (r.error.is_some()
                            || r.due(observed_now, observed_mono)
                            || self.cursors.iter().any(|w| w.key == r.desc.key()))
                })
                .count();
            let mut errors = relevant
                .iter()
                .filter_map(|r| r.error.map(RootFailure::reason))
                .collect::<HashSet<_>>();
            if let Some(error) = self.category_errors[if i == 4 { 5 } else { i }] {
                errors.insert(error);
            }
            if i != 4 {
                pending += due;
            }
            let reused_roots = relevant
                .iter()
                .filter(|r| {
                    !r.desc.container
                        && r.sample.is_some()
                        && !refreshed_keys.contains(&r.desc.key())
                })
                .count();
            row.observed_at = oldest.or(if relevant.is_empty() {
                self.empty_checked[i]
            } else {
                None
            });
            row.provenance = Some(Provenance {
                version: 1,
                oldest_at: row.observed_at,
                newest_at: newest.or(row.observed_at),
                due_at,
                roots: relevant.len(),
                unknown_roots: unknown,
                reused_roots,
                historical_roots: historical,
                native_due,
                clock_uncertain,
            });
            row.stale = due > 0 || historical > 0 || !errors.is_empty() || unsafe_scope;
            row.retained = due > 0 && relevant.iter().any(|r| r.sample.is_some());
            if unknown > 0
                || historical > 0
                || !self.initialized
                || !errors.is_empty()
                || self.catalog.is_some()
                || uncertain > 0
                || unsafe_scope
                || due > 0
            {
                row.status = "partial";
                row.reasons.push(if historical > 0 {
                    "cache-verification-pending"
                } else {
                    "coverage-pending"
                });
            }
            for error in errors {
                if row.reasons.len() < 8 {
                    row.reasons.push(error);
                }
            }
            if uncertain > 0 {
                row.reasons.push("shared-links-uncertain");
            }
            if oldest.is_none() && !relevant.is_empty() || (!self.initialized && oldest.is_none()) {
                row.allocated_bytes = None;
            }
            if clock_uncertain {
                row.reasons.push("measurement-clock-changed");
            }
            row.reasons.truncate(8);
            row.issues = row.reasons.len() as u32;
        }
        let was_cancelled = cancelled.load(Ordering::Acquire);
        if was_cancelled {
            self.cursors.clear();
            self.shallow = shallow::Observer::default();
            self.catalog = None;
            cause = "cancelled";
        }
        if uncertain > 0 {
            // Only participants already known to the ledger are implicated; no
            // external hard-link discovery. Co-refresh at later fair opportunities.
            let mut identities: HashMap<(u64, u64), Node> = HashMap::new();
            let mut changed = HashSet::new();
            for r in self.records.values() {
                if let Some(s) = &r.sample {
                    for m in &s.shared {
                        if m.uncertain {
                            changed.insert(m.node.identity());
                        }
                        if identities
                            .insert(m.node.identity(), m.node)
                            .is_some_and(|old| old != m.node)
                        {
                            changed.insert(m.node.identity());
                        }
                    }
                }
            }
            for r in self.records.values_mut() {
                if r.sample.as_ref().is_some_and(|s| {
                    s.shared
                        .iter()
                        .any(|m| changed.contains(&m.node.identity()))
                }) {
                    r.policy.dirty = true;
                }
            }
            self.checkpoint_dirty = true;
            pending = self
                .records
                .values()
                .filter(|r| {
                    !r.desc.container
                        && (r.error.is_some()
                            || r.due(observed_now, observed_mono)
                            || self.cursors.iter().any(|w| w.key == r.desc.key()))
                })
                .count();
        }
        if let Some(cache) = &mut self.cache {
            if self.checkpoint_dirty {
                cache.changed();
                self.checkpoint_dirty = false;
            }
            // One coalesced checkpoint/persistence attempt per opportunity; no
            // rescan or queue of generations merely to retry a failed write.
            if !was_cancelled {
                let _ = cache.checkpoint(&self.records, cancelled, monotonic());
            }
            self.cache_status = cache.state;
        }
        let complete = rows.iter().all(|r| r.status == "complete");
        Cycle {
            rows,
            stage: if complete { "complete" } else { "collecting" },
            cause: if failure || was_cancelled {
                cause
            } else if !complete && steps >= max {
                "entry-budget"
            } else if !complete && started.elapsed() >= duration {
                "time-budget"
            } else if pending > 0 || !complete {
                "coverage-pending"
            } else if refreshed > 0 || removed > 0 {
                "complete"
            } else {
                "no-work"
            },
            steps: steps as u64,
            covered_steps: self
                .cursors
                .iter()
                .map(|w| w.walker.sweep_steps)
                .max()
                .unwrap_or(0),
            shared_inodes: shared,
            unresolved_shared: uncertain,
            outcome: if was_cancelled {
                "cancelled"
            } else if failure {
                "failure"
            } else if complete && pending == 0 {
                "success"
            } else {
                "incomplete"
            },
            churn_observed: churn,
            refresh: Some(RefreshFacts {
                version: 1,
                mode: if bootstrap {
                    "bootstrap"
                } else {
                    "maintenance"
                },
                discovered: self.records.len(),
                refreshed,
                reused,
                removed,
                pending,
                deferred: hint_deferred,
                diagnostics: self
                    .records
                    .iter()
                    .filter_map(|(key, r)| {
                        r.error.map(
                            |error| crate::scheduler_observations::StorageRootDiagnostic {
                                root_id: key.chars().take(20).collect(),
                                cause: error.reason(),
                                stage: r.failure_stage,
                                resource_limit: r.resource_limit,
                            },
                        )
                    })
                    .chain(
                        self.category_errors
                            .iter()
                            .enumerate()
                            .filter_map(|(i, error)| {
                                error.map(|cause| {
                                    crate::scheduler_observations::StorageRootDiagnostic {
                                        root_id: format!("catalog-{i}"),
                                        cause,
                                        stage: Some("catalog"),
                                        resource_limit: None,
                                    }
                                })
                            }),
                    )
                    .take(8)
                    .collect(),
                cache_state: self.cache_status,
                cache_write_error: self.cache.as_ref().is_some_and(|c| c.write_error),
                cache_error: self.cache.as_ref().and_then(|c| c.last_error),
            }),
        }
    }
}
