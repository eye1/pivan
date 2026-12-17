use super::{
    io_reason, open_at, physical_disposable, pin, Category, Directory, Node, MAX_BYTES, MAX_DEPTH,
};
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
#[cfg(test)]
use std::collections::HashSet;
use std::ffi::CString;
use std::fs::File;
use std::os::fd::{AsRawFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const MAX_FRAMES: usize = 160;
const MAX_PATH: usize = 4096;
const MAX_SHARED: usize = 262_144;
const MAX_DIRECTORIES: usize = 262_144;
const MAX_SWEEP_STEPS: u64 = 32_000_000;
mod category;
pub(super) mod roots;
mod units;
use category::{ByCategory, ScanCategory};
use units::{Unit, Units};

struct Frame {
    stream: Directory,
    path: PathBuf,
    node: Node,
    category: ScanCategory,
    levels: usize,
    depth: usize,
}
impl Frame {
    fn fd(&self) -> RawFd {
        unsafe { libc::dirfd(self.stream.0) }
    }
}
pub(super) struct Shared {
    node: Node,
    owner: ScanCategory,
    uncertain: bool,
}

pub(in super::super) struct Cycle {
    pub rows: ByCategory<Category>,
    pub stage: &'static str,
    pub cause: &'static str,
    pub steps: u64,
    pub covered_steps: u64,
    pub shared_inodes: usize,
    pub unresolved_shared: usize,
    pub outcome: &'static str,
    pub churn_observed: bool,
    pub refresh: Option<roots::RefreshFacts>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct ScanBinding<P> {
    workspace: P,
    generation: u64,
    repositories: Option<P>,
    worktrees: Option<P>,
}

impl<'a> ScanBinding<&'a Path> {
    fn new(
        workspace: &'a Path,
        generation: u64,
        repositories: Option<&'a Path>,
        worktrees: Option<&'a Path>,
    ) -> Self {
        Self {
            workspace,
            generation,
            repositories,
            worktrees,
        }
    }

    fn owned(self) -> ScanBinding<PathBuf> {
        ScanBinding {
            workspace: self.workspace.to_owned(),
            generation: self.generation,
            repositories: self.repositories.map(Path::to_owned),
            worktrees: self.worktrees.map(Path::to_owned),
        }
    }
}

#[derive(Default)]
struct SessionFlags {
    restart: bool,
    changed: bool,
    churn_observed: bool,
}

#[derive(Default)]
pub(in super::super) struct Session {
    binding: Option<ScanBinding<PathBuf>>,
    units: Units<Frame>,
    rows: ByCategory<Category>,
    shared: roots::SharedMap,
    directories: roots::DirectorySet,
    shared_bytes: ByCategory<u64>,
    shared_seen: ByCategory<bool>,
    shared_counts: ByCategory<usize>,
    reported_complete: ByCategory<bool>,
    sweep_steps: u64,
    next_unit: ScanCategory,
    flags: SessionFlags,
    retain_completed: bool,
    shallow: [u8; 32],
    scratch_root: Option<PathBuf>,
    frame_limit: Option<usize>,
    directory_limit: Option<usize>,
    shared_limit: Option<usize>,
    resource_limit: Option<&'static str>,
}

struct CycleScanState {
    cause: &'static str,
    failure: bool,
    invalidated: bool,
    steps: usize,
    touched: ByCategory<bool>,
}

impl Session {
    fn issue(&mut self, category: ScanCategory, reason: &'static str) {
        let row = &mut self.rows[category];
        row.status = "partial";
        row.issues = row.issues.saturating_add(1);
        if !row.reasons.contains(&reason) {
            row.reasons.push(reason);
        }
    }
    fn reset_sweep(&mut self) {
        let Some(ScanBinding {
            workspace,
            repositories,
            worktrees,
            ..
        }) = &self.binding
        else {
            return;
        };
        self.units = Units::armed(|category| Unit {
            root: match category {
                ScanCategory::MainRepos => repositories.clone(),
                ScanCategory::Worktrees => worktrees.clone(),
                ScanCategory::TaskFiles => Some(workspace.join("epics")),
                ScanCategory::Artifacts => Some(workspace.join("artifacts")),
                ScanCategory::DisposableScratch | ScanCategory::OtherScratch => {
                    Some(workspace.join(WORKSPACE_SCRATCH_DIR))
                }
            },
            started: false,
            done: false,
            frames: vec![],
        });
        self.rows = ByCategory::from_fn(|_| Category::unknown());
        self.shared.clear();
        self.directories.clear();
        self.shared_bytes = ByCategory::default();
        self.shared_seen = ByCategory::default();
        self.reported_complete = ByCategory::default();
        self.shared_counts = ByCategory::default();
        self.sweep_steps = 0;
        self.next_unit = ScanCategory::MainRepos;
        self.flags.restart = false;
        self.flags.changed = false;
        self.flags.churn_observed = false;
        self.resource_limit = None;
    }
    fn invalidate(&mut self) {
        self.units.clear();
        self.rows = ByCategory::from_fn(|_| Category::unknown());
        self.shared.clear();
        self.directories.clear();
        self.shared_bytes = ByCategory::default();
        self.shared_counts = ByCategory::default();
        self.flags.changed = true;
        self.flags.restart = true;
    }
    fn reject_unit(&mut self, unit: ScanCategory, reason: &'static str) {
        for category in [Some(unit), unit.disposable_child()].into_iter().flatten() {
            self.issue(category, reason);
            self.rows[category].allocated_bytes = None;
            self.rows[category].attempted = true;
        }
        self.units[unit].frames.clear();
        self.units[unit].done = true;
    }
    fn frame_count(&self) -> usize {
        self.units.iter().map(|u| u.frames.len()).sum()
    }
    fn push(
        &mut self,
        unit: ScanCategory,
        file: File,
        path: PathBuf,
        category: ScanCategory,
        levels: usize,
        depth: usize,
    ) -> Result<(), &'static str> {
        if depth > MAX_DEPTH {
            return Err("depth-bound");
        }
        if path.as_os_str().len() > MAX_PATH {
            self.resource_limit = Some("path");
            return Err("resource-bound");
        }
        if self.frame_count() >= self.frame_limit.unwrap_or(MAX_FRAMES) {
            self.resource_limit = Some("streams");
            return Err("resource-bound");
        }
        let node = Node::file(&file).map_err(io_reason)?;
        let stream = Directory::new(&file).map_err(io_reason)?;
        let category = category
            .disposable_child()
            .filter(|_| {
                levels == 0
                    && self.units[unit]
                        .root
                        .as_deref()
                        .and(
                            self.scratch_root
                                .as_deref()
                                .or(self.units[unit].root.as_deref()),
                        )
                        .is_some_and(|root| physical_disposable(root, &path))
            })
            .unwrap_or(category);
        self.record(&path, node, category, levels == 0)?;
        self.units[unit].frames.push(Frame {
            stream,
            path,
            node,
            category,
            levels,
            depth,
        });
        Ok(())
    }
    fn record(
        &mut self,
        _path: &Path,
        node: Node,
        category: ScanCategory,
        count: bool,
    ) -> Result<(), &'static str> {
        if node.directory {
            if self.directories.len() >= self.directory_limit.unwrap_or(MAX_DIRECTORIES) {
                self.resource_limit = Some("directories");
                return Err("resource-bound");
            }
            if self.directories.try_reserve(1).is_err() {
                self.resource_limit = Some("allocation");
                return Err("resource-bound");
            }
            if self.directories.contains(&node.identity()) {
                return Err("unsafe-or-unreadable");
            }
            self.directories
                .stage(node.identity())
                .inspect_err(|reason| {
                    if *reason == "resource-bound" {
                        self.resource_limit = Some("directories");
                    }
                })?;
            self.directories.insert(node.identity());
        }
        if !count {
            return Ok(());
        }
        let bytes = node.blocks.ok_or("numeric-overflow")?;
        if !node.directory && (node.links > 1 || self.shared.known(node.identity())) {
            self.shared_seen[category] = true;
            if let Some(entry) = self.shared.get_mut(&node.identity()) {
                self.flags.churn_observed |= entry.node != node;
                entry.uncertain |=
                    entry.node.regular != node.regular || entry.node.birth != node.birth;
                let bytes = entry.node.blocks.ok_or("numeric-overflow")?;
                if category < entry.owner {
                    let total = self.shared_bytes[category]
                        .checked_add(bytes)
                        .filter(|n| *n <= MAX_BYTES)
                        .ok_or("numeric-overflow")?;
                    self.shared_counts[entry.owner] -= 1;
                    self.shared_counts[category] += 1;
                    self.shared_bytes[entry.owner] -= bytes;
                    entry.owner = category;
                    self.shared_bytes[category] = total;
                }
            } else {
                if self.shared.len() >= self.shared_limit.unwrap_or(MAX_SHARED) {
                    self.resource_limit = Some("shared");
                    return Err("resource-bound");
                }
                if self.shared.try_reserve(1).is_err() {
                    self.resource_limit = Some("allocation");
                    return Err("resource-bound");
                }
                let total = self.shared_bytes[category]
                    .checked_add(bytes)
                    .filter(|n| *n <= MAX_BYTES)
                    .ok_or("numeric-overflow")?;
                self.shared.stage(node.identity()).inspect_err(|reason| {
                    if *reason == "resource-bound" {
                        self.resource_limit = Some("shared");
                    }
                })?;
                self.shared.insert(
                    node.identity(),
                    Shared {
                        node,
                        owner: category,
                        uncertain: false,
                    },
                );
                self.shared_counts[category] += 1;
                self.shared_bytes[category] = total;
            }
        } else {
            self.rows[category].allocated_bytes = self.rows[category]
                .allocated_bytes
                .and_then(|n| n.checked_add(bytes))
                .filter(|n| *n <= MAX_BYTES);
            if self.rows[category].allocated_bytes.is_none() {
                return Err("numeric-overflow");
            }
        }
        Ok(())
    }
    fn guards(&mut self, unit: ScanCategory) -> Result<(), &'static str> {
        if let Some(first) = self.units[unit].frames.first() {
            let current = pin(&first.path)
                .and_then(|f| Node::file(&f))
                .map_err(io_reason)?;
            self.flags.churn_observed |= current != first.node;
            if !current.same_directory(first.node) {
                return Err(if current.device != first.node.device {
                    "device-changed"
                } else {
                    "filesystem-changed"
                });
            }
            let mut parent_fd = None;
            for (i, frame) in self.units[unit].frames.iter().enumerate() {
                let node = if let Some(parent) = parent_fd {
                    let name = frame
                        .path
                        .file_name()
                        .and_then(|n| CString::new(n.as_bytes()).ok())
                        .ok_or("unsafe-or-unreadable")?;
                    Node::at(parent, &name)
                } else {
                    Node::at(frame.fd(), c".")
                };
                parent_fd = Some(frame.fd());
                match node {
                    Err(e) if i > 0 && e.kind() == std::io::ErrorKind::NotFound => {
                        self.units[unit].frames.truncate(i);
                        self.flags.churn_observed = true;
                        return Ok(());
                    }
                    Ok(current) if !current.same_directory(frame.node) && i > 0 => {
                        let category = frame.category;
                        let reason = if current.device != frame.node.device {
                            "device-changed"
                        } else {
                            "unsafe-descendant"
                        };
                        self.units[unit].frames.truncate(i);
                        self.issue(category, reason);
                        self.flags.churn_observed = true;
                        return Ok(());
                    }
                    Ok(current) => {
                        self.flags.churn_observed |= current != frame.node;
                        if !current.same_directory(frame.node) {
                            return Err(if current.device != frame.node.device {
                                "device-changed"
                            } else {
                                "filesystem-changed"
                            });
                        }
                    }
                    Err(e) => return Err(io_reason(e)),
                }
            }
        }
        Ok(())
    }
    fn step(&mut self, unit: ScanCategory) -> Result<(), &'static str> {
        if !self.units[unit].started {
            self.units[unit].started = true;
            self.rows[unit] = Category::empty();
            if let Some(child) = unit.disposable_child() {
                self.rows[child] = Category::empty();
            }
            let Some(root) = self.units[unit].root.clone() else {
                self.units[unit].done = true;
                self.rows[unit].allocated_bytes = None;
                return Err("unsafe-or-unreadable");
            };
            match pin(&root) {
                Ok(file) => self.push(unit, file, root, unit, unit.checkout_levels(), 0)?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => self.units[unit].done = true,
                Err(error) => {
                    self.units[unit].done = true;
                    return Err(io_reason(error));
                }
            }
            return Ok(());
        }
        let Some(frame) = self.units[unit].frames.pop() else {
            self.units[unit].done = true;
            return Ok(());
        };
        let name = frame.stream.next().map_err(io_reason)?;
        let Some(name) = name else {
            let edge = if let Some(parent) = self.units[unit].frames.last() {
                let name = CString::new(
                    frame
                        .path
                        .file_name()
                        .ok_or("unsafe-or-unreadable")?
                        .as_bytes(),
                )
                .map_err(|_e| "unsafe-or-unreadable")?;
                Node::at(parent.fd(), &name)
            } else {
                pin(&frame.path).and_then(|f| Node::file(&f))
            };
            match edge {
                Err(e)
                    if !self.units[unit].frames.is_empty()
                        && e.kind() == std::io::ErrorKind::NotFound =>
                {
                    self.flags.churn_observed = true;
                    return Ok(());
                }
                Ok(node)
                    if !node.same_directory(frame.node) && !self.units[unit].frames.is_empty() =>
                {
                    self.issue(
                        frame.category,
                        if node.device != frame.node.device {
                            "device-changed"
                        } else {
                            "unsafe-descendant"
                        },
                    );
                    self.flags.churn_observed = true;
                    return Ok(());
                }
                Ok(node) if node.same_directory(frame.node) => (),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err("root-missing"),
                Err(error) => return Err(io_reason(error)),
                Ok(node) => {
                    return Err(if node.device != frame.node.device {
                        "device-changed"
                    } else {
                        "filesystem-changed"
                    })
                }
            }
            let current = Node::at(frame.fd(), c".").map_err(io_reason)?;
            if !current.same_directory(frame.node) {
                return Err(if current.device != frame.node.device {
                    "device-changed"
                } else {
                    "filesystem-changed"
                });
            }
            if self.units[unit].frames.is_empty() {
                self.units[unit].done = true;
            }
            return Ok(());
        };
        self.visit(unit, frame, name)
    }
    fn visit(
        &mut self,
        unit: ScanCategory,
        frame: Frame,
        name: std::ffi::OsString,
    ) -> Result<(), &'static str> {
        let name_c = CString::new(name.as_bytes()).map_err(|_e| "unsafe-or-unreadable")?;
        let node = match Node::at(frame.fd(), &name_c) {
            Ok(node) => node,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.flags.churn_observed = true;
                self.units[unit].frames.push(frame);
                return Ok(());
            }
            Err(error) => return Err(io_reason(error)),
        };
        if node.device != frame.node.device {
            return Err("device-changed");
        }
        if self.retain_completed
            && frame.depth == 0
            && frame.levels == 0
            && frame.category.is_shallow()
        {
            roots::shallow::add(&mut self.shallow, name.as_bytes(), node);
        }
        let path = frame.path.join(name);
        if path.as_os_str().len() > MAX_PATH {
            self.resource_limit = Some("path");
            return Err("resource-bound");
        }
        let (levels, depth, category) = (frame.levels, frame.depth, frame.category);
        if node.directory {
            let file = match open_at(frame.fd(), &name_c) {
                Ok(file) => file,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    self.flags.churn_observed = true;
                    self.units[unit].frames.push(frame);
                    return Ok(());
                }
                Err(error) => return Err(io_reason(error)),
            };
            let current = Node::file(&file).map_err(io_reason)?;
            if !current.same_directory(node) {
                return Err(if current.device != node.device {
                    "device-changed"
                } else {
                    "filesystem-changed"
                });
            }
            if levels > 0 {
                let root = self.units[unit]
                    .root
                    .as_deref()
                    .ok_or("unsafe-or-unreadable")?;
                let admitted = levels == 1
                    && pivan_domain::source_browser::checkout_at_depth(
                        &path,
                        root,
                        category.checkout_levels(),
                    )
                    && Node::at(file.as_raw_fd(), c".git")
                        .is_ok_and(|git| git.directory || git.regular);
                if levels > 1 || admitted {
                    self.units[unit].frames.push(frame);
                    return self.push(unit, file, path, category, levels - 1, 0);
                }
                self.record(&path, node, category, false)?;
            } else {
                self.units[unit].frames.push(frame);
                return self.push(unit, file, path, category, 0, depth + 1);
            }
        } else {
            self.record(&path, node, category, levels == 0)?;
        }
        self.units[unit].frames.push(frame);
        Ok(())
    }
    fn cycle_with_budget(
        &mut self,
        binding: ScanBinding<&Path>,
        cancelled: &AtomicBool,
        max_entries: usize,
        max_time: Duration,
    ) -> Cycle {
        let started = Instant::now();
        self.cycle_with_clock(binding, cancelled, max_entries, max_time, || {
            started.elapsed()
        })
    }

    fn run_scan_phase(
        &mut self,
        binding: ScanBinding<PathBuf>,
        max_entries: usize,
        max_time: std::time::Duration,
        elapsed: &impl Fn() -> std::time::Duration,
        cancelled: &std::sync::atomic::AtomicBool,
    ) -> CycleScanState {
        if self.binding.as_ref() != Some(&binding) {
            *self = Self::default();
            self.binding = Some(binding);
            self.reset_sweep();
        } else if self.flags.restart {
            self.reset_sweep();
        }
        let roots: Vec<_> = self.units.iter().filter_map(|u| u.root.as_ref()).collect();
        let unsafe_roots = roots.iter().any(|p| {
            !p.is_absolute()
                || p.as_path() == Path::new("/")
                || p.components()
                    .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
        }) || roots.iter().enumerate().any(|(i, a)| {
            roots
                .iter()
                .skip(i + 1)
                .any(|b| a.starts_with(b) || b.starts_with(a))
        });
        let mut cause = "coverage-pending";
        let mut failure = false;
        let mut invalidated = false;
        let mut steps = 0;
        let mut touched = ByCategory::<bool>::default();
        if unsafe_roots {
            self.invalidate();
            cause = "unsafe-or-unreadable";
            failure = true;
        } else {
            for unit in self.units.categories() {
                if let Err(reason) = self.guards(unit) {
                    invalidated = true;
                    self.reject_unit(unit, reason);
                    cause = reason;
                    failure = true;
                }
            }
        }
        while !self.flags.changed
            && steps < max_entries
            && elapsed() < max_time
            && !cancelled.load(Ordering::Acquire)
        {
            if self.units.iter().all(|u| u.done) {
                break;
            }
            if self.sweep_steps >= MAX_SWEEP_STEPS {
                self.resource_limit = Some("steps");
                cause = "resource-bound";
                failure = true;
                self.invalidate();
                break;
            }
            let unit = self.next_unit;
            self.next_unit = unit.next_unit();
            if self.units[unit].done {
                continue;
            }
            touched[unit] = true;
            if let Some(child) = unit.disposable_child() {
                touched[child] = true;
            }
            steps += 1;
            self.sweep_steps += 1;
            if let Err(reason) = self.step(unit) {
                cause = reason;
                failure = true;
                self.reject_unit(unit, reason);
            }
        }
        CycleScanState {
            cause,
            failure,
            invalidated,
            steps,
            touched,
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "scan cycle finalization parameters"
    )]
    fn finalize_cycle_rows(
        &mut self,
        state: &mut CycleScanState,
        rows: &mut ByCategory<Category>,
        all_done: bool,
        max_entries: usize,
        max_time: std::time::Duration,
        elapsed: &impl Fn() -> std::time::Duration,
        cancelled: &std::sync::atomic::AtomicBool,
    ) {
        if !self.flags.changed {
            if state.steps >= max_entries && !all_done {
                state.cause = "entry-budget";
            } else if elapsed() >= max_time && !all_done {
                state.cause = "time-budget";
            }
            for (i, row) in rows.entries_mut() {
                let unit_done = self.units.unit(i.unit_owner()).is_some_and(|u| u.done);
                let predecessors_done = self
                    .units
                    .entries()
                    .filter(|(category, _)| *category <= i)
                    .all(|(category, u)| u.done && self.rows[category].reasons.is_empty());
                let verified = unit_done
                    && (self.shared_bytes[i] == 0 || predecessors_done)
                    && row.reasons.is_empty();
                row.attempted = state.touched[i]
                    || !row.reasons.is_empty()
                    || (verified && !self.reported_complete[i]);
                if verified {
                    row.allocated_bytes = row
                        .allocated_bytes
                        .and_then(|n| n.checked_add(self.shared_bytes[i]))
                        .filter(|n| *n <= MAX_BYTES);
                    if row.allocated_bytes.is_none() {
                        row.reasons.push("numeric-overflow");
                        state.failure = true;
                    }
                }
                if verified && row.allocated_bytes.is_some() {
                    self.reported_complete[i] = true;
                }
                if !verified || row.allocated_bytes.is_none() {
                    if row.allocated_bytes.is_some() {
                        row.status = "partial";
                    }
                    if !row.reasons.contains(&state.cause) {
                        row.reasons.push(state.cause);
                    }
                    if self.shared_seen[i] {
                        row.reasons.push("shared-links-unresolved");
                    }
                }
            }
        } else {
            for row in rows.iter_mut() {
                row.status = "partial";
                row.attempted = true;
                row.reasons.push(state.cause);
            }
        }
        if cancelled.load(Ordering::Acquire) {
            self.invalidate();
            state.cause = "cancelled";
            for row in rows.iter_mut() {
                row.status = "partial";
                row.reasons.push(state.cause);
            }
        } else if all_done && !self.retain_completed {
            self.flags.restart = true;
            self.units.clear();
            self.shared.clear();
            self.directories.clear();
        }
        state.failure |= rows.iter().any(|r| {
            r.reasons.iter().any(|r| {
                matches!(
                    *r,
                    "filesystem-changed"
                        | "unsafe-descendant"
                        | "io-error"
                        | "device-changed"
                        | "overlapping-root"
                        | "root-missing"
                        | "unsafe-or-unreadable"
                        | "numeric-overflow"
                        | "depth-bound"
                        | "resource-bound"
                )
            })
        });
    }

    fn update_cause_on_failure(state: &mut CycleScanState, rows: &ByCategory<Category>) {
        if state.failure && state.cause != "cancelled" {
            state.cause = rows
                .iter()
                .flat_map(|r| &r.reasons)
                .copied()
                .find(|r| {
                    matches!(
                        *r,
                        "filesystem-changed"
                            | "unsafe-descendant"
                            | "io-error"
                            | "device-changed"
                            | "overlapping-root"
                            | "root-missing"
                            | "unsafe-or-unreadable"
                            | "numeric-overflow"
                            | "depth-bound"
                            | "resource-bound"
                    )
                })
                .unwrap_or(state.cause);
        }
    }

    fn cycle_with_clock(
        &mut self,
        binding: ScanBinding<&Path>,
        cancelled: &AtomicBool,
        max_entries: usize,
        max_time: Duration,
        elapsed: impl Fn() -> Duration,
    ) -> Cycle {
        let mut state =
            self.run_scan_phase(binding.owned(), max_entries, max_time, &elapsed, cancelled);

        let covered_steps = self.sweep_steps;
        let shared_inodes = self.shared.len();
        let all_done = !self.units.is_empty() && self.units.iter().all(|u| u.done);
        let mut rows = self.rows.clone();
        self.finalize_cycle_rows(
            &mut state,
            &mut rows,
            all_done,
            max_entries,
            max_time,
            &elapsed,
            cancelled,
        );
        Self::update_cause_on_failure(&mut state, &rows);
        let unresolved_shared: usize = self
            .shared_counts
            .entries()
            .filter(|(category, _)| rows[*category].status != "complete")
            .map(|(_, n)| n)
            .sum();

        let complete = rows.iter().all(|r| r.status == "complete");
        let outcome = if state.cause == "cancelled" {
            "cancelled"
        } else if state.failure {
            "failure"
        } else if complete {
            "success"
        } else {
            "incomplete"
        };
        Cycle {
            rows,
            stage: if self.flags.changed || state.invalidated || state.cause == "filesystem-changed"
            {
                "invalidated"
            } else if complete {
                "complete"
            } else {
                "collecting"
            },
            cause: if complete { "complete" } else { state.cause },
            steps: state.steps as u64,
            covered_steps,
            shared_inodes,
            unresolved_shared,
            outcome,
            churn_observed: self.flags.churn_observed,
            refresh: None,
        }
    }
}

#[cfg(test)]
use super::MAX_TIME;
#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
