use super::{
    io_reason, open_at, pin, ByCategory, Category, Cycle, Directory, Node, ScanBinding,
    ScanCategory, Session, Units, MAX_BYTES, MAX_FRAMES, MAX_PATH,
};
use accounting::{
    aggregate, Membership, Sample, MAX_DIRECTORY_IDS, MAX_IDENTITIES, MAX_ROOTS,
    MAX_ROOT_PATH_BYTES,
};
pub(super) use accounting::{DirectoryIndex, DirectorySet, SharedMap, SharedRecognition};
use catalog::{Catalog, Descriptor};
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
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
mod lifecycle;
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
            .map_or(0, |s| now.saturating_sub(s.end).max(0).unsigned_abs());
        if self.sample.as_ref().is_some_and(|s| now < s.end) {
            self.policy.dirty = true;
        }
        self.retry_mono = self
            .retry_at
            .map(|at| mono + policy::millis(at.saturating_sub(now).min(self.policy.age())));
        self.final_mono = self
            .policy
            .final_until
            .map(|at| mono + policy::millis(at.saturating_sub(now).min(policy::FINAL_WINDOW)));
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
                at + policy::millis(self.policy.age())
                    .saturating_sub(Duration::from_millis(self.age_at_bind))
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
        self.retry_mono = Some(mono + policy::millis(delay));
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
    binding: Option<ScanBinding<PathBuf>>,
    physical_binding: Option<Vec<Option<PhysicalIdentity>>>,
    records: BTreeMap<String, Record>,
    directory_index: Rc<RefCell<DirectoryIndex>>,
    shared_recognition: Rc<RefCell<SharedRecognition>>,
    catalog: Option<Catalog>,
    task_paths: BTreeMap<(String, String), PathBuf>,
    ambiguous_tasks: HashSet<(String, String)>,
    category_errors: ByCategory<Option<&'static str>>,
    empty_checked: ByCategory<Option<i64>>,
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
struct CategoryStats {
    unknown: usize,
    historical: usize,
    oldest: Option<i64>,
    newest: Option<i64>,
    native_due: Option<Instant>,
    due_at: Option<i64>,
    clock_uncertain: bool,
    due: usize,
    errors: HashSet<&'static str>,
    reused_roots: usize,
}

struct WalkerState {
    cause: &'static str,
    failure: bool,
    steps: usize,
    removed: usize,
    refreshed: usize,
    refreshed_keys: HashSet<String>,
    cycle_churn: bool,
    failed_keys: HashSet<String>,
}

impl WalkerState {
    fn new() -> Self {
        Self {
            cause: "no-work",
            failure: false,
            steps: 0,
            removed: 0,
            refreshed: 0,
            refreshed_keys: HashSet::new(),
            cycle_churn: false,
            failed_keys: HashSet::new(),
        }
    }
}

enum CursorAction {
    Continue,
    Proceed,
}

struct CycleVars {
    steps: usize,
    refreshed: usize,
    removed: usize,
    refreshed_keys: HashSet<String>,
    cycle_churn: bool,
    cause: &'static str,
    failure: bool,
    hint_deferred: usize,
}

impl CycleVars {
    fn new(unsafe_scope: bool) -> Self {
        Self {
            steps: 0,
            refreshed: 0,
            removed: 0,
            refreshed_keys: HashSet::new(),
            cycle_churn: false,
            cause: "no-work",
            failure: unsafe_scope,
            hint_deferred: 0,
        }
    }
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
        if desc.category != ScanCategory::DisposableScratch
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
        if desc.category >= ScanCategory::DisposableScratch || desc.container {
            return Ok(vec![]);
        }
        let mut paths = Vec::with_capacity(3);
        if matches!(
            desc.category,
            ScanCategory::TaskFiles | ScanCategory::Artifacts
        ) {
            let workspace = &self.binding.as_ref().ok_or("catalog-error")?.workspace;
            paths.push(workspace.join(if desc.category == ScanCategory::TaskFiles {
                "epics"
            } else {
                "artifacts"
            }));
            if desc.category == ScanCategory::TaskFiles {
                paths.push(desc.path.parent().ok_or("catalog-error")?.to_owned());
            }
        }
        paths.push(desc.path.clone());
        let mut leases = Vec::with_capacity(3);
        for path in paths {
            let file = pin(&path).map_err(io_reason)?;
            super::super::share_sample(&file)?;
            let original = Node::file(&file).map_err(io_reason)?;
            let current = pin(&path).and_then(|f| Node::file(&f)).map_err(io_reason)?;
            if !original.same_directory(current) {
                return Err("filesystem-changed");
            }
            leases.push(file);
        }
        Ok(leases)
    }
    fn scratch_sample_lease(&self, desc: &Descriptor) -> Result<Option<File>, &'static str> {
        if desc.category != ScanCategory::OtherScratch || desc.container {
            return Ok(None);
        }
        let Some(ScanBinding { workspace, .. }) = &self.binding else {
            return Err("catalog-error");
        };
        if self.category_errors[ScanCategory::TaskFiles].is_some()
            || self.catalog.as_ref().is_some_and(|c| !c.tasks_complete)
        {
            return Err("catalog-error");
        }
        let Some((_, task)) = self.task_paths.iter().find(|((epic, task), _)| {
            desc.path == workspace.join(WORKSPACE_SCRATCH_DIR).join(epic).join(task)
        }) else {
            return Ok(None);
        };
        let file = pin(task).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "catalog-error"
            } else {
                io_reason(error)
            }
        })?;
        super::super::share_sample(&file)?;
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
        let content_changed = if desc.category != ScanCategory::DisposableScratch && !desc.container
        {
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
        record.policy.dirty |= content_changed;
        self.checkpoint_dirty = true;
        Ok(())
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
            scratch_root: Some(binding.workspace.join(WORKSPACE_SCRATCH_DIR)),
            rows: ByCategory::from_fn(|_| Category::empty()),
            frame_limit: Some(frames),
            directory_limit: Some(directories),
            shared_limit: Some(shared),
            directories: DirectorySet::bound(self.directory_index.clone(), Arc::from(key)),
            shared: SharedMap::bound(self.shared_recognition.clone()),
            ..Session::default()
        };
        walker.units = Units::finished();
        let unit = record.desc.category.unit_owner();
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
            crate::app_paths::pivan_app_support_dir().map(|p| p.join("storage-usage-cache"));
        self.cycle_with_clock(
            ScanBinding::new(workspace, generation, repositories, worktrees),
            cancelled,
            || chrono::Utc::now().timestamp_millis(),
            Instant::now,
            None,
            cache.as_deref(),
        )
    }
    fn cancel_scan(&mut self, cancelled: &AtomicBool) -> Option<Cycle> {
        if cancelled.load(Ordering::Acquire) {
            self.cursors.clear();
            self.shallow = shallow::Observer::default();
            self.catalog = None;
            self.catalog_checked_at = None;
            self.catalog_due_mono = None;
            for r in self.records.values_mut() {
                r.admitted = false;
            }
            return Some(Cycle {
                rows: ByCategory::from_fn(|_| Category::unknown()),
                stage: "collecting",
                cause: "cancelled",
                steps: 0,
                covered_steps: 0,
                shared_inodes: 0,
                unresolved_shared: 0,
                outcome: "cancelled",
                churn_observed: false,
                refresh: None,
            });
        }
        None
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "RootSession reset requires binding identity and cache initialization context"
    )]
    fn reset_session_if_changed(
        &mut self,
        owned_binding: ScanBinding<PathBuf>,
        physical: Vec<Option<PhysicalIdentity>>,
        resolution_error: bool,
        cache_dir: Option<&Path>,
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        cancelled: &AtomicBool,
        now: i64,
        mono: Instant,
    ) {
        if self.binding.as_ref() != Some(&owned_binding)
            || (!resolution_error && self.physical_binding.as_ref() != Some(&physical))
        {
            *self = Self::default();
            self.binding = Some(owned_binding);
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
    }

    fn start_catalog_if_due(
        &mut self,
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        unsafe_scope: bool,
        now: i64,
        mono: Instant,
    ) {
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
    }

    fn process_catalog_completion(
        &mut self,
        removed: &mut usize,
        event_at: i64,
        now: i64,
        monotonic: &impl Fn() -> Instant,
    ) -> Result<(), &'static str> {
        let Some(c) = self.catalog.take() else {
            return Err("catalog-error");
        };
        self.catalog_checked_at = Some(event_at);
        self.catalog_due_mono = Some(monotonic() + Duration::from_secs(300));
        let before = self.records.len();
        let absent: Vec<_> = self
            .records
            .iter()
            .filter(|(k, r)| c.completed_categories[r.desc.category] && !c.seen.contains(*k))
            .map(|(k, _)| k.clone())
            .collect();
        for key in absent {
            let inadmissible_residual = self.records.get(&key).is_some_and(|record| {
                record.desc.category <= ScanCategory::Worktrees
                    && !record.desc.container
                    && !matches!(pin(&record.desc.path), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
            });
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
        *removed = before - self.records.len();
        self.initialized |= !c.failed;
        for i in ScanCategory::SWEEP {
            if c.completed_categories[i] {
                self.category_errors[i] = None;
                if !self.records.values().any(|r| r.desc.category == i) {
                    self.empty_checked[i] = Some(now);
                    if let Some(child) = i.disposable_child() {
                        self.empty_checked[child] = Some(now);
                    }
                }
            }
        }
        self.checkpoint_dirty |= *removed > 0;
        Ok(())
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "catalog scan phase requires budget, clock, and binding context parameters"
    )]
    fn run_catalog_phase(
        &mut self,
        vars: &mut CycleVars,
        unsafe_scope: bool,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        now: i64,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
    ) {
        for _ in 0..CATALOG_STEPS.min(max) {
            if self.catalog.is_none() {
                break;
            }
            if unsafe_scope || cancelled.load(Ordering::Acquire) || started.elapsed() >= duration {
                break;
            }
            vars.steps += 1;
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
                        vars.cycle_churn |= !gone.is_empty();
                        vars.removed += gone.len();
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
                            vars.cause = e;
                            vars.failure = true;
                            catalog_reason = Some(e);
                            break;
                        }
                    }
                    if let Some((desc, sample)) = event.sample {
                        if let Err(e) = self.commit(&desc.key(), sample, event_at, monotonic()) {
                            vars.cause = e;
                            vars.failure = true;
                            catalog_reason = Some(e);
                        }
                    }
                }
                Err(e) => {
                    vars.cause = e;
                    vars.failure = true;
                    catalog_reason = Some(e);
                }
            }
            vars.cycle_churn |= self.catalog.as_ref().is_some_and(|c| c.churn);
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
                if let Err(e) =
                    self.process_catalog_completion(&mut vars.removed, event_at, now, &monotonic)
                {
                    vars.cause = e;
                    vars.failure = true;
                }
                break;
            }
        }
    }

    fn handle_errors_and_clock(
        &mut self,
        vars: &mut CycleVars,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        now: i64,
        mono: Instant,
    ) {
        if repositories.is_none() {
            self.category_errors[ScanCategory::MainRepos] = Some("unsafe-or-unreadable");
        }
        if worktrees.is_none() {
            self.category_errors[ScanCategory::Worktrees] = Some("unsafe-or-unreadable");
        }
        if let Some(error) = self.category_errors.iter().flatten().next() {
            vars.failure = true;
            vars.cause = error;
        }
        let rollback = self.last_wall.is_some_and(|previous| now < previous);
        let clock_shift = rollback
            || self
                .last_wall
                .zip(self.last_mono)
                .is_some_and(|(previous, at)| {
                    let elapsed = policy::ms(mono.saturating_duration_since(at));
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
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "hint scan phase requires budget, clock, and binding context parameters"
    )]
    fn run_hint_phase(
        &mut self,
        vars: &mut CycleVars,
        now: i64,
        mono: Instant,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        unsafe_scope: bool,
    ) {
        self.clear_expired_records(now, mono);
        let keys: Vec<_> = self.records.keys().cloned().collect();
        let count = keys.len();
        let hint_steps = (max - vars.steps) / 4;
        let mut hint_bytes = 16 * 1024 * 1024;
        let mut hint_reads = 0;
        let mut hint_positions = 0;
        for offset in 0..count {
            if hint_reads >= hint_steps
                || cancelled.load(Ordering::Acquire)
                || started.elapsed() >= duration / 4
            {
                break;
            }
            hint_positions += 1;
            let Some((key, r)) = keys
                .get((self.next_hint + offset) % keys.len())
                .and_then(|key| self.records.get(key).map(|r| (key, r)))
            else {
                continue;
            };
            if r.desc.container
                || !r.admitted
                || (matches!(
                    r.desc.category,
                    ScanCategory::Worktrees | ScanCategory::OtherScratch
                ) && (self.category_errors[ScanCategory::TaskFiles].is_some()
                    || self.catalog.as_ref().is_some_and(|c| !c.tasks_complete)))
            {
                continue;
            }
            let desc = r.desc.clone();
            vars.steps += 1;
            hint_reads += 1;
            let Some(hint) = self.lifecycle(&desc, now, mono, &mut hint_bytes) else {
                vars.hint_deferred += 1;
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
                        mono + policy::millis(until.saturating_sub(now).min(policy::FINAL_WINDOW))
                    });
                }
            }
        }
        if !keys.is_empty() {
            self.next_hint = (self.next_hint + hint_positions) % keys.len();
        }
        vars.hint_deferred += self
            .records
            .values()
            .filter(|r| r.admitted && !r.desc.container)
            .count()
            .saturating_sub(hint_reads);
        for _ in 0..CATALOG_STEPS.min(max.saturating_sub(vars.steps) / 4) {
            if unsafe_scope || cancelled.load(Ordering::Acquire) || started.elapsed() >= duration {
                break;
            }
            vars.steps += 1;
            match self.shallow.step(&mut self.records) {
                Ok(false) => break,
                Ok(true) => self.checkpoint_dirty |= self.shallow.changed,
                Err(_) => {
                    self.checkpoint_dirty |= self.shallow.changed;
                    break;
                }
            }
        }
    }

    fn clear_expired_records(&mut self, now: i64, mono: Instant) {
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
    }

    fn handle_new_cursor(
        &mut self,
        key: &str,
        state: &mut WalkerState,
        now: i64,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
    ) -> CursorAction {
        match self.start(key, wall_clock()) {
            Ok(w) => {
                state.steps += 1;
                self.cursors.push(w);
                CursorAction::Proceed
            }
            Err("root-missing") => {
                state.steps += 1;
                self.remove_record(key);
                state.removed += 1;
                self.checkpoint_dirty = true;
                CursorAction::Continue
            }
            Err(e) => {
                state.steps += 1;
                state.cause = e;
                state.failure = true;
                state.failed_keys.insert(key.to_owned());
                if let Some(r) = self.records.get_mut(key) {
                    r.fail(e, now, monotonic());
                    r.failure_stage = Some("start");
                }
                CursorAction::Continue
            }
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "walk outcome handling requires commit context, clock, and mutable walker state"
    )]
    fn handle_walk_outcome(
        &mut self,
        key: &str,
        index: usize,
        result: &Cycle,
        state: &mut WalkerState,
        now: i64,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
    ) {
        if result.outcome == "success" {
            let walk = self.cursors.remove(index);
            let sampled_at = wall_clock();
            let (content_changed, shallow) =
                self.records.get(key).map_or((false, None), |record| {
                    (
                        record.content_revision != walk.content_revision,
                        (record.desc.category < ScanCategory::DisposableScratch)
                            .then_some(walk.walker.shallow),
                    )
                });
            let sample = Sample {
                shallow,
                identity: walk.identity,
                start: walk.start.min(sampled_at),
                end: walk.end.max(sampled_at),
                sequence: 0,
                clock_changed: walk.clock_changed,
                non_shared_sample_bytes: ByCategory::from_fn(|i| {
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
            if let Err(e) = self.commit(key, sample, sampled_at, monotonic()) {
                state.cause = e;
                state.failure = true;
                if let Some(r) = self.records.get_mut(key) {
                    r.fail(e, now, monotonic());
                    r.failure_stage = Some("commit");
                    r.resource_limit = (e == "resource-bound").then_some("accounting");
                }
                state.failed_keys.insert(key.to_owned());
            } else {
                if content_changed {
                    if let Some(record) = self.records.get_mut(key) {
                        record.policy.dirty = true;
                    }
                }
                state.refreshed += 1;
                state.refreshed_keys.insert(key.to_owned());
            }
        } else if result.cause == "root-missing" {
            self.cursors.remove(index);
            self.remove_record(key);
            state.removed += 1;
            self.checkpoint_dirty = true;
        } else if result.outcome == "failure" || result.outcome == "cancelled" {
            let walk = self.cursors.remove(index);
            state.failure = true;
            if let Some(r) = self.records.get_mut(key) {
                r.fail(result.cause, now, monotonic());
                r.failure_stage = Some("walk");
                r.resource_limit = walk.walker.resource_limit;
            }
            state.failed_keys.insert(key.to_owned());
        }
    }

    fn cursor_resource_limit_reached(&mut self, state: &mut WalkerState) -> bool {
        let streams: usize = self.cursors.iter().map(|w| w.walker.frame_count()).sum();
        let directories: usize = self
            .cursors
            .iter()
            .map(|w| w.walker.directories.len())
            .sum();
        let shared: usize = self.cursors.iter().map(|w| w.walker.shared.len()).sum();
        if streams > MAX_FRAMES || directories > MAX_DIRECTORY_IDS || shared > MAX_IDENTITIES {
            state.cause = "resource-bound";
            state.failure = true;
            self.cursors.clear();
            return true;
        }
        false
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "walker phase requires budget, clock, and binding context parameters"
    )]
    fn run_walker_phase(
        &mut self,
        vars: &mut CycleVars,
        unsafe_scope: bool,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        now: i64,
        mono: Instant,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
        binding: ScanBinding<&Path>,
    ) {
        let mut state = WalkerState::new();
        while !unsafe_scope
            && state.steps < max
            && started.elapsed() < duration
            && !cancelled.load(Ordering::Acquire)
        {
            let candidate = self
                .records
                .iter()
                .filter(|(key, r)| {
                    r.admitted
                        && !r.desc.container
                        && !state.failed_keys.contains(*key)
                        && !state.refreshed_keys.contains(*key)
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
                if let CursorAction::Continue =
                    self.handle_new_cursor(&key, &mut state, now, wall_clock, monotonic)
                {
                    continue;
                }
            }
            if state.steps >= max {
                break;
            }
            let Some(index) = self.cursors.iter().position(|w| w.key == key) else {
                state.cause = "catalog-error";
                state.failure = true;
                break;
            };
            let slice = (max - state.steps).min(SLICE);
            let (frames, directories, shared) = self.bounds(&key);
            let Some(walk) = self.cursors.get_mut(index) else {
                state.cause = "catalog-error";
                state.failure = true;
                break;
            };
            walk.walker.frame_limit = Some(frames);
            walk.walker.directory_limit = Some(directories);
            walk.walker.shared_limit = Some(shared);
            let result = walk.walker.cycle_with_budget(
                binding,
                cancelled,
                slice,
                duration.saturating_sub(started.elapsed()),
            );
            let sampled_wall = wall_clock();
            walk.clock_changed |= sampled_wall < walk.last_wall;
            walk.last_wall = sampled_wall;
            walk.start = walk.start.min(sampled_wall);
            walk.end = walk.end.max(sampled_wall);
            state.steps = state
                .steps
                .saturating_add(usize::try_from(result.steps).unwrap_or(usize::MAX));
            state.cycle_churn |= result.churn_observed;
            state.cause = result.cause;
            self.handle_walk_outcome(&key, index, &result, &mut state, now, wall_clock, monotonic);
            if result.steps == 0 && result.outcome == "incomplete" {
                break;
            }
            if self.cursor_resource_limit_reached(&mut state) {
                break;
            }
        }
        self.checkpoint_dirty |= !state.failed_keys.is_empty();
        vars.steps += state.steps;
        vars.removed += state.removed;
        vars.refreshed += state.refreshed;
        vars.refreshed_keys = state.refreshed_keys;
        vars.cycle_churn |= state.cycle_churn;
        if state.failure {
            vars.failure = true;
            vars.cause = state.cause;
        }
    }

    fn compute_physical_binding(
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
    ) -> (Vec<Option<PhysicalIdentity>>, bool) {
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
        (physical, resolution_error)
    }

    fn compute_unsafe_scope(
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
    ) -> bool {
        let roots: Vec<_> = [
            Some(workspace.join("epics")),
            Some(workspace.join("artifacts")),
            Some(workspace.join(WORKSPACE_SCRATCH_DIR)),
            repositories.map(Path::to_owned),
            worktrees.map(Path::to_owned),
        ]
        .into_iter()
        .flatten()
        .collect();
        !workspace.is_absolute()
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
            })
    }

    fn initialize_binding_session<'bind>(
        &mut self,
        binding: ScanBinding<&'bind Path>,
        cache_dir: Option<&Path>,
        cancelled: &AtomicBool,
        now: i64,
        mono: Instant,
    ) -> (&'bind Path, Option<&'bind Path>, Option<&'bind Path>) {
        let workspace = binding.workspace;
        let repositories = binding.repositories;
        let worktrees = binding.worktrees;
        let owned_binding = binding.owned();
        let (physical, resolution_error) =
            Self::compute_physical_binding(workspace, repositories, worktrees);
        self.reset_session_if_changed(
            owned_binding,
            physical,
            resolution_error,
            cache_dir,
            workspace,
            repositories,
            worktrees,
            cancelled,
            now,
            mono,
        );
        (workspace, repositories, worktrees)
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "cycle result assembly requires all scan phase outputs and budget parameters"
    )]
    fn build_cycle_result(
        &self,
        vars: &CycleVars,
        rows: ByCategory<Category>,
        shared: usize,
        uncertain: usize,
        churn: bool,
        pending: usize,
        reused: usize,
        was_cancelled: bool,
        started: Instant,
        duration: Duration,
        max: usize,
        bootstrap: bool,
    ) -> Cycle {
        let complete = rows.iter().all(|r| r.status == "complete");
        Cycle {
            rows,
            stage: if complete { "complete" } else { "collecting" },
            cause: if vars.failure || was_cancelled {
                vars.cause
            } else if !complete && vars.steps >= max {
                "entry-budget"
            } else if !complete && started.elapsed() >= duration {
                "time-budget"
            } else if pending > 0 || !complete {
                "coverage-pending"
            } else if vars.refreshed > 0 || vars.removed > 0 {
                "complete"
            } else {
                "no-work"
            },
            steps: vars.steps as u64,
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
            } else if vars.failure {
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
                refreshed: vars.refreshed,
                reused,
                removed: vars.removed,
                pending,
                deferred: vars.hint_deferred,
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
                    .chain(self.category_errors.entries().filter_map(|(i, error)| {
                        error.map(
                            |cause| crate::scheduler_observations::StorageRootDiagnostic {
                                root_id: format!("catalog-{}", u8::from(i)),
                                cause,
                                stage: Some("catalog"),
                                resource_limit: None,
                            },
                        )
                    }))
                    .take(8)
                    .collect(),
                cache_state: self.cache_status,
                cache_write_error: self.cache.as_ref().is_some_and(|c| c.write_error),
                cache_error: self.cache.as_ref().and_then(|c| c.last_error),
            }),
        }
    }

    fn compute_cycle_aggregates(
        &self,
        vars: &mut CycleVars,
        observed_now: i64,
    ) -> (
        BTreeMap<String, Sample>,
        ByCategory<Category>,
        usize,
        usize,
        bool,
    ) {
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
                        non_shared_sample_bytes: ByCategory::from_fn(|i| {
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
        let unresolved_categories = ByCategory::from_fn(|i| {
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
        let mut churn = vars.cycle_churn;
        let mut rows = ByCategory::from_fn(|_| Category::empty());
        match totals {
            Ok(t) => {
                shared = t.shared;
                uncertain = t.uncertain;
                churn |= t.churn && vars.refreshed > 0;
                for ((i, row), bytes) in rows.entries_mut().zip(t.bytes) {
                    row.allocated_bytes = Some(if unresolved_categories[i] {
                        uncertain = (uncertain + t.shared_counts[i]).min(shared);
                        bytes - t.shared_bytes[i]
                    } else {
                        bytes
                    });
                }
            }
            Err(e) => {
                vars.failure = true;
                vars.cause = e;
                for row in rows.iter_mut() {
                    row.allocated_bytes = None;
                }
            }
        }
        (partial, rows, shared, uncertain, churn)
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "post-scan state handling requires scan outputs, timing, and async cancel status"
    )]
    fn handle_post_scan_state(
        &mut self,
        vars: &mut CycleVars,
        pending: &mut usize,
        uncertain: usize,
        observed_now: i64,
        observed_mono: Instant,
        cancelled: &AtomicBool,
        monotonic: &impl Fn() -> Instant,
    ) -> bool {
        let was_cancelled = cancelled.load(Ordering::Acquire);
        if was_cancelled {
            self.cursors.clear();
            self.shallow = shallow::Observer::default();
            self.catalog = None;
            vars.cause = "cancelled";
        }
        if uncertain > 0 {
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
            *pending = self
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
            if !was_cancelled {
                cache.checkpoint(&self.records, cancelled, monotonic()).ok();
            }
            self.cache_status = cache.state;
        }
        was_cancelled
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "cycle row population distributes all per-category outputs across scan categories"
    )]
    fn populate_cycle_rows(
        &self,
        rows: &mut ByCategory<Category>,
        partial: &BTreeMap<String, Sample>,
        vars: &CycleVars,
        observed_now: i64,
        observed_mono: Instant,
        pending: &mut usize,
        uncertain: usize,
        unsafe_scope: bool,
    ) {
        for (category, row) in rows.entries_mut() {
            self.populate_category_row(
                row,
                category,
                partial,
                vars,
                observed_now,
                observed_mono,
                pending,
                uncertain,
                unsafe_scope,
            );
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "per-category row population requires all scan state: row, stats, budget, timing, and flags"
    )]
    fn populate_category_row(
        &self,
        row: &mut Category,
        category: ScanCategory,
        partial: &BTreeMap<String, Sample>,
        vars: &CycleVars,
        observed_now: i64,
        observed_mono: Instant,
        pending: &mut usize,
        uncertain: usize,
        unsafe_scope: bool,
    ) {
        let relevant: Vec<_> = self
            .records
            .values()
            .filter(|r| {
                r.desc.category == category
                    || (category == ScanCategory::DisposableScratch
                        && r.desc.category == ScanCategory::OtherScratch)
            })
            .collect();
        let category_error = self.category_errors[category.unit_owner()];
        let stats = self.compute_category_stats(
            &relevant,
            partial,
            &vars.refreshed_keys,
            category_error,
            observed_now,
            observed_mono,
        );
        let CategoryStats {
            unknown,
            historical,
            oldest,
            newest,
            native_due,
            due_at,
            clock_uncertain,
            due,
            errors,
            reused_roots,
        } = stats;
        if category != ScanCategory::DisposableScratch {
            *pending += due;
        }
        row.observed_at = oldest.or(if relevant.is_empty() {
            self.empty_checked[category]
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
        row.issues = u32::try_from(row.reasons.len()).unwrap_or(u32::MAX);
    }

    fn compute_category_stats(
        &self,
        relevant: &[&Record],
        partial: &BTreeMap<String, Sample>,
        refreshed_keys: &HashSet<String>,
        category_error: Option<&'static str>,
        observed_now: i64,
        observed_mono: Instant,
    ) -> CategoryStats {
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
            observed_now.saturating_add(policy::ms(at.saturating_duration_since(observed_mono)))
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
        if let Some(error) = category_error {
            errors.insert(error);
        }
        let reused_roots = relevant
            .iter()
            .filter(|r| {
                !r.desc.container && r.sample.is_some() && !refreshed_keys.contains(&r.desc.key())
            })
            .count();
        CategoryStats {
            unknown,
            historical,
            oldest,
            newest,
            native_due,
            due_at,
            clock_uncertain,
            due,
            errors,
            reused_roots,
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "scan phases require all cycle context: scope, budget, timing, binding, and async cancel"
    )]
    fn run_scan_phases<W, M>(
        &mut self,
        vars: &mut CycleVars,
        unsafe_scope: bool,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        now: i64,
        mono: Instant,
        wall_clock: &W,
        monotonic: &M,
        binding: ScanBinding<&Path>,
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
    ) where
        W: Fn() -> i64,
        M: Fn() -> Instant,
    {
        self.start_catalog_if_due(workspace, repositories, worktrees, unsafe_scope, now, mono);
        self.run_catalog_phase(
            vars,
            unsafe_scope,
            cancelled,
            started,
            duration,
            max,
            now,
            &wall_clock,
            &monotonic,
        );
        self.handle_errors_and_clock(vars, repositories, worktrees, now, mono);
        self.run_hint_phase(
            vars,
            now,
            mono,
            cancelled,
            started,
            duration,
            max,
            unsafe_scope,
        );
        self.run_walker_phase(
            vars,
            unsafe_scope,
            cancelled,
            started,
            duration,
            max,
            now,
            mono,
            &wall_clock,
            &monotonic,
            binding,
        );
    }

    fn cycle_with_clock(
        &mut self,
        binding: ScanBinding<&Path>,
        cancelled: &AtomicBool,
        wall_clock: impl Fn() -> i64,
        monotonic: impl Fn() -> Instant,
        budget: Option<usize>,
        cache_dir: Option<&Path>,
    ) -> Cycle {
        let now = wall_clock();
        let mono = monotonic();
        let work_started = Instant::now();
        if let Some(c) = self.cancel_scan(cancelled) {
            return c;
        }
        let (workspace, repositories, worktrees) =
            self.initialize_binding_session(binding, cache_dir, cancelled, now, mono);
        let unsafe_scope = Self::compute_unsafe_scope(workspace, repositories, worktrees);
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
        let mut vars = CycleVars::new(unsafe_scope);
        if unsafe_scope {
            vars.cause = "unsafe-or-unreadable";
        }
        self.run_scan_phases(
            &mut vars,
            unsafe_scope,
            cancelled,
            started,
            duration,
            max,
            now,
            mono,
            &wall_clock,
            &monotonic,
            binding,
            workspace,
            repositories,
            worktrees,
        );
        if self.initialized && self.records.values().all(|r| r.sample.is_some()) {
            self.bootstrapped = true;
        }
        let observed_now = wall_clock();
        let observed_mono = monotonic();
        let (partial, mut rows, shared, uncertain, churn) =
            self.compute_cycle_aggregates(&mut vars, observed_now);
        let mut pending = 0;
        let reused = self
            .records
            .iter()
            .filter(|(key, r)| {
                !r.desc.container && r.sample.is_some() && !vars.refreshed_keys.contains(*key)
            })
            .count();
        self.populate_cycle_rows(
            &mut rows,
            &partial,
            &vars,
            observed_now,
            observed_mono,
            &mut pending,
            uncertain,
            unsafe_scope,
        );
        let was_cancelled = self.handle_post_scan_state(
            &mut vars,
            &mut pending,
            uncertain,
            observed_now,
            observed_mono,
            cancelled,
            &monotonic,
        );
        self.build_cycle_result(
            &vars,
            rows,
            shared,
            uncertain,
            churn,
            pending,
            reused,
            was_cancelled,
            started,
            duration,
            max,
            bootstrap,
        )
    }
}

#[cfg(test)]
mod test_support;
