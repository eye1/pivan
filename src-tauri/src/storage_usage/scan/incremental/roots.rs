use super::{
    io_reason, open_at, pin, ByCategory, Category, Cycle, Directory, Node, ScanBinding,
    ScanCategory, Session, Units, MAX_BYTES, MAX_FRAMES, MAX_PATH,
};
use accounting::{
    aggregate, aggregate_allocations, committed_limit, Membership, Sample, DIRECTORIES_FULL,
    MAX_IDENTITIES, MAX_ROOTS, MAX_ROOT_PATH_BYTES, SHARED_IDENTITIES_FULL,
    SHARED_MEMBERSHIPS_FULL,
};
pub(super) use accounting::{
    DirectoryIndex, DirectorySet, SharedMap, SharedRecognition, MAX_DIRECTORY_IDS,
};
use catalog::{Catalog, Descriptor};
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
use policy::{Life, Policy};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashSet};
use std::ffi::CString;
use std::fs::File;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::{Duration, Instant};
mod accounting;
mod cache;
mod catalog;
mod cycle;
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
#[repr(u8)]
enum RootFailure {
    UnsafeOrUnreadable = 1,
    IoError = 2,
    FilesystemChanged = 3,
    UnsafeDescendant = 4,
    OverlappingRoot = 5,
    DeviceChanged = 6,
    ResourceBound = 7,
    DepthBound = 8,
    NumericOverflow = 9,
    CatalogError = 10,
    CacheInvalid = 11,
    RepeatedIoError = 12,
    RepeatedFilesystemChanged = 13,
    DirectoryIdentitiesFull = 14,
    SharedIdentitiesFull = 15,
    SharedMembershipsFull = 16,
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
            DIRECTORIES_FULL => Self::DirectoryIdentitiesFull,
            SHARED_IDENTITIES_FULL => Self::SharedIdentitiesFull,
            SHARED_MEMBERSHIPS_FULL => Self::SharedMembershipsFull,
            _ => Self::UnsafeOrUnreadable,
        }
    }
    fn after_previous_failure(self) -> Self {
        if matches!(self, Self::IoError) {
            Self::RepeatedIoError
        } else if matches!(self, Self::FilesystemChanged) {
            Self::RepeatedFilesystemChanged
        } else {
            self
        }
    }
    fn warns(self) -> bool {
        !matches!(self, Self::IoError | Self::FilesystemChanged)
    }
    fn reason(self) -> &'static str {
        match self {
            Self::UnsafeOrUnreadable => "unsafe-or-unreadable",
            Self::IoError | Self::RepeatedIoError => "io-error",
            Self::FilesystemChanged | Self::RepeatedFilesystemChanged => "filesystem-changed",
            Self::UnsafeDescendant => "unsafe-descendant",
            Self::OverlappingRoot => "overlapping-root",
            Self::DeviceChanged => "device-changed",
            Self::ResourceBound => "resource-bound",
            Self::DepthBound => "depth-bound",
            Self::NumericOverflow => "numeric-overflow",
            Self::CatalogError => "catalog-error",
            Self::CacheInvalid => "cache-invalid",
            Self::DirectoryIdentitiesFull => DIRECTORIES_FULL,
            Self::SharedIdentitiesFull => SHARED_IDENTITIES_FULL,
            Self::SharedMembershipsFull => SHARED_MEMBERSHIPS_FULL,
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
        ) || committed_limit(reason)
        {
            self.policy.age()
        } else {
            300_000
        };
        self.error = Some(if self.error.is_some() {
            failure.after_previous_failure()
        } else {
            failure
        });
        self.failure_stage = None;
        self.resource_limit = None;
        self.last_attempt = Some(now);
        self.retry_at = Some(now.saturating_add(delay));
        self.retry_mono = Some(mono + policy::millis(delay));
    }
    fn fail_commit(&mut self, reason: &str, now: i64, mono: Instant) {
        self.fail(reason, now, mono);
        self.failure_stage = Some("commit");
        self.resource_limit =
            (reason == "resource-bound" || committed_limit(reason)).then_some("accounting");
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
impl Walking {
    fn sample(&self, now: i64, churn: bool) -> Sample {
        Sample {
            shallow: None,
            identity: self.identity,
            start: self.start.min(now),
            end: self.end.max(now),
            sequence: 0,
            clock_changed: self.clock_changed,
            non_shared_sample_bytes: ByCategory::from_fn(|i| {
                self.walker.rows[i].allocated_bytes.unwrap_or(0)
            }),
            shared: self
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
            churn,
        }
    }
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
            return Err("folder-count-bound");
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
        let mut paths = Vec::with_capacity(2);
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
        }
        paths.push(desc.path.clone());
        let mut leases = Vec::with_capacity(paths.len());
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
            || self
                .catalog
                .as_ref()
                .is_some_and(|c| !c.state.tasks_complete)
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
        if sample
            .directories
            .windows(2)
            .any(|pair| matches!(pair, [left, right] if left == right))
        {
            return Err("overlapping-root");
        }
        aggregate_allocations(
            self.records.iter().filter_map(|(k, r)| {
                if k == key {
                    Some((k.as_str(), &sample))
                } else {
                    r.sample.as_ref().map(|s| (k.as_str(), s))
                }
            }),
            |_| Ok(()),
        )?;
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
            scratch_root: Some(binding.workspace.join(WORKSPACE_SCRATCH_DIR)),
            rows: ByCategory::from_fn(|_| Category::empty()),
            frame_limit: Some(frames),
            directory_limit: Some(directories),
            shared_limit: Some(shared),
            directories: DirectorySet::bound(self.directory_index.clone(), Arc::from(key)),
            shared: SharedMap::bound(self.shared_recognition.clone()),
            ..Session::default()
        };
        walker.retain_completed = true;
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
}

#[cfg(test)]
mod test_support;
