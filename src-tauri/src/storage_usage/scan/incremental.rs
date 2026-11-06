//! Bounded single-walk interval estimates. Content churn never requires a quiet
//! sweep; physical identity/containment still fail closed. Not an atomic snapshot.
use super::{
    io_reason, open_at, physical_disposable, pin, Category, Directory, Node, MAX_BYTES, MAX_DEPTH,
};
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
pub(super) mod roots;

struct Frame {
    stream: Directory,
    path: PathBuf,
    node: Node,
    category: usize,
    // Zero means admitted data. Positive levels mean shallow catalog discovery.
    levels: usize,
    depth: usize,
}
impl Frame {
    fn fd(&self) -> RawFd {
        unsafe { libc::dirfd(self.stream.0) }
    }
}
struct Unit {
    root: Option<PathBuf>,
    category: usize,
    started: bool,
    done: bool,
    frames: Vec<Frame>,
}
pub(super) struct Shared {
    node: Node,
    owner: usize,
    uncertain: bool,
}
fn rank(category: usize) -> usize {
    category
}

pub(in super::super) struct Cycle {
    pub rows: [Category; 6],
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

/// Kept on the serialized worker's stack, not shared with passive readers. DIR
/// never crosses threads; dropping this session closes every retained descriptor.
#[derive(Default)]
pub(in super::super) struct Session {
    binding: Option<(PathBuf, u64, Option<PathBuf>, Option<PathBuf>)>,
    units: Vec<Unit>,
    rows: [Category; 6],
    shared: roots::SharedMap,
    directories: roots::DirectorySet,
    shared_bytes: [u64; 6],
    shared_mask: u8,
    shared_counts: [usize; 6],
    reported_complete: [bool; 6],
    sweep_steps: u64,
    next_unit: usize,
    restart: bool,
    changed: bool,
    churn_observed: bool,
    // Root-local callers retain contributions until their transaction commits.
    retain_completed: bool,
    shallow: [u8; 32],
    scratch_root: Option<PathBuf>,
    frame_limit: Option<usize>,
    directory_limit: Option<usize>,
    shared_limit: Option<usize>,
    // Bounded diagnostic only; never changes resource admission or raw cause.
    resource_limit: Option<&'static str>,
}

impl Session {
    fn issue(&mut self, category: usize, reason: &'static str) {
        let row = &mut self.rows[category];
        row.status = "partial";
        row.issues = row.issues.saturating_add(1);
        if !row.reasons.contains(&reason) {
            row.reasons.push(reason);
        }
    }
    fn reset_sweep(&mut self) {
        let Some((workspace, _, repos, trees)) = &self.binding else {
            return;
        };
        self.units = [
            repos.clone(),
            trees.clone(),
            Some(workspace.join("epics")),
            Some(workspace.join("artifacts")),
            Some(workspace.join("tmp")),
        ]
        .into_iter()
        .zip([0, 1, 2, 3, 5])
        .map(|(root, category)| Unit {
            root,
            category,
            started: false,
            done: false,
            frames: vec![],
        })
        .collect();
        self.rows = std::array::from_fn(|_| Category::unknown());
        self.shared.clear();
        self.directories.clear();
        self.shared_bytes = [0; 6];
        self.shared_mask = 0;
        self.reported_complete = [false; 6];
        self.shared_counts = [0; 6];
        self.sweep_steps = 0;
        self.next_unit = 0;
        self.restart = false;
        self.changed = false;
        self.churn_observed = false;
        self.resource_limit = None;
    }
    fn invalidate(&mut self) {
        self.units.clear(); // Release descriptors even while waiting for next cadence.
        self.rows = std::array::from_fn(|_| Category::unknown());
        self.shared.clear();
        self.directories.clear();
        self.shared_bytes = [0; 6];
        self.shared_counts = [0; 6];
        self.changed = true;
        self.restart = true;
    }
    fn reject_unit(&mut self, unit: usize, reason: &'static str) {
        let category = self.units[unit].category;
        self.issue(category, reason);
        // Uncertain physical coverage is not an observed empty root.
        self.rows[category].allocated_bytes = None;
        self.rows[category].attempted = true;
        if category == 5 {
            self.issue(4, reason);
            self.rows[4].allocated_bytes = None;
            self.rows[4].attempted = true;
        }
        self.units[unit].frames.clear();
        self.units[unit].done = true;
    }
    fn frame_count(&self) -> usize {
        self.units.iter().map(|u| u.frames.len()).sum()
    }
    fn push(
        &mut self,
        unit: usize,
        file: File,
        path: PathBuf,
        category: usize,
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
        // The duplicated descriptor now belongs solely to DIR; file is dropped.
        // Only an opened physical directory reached through the pinned tmp
        // traversal can start the disposable partition. Descendants inherit it.
        let category = if levels == 0
            && category == 5
            && self.units[unit]
                .root
                .as_deref()
                .and(
                    self.scratch_root
                        .as_deref()
                        .or(self.units[unit].root.as_deref()),
                )
                .is_some_and(|root| physical_disposable(root, &path))
        {
            4
        } else {
            category
        };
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
        category: usize,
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
            self.shared_mask |= 1 << category;
            if let Some(entry) = self.shared.get_mut(&node.identity()) {
                // First known-shared sample wins for this interval, even after
                // allocation/link changes. Never transfer a later sample amount.
                self.churn_observed |= entry.node != node;
                entry.uncertain |=
                    entry.node.regular != node.regular || entry.node.birth != node.birth;
                let bytes = entry.node.blocks.ok_or("numeric-overflow")?;
                if rank(category) < rank(entry.owner) {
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
    /// Validate live streams, root placement and every retained parent-child edge.
    /// Mutable allocation/stamps are samples, not physical safety invariants.
    fn guards(&mut self, unit: usize) -> Result<(), &'static str> {
        if let Some(first) = self.units[unit].frames.first() {
            let current = pin(&first.path)
                .and_then(|f| Node::file(&f))
                .map_err(io_reason)?;
            self.churn_observed |= current != first.node;
            if !current.same_directory(first.node) {
                return Err(if current.device != first.node.device {
                    "device-changed"
                } else {
                    "filesystem-changed"
                });
            }
            for i in 0..self.units[unit].frames.len() {
                let frame = &self.units[unit].frames[i];
                let node = if i == 0 {
                    Node::at(frame.fd(), c".")
                } else {
                    let name = frame
                        .path
                        .file_name()
                        .and_then(|n| CString::new(n.as_bytes()).ok())
                        .ok_or("unsafe-or-unreadable")?;
                    Node::at(self.units[unit].frames[i - 1].fd(), &name)
                };
                match node {
                    Err(e) if i > 0 && e.kind() == std::io::ErrorKind::NotFound => {
                        self.units[unit].frames.truncate(i);
                        self.churn_observed = true;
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
                        self.churn_observed = true;
                        return Ok(());
                    }
                    Ok(current) => {
                        self.churn_observed |= current != frame.node;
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
    fn step(&mut self, unit: usize) -> Result<(), &'static str> {
        let category = self.units[unit].category;
        if !self.units[unit].started {
            self.units[unit].started = true;
            self.rows[category] = Category::empty();
            if category == 5 {
                self.rows[4] = Category::empty();
            }
            let Some(root) = self.units[unit].root.clone() else {
                self.units[unit].done = true;
                self.rows[category].allocated_bytes = None;
                return Err("unsafe-or-unreadable");
            };
            match pin(&root) {
                Ok(file) => self.push(
                    unit,
                    file,
                    root,
                    category,
                    match category {
                        0 => 1,
                        1 => 2,
                        _ => 0,
                    },
                    0,
                )?,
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
                .map_err(|_| "unsafe-or-unreadable")?;
                Node::at(parent.fd(), &name)
            } else {
                pin(&frame.path).and_then(|f| Node::file(&f))
            };
            match edge {
                Err(e)
                    if !self.units[unit].frames.is_empty()
                        && e.kind() == std::io::ErrorKind::NotFound =>
                {
                    self.churn_observed = true;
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
                    self.churn_observed = true;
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
        unit: usize,
        frame: Frame,
        name: std::ffi::OsString,
    ) -> Result<(), &'static str> {
        let name_c = CString::new(name.as_bytes()).map_err(|_| "unsafe-or-unreadable")?;
        let node = match Node::at(frame.fd(), &name_c) {
            Ok(node) => node,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.churn_observed = true;
                self.units[unit].frames.push(frame);
                return Ok(());
            }
            Err(error) => return Err(io_reason(error)),
        };
        if node.device != frame.node.device {
            return Err("device-changed");
        }
        if self.retain_completed && frame.depth == 0 && frame.levels == 0 && frame.category < 4 {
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
                    self.churn_observed = true;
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
                        if category == 0 { 1 } else { 2 },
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
    #[allow(clippy::too_many_arguments)]
    fn cycle_with_budget(
        &mut self,
        workspace: &Path,
        generation: u64,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        cancelled: &AtomicBool,
        max_entries: usize,
        max_time: Duration,
    ) -> Cycle {
        let started = Instant::now();
        self.cycle_with_clock(
            workspace,
            generation,
            repositories,
            worktrees,
            cancelled,
            max_entries,
            max_time,
            || started.elapsed(),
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
        max_entries: usize,
        max_time: Duration,
        elapsed: impl Fn() -> Duration,
    ) -> Cycle {
        let binding = (
            workspace.to_owned(),
            generation,
            repositories.map(Path::to_owned),
            worktrees.map(Path::to_owned),
        );
        if self.binding.as_ref() != Some(&binding) {
            *self = Self::default();
            self.binding = Some(binding);
            self.reset_sweep();
        } else if self.restart {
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
        let mut touched = [false; 6];
        if unsafe_roots {
            self.invalidate();
            cause = "unsafe-or-unreadable";
            failure = true;
        } else {
            for unit in 0..self.units.len() {
                if let Err(reason) = self.guards(unit) {
                    invalidated = true;
                    self.reject_unit(unit, reason);
                    cause = reason;
                    failure = true;
                }
            }
        }
        while !self.changed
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
            let unit = self.next_unit % 5;
            self.next_unit = (self.next_unit + 1) % 5;
            if self.units[unit].done {
                continue;
            }
            let category = self.units[unit].category;
            touched[category] = true;
            if category == 5 {
                touched[4] = true;
            }
            steps += 1;
            self.sweep_steps += 1;
            if let Err(reason) = self.step(unit) {
                cause = reason;
                failure = true;
                self.reject_unit(unit, reason);
            }
        }
        let covered_steps = self.sweep_steps;
        let shared_inodes = self.shared.len();
        let all_done = !self.units.is_empty() && self.units.iter().all(|u| u.done);
        let mut rows = self.rows.clone();
        if !self.changed {
            if steps >= max_entries && !all_done {
                cause = "entry-budget";
            } else if elapsed() >= max_time && !all_done {
                cause = "time-budget";
            }
            for (i, row) in rows.iter_mut().enumerate() {
                let unit_done = self
                    .units
                    .iter()
                    .find(|u| u.category == if i == 4 { 5 } else { i })
                    .is_some_and(|u| u.done);
                let predecessors_done = self
                    .units
                    .iter()
                    .filter(|u| rank(u.category) <= rank(i))
                    .all(|u| u.done && self.rows[u.category].reasons.is_empty());
                let verified = unit_done
                    && (self.shared_bytes[i] == 0 || predecessors_done)
                    && row.reasons.is_empty();
                row.attempted = touched[i]
                    || !row.reasons.is_empty()
                    || (verified && !self.reported_complete[i]);
                if verified {
                    row.allocated_bytes = row
                        .allocated_bytes
                        .and_then(|n| n.checked_add(self.shared_bytes[i]))
                        .filter(|n| *n <= MAX_BYTES);
                    if row.allocated_bytes.is_none() {
                        row.reasons.push("numeric-overflow");
                        failure = true;
                    }
                }
                if verified && row.allocated_bytes.is_some() {
                    self.reported_complete[i] = true;
                }
                if !verified || row.allocated_bytes.is_none() {
                    if row.allocated_bytes.is_some() {
                        row.status = "partial";
                    }
                    if !row.reasons.contains(&cause) {
                        row.reasons.push(cause);
                    }
                    if self.shared_mask & (1 << i) != 0 {
                        row.reasons.push("shared-links-unresolved");
                    }
                }
            }
        } else {
            for row in &mut rows {
                row.status = "partial";
                row.attempted = true;
                row.reasons.push(cause);
            }
        }
        let unresolved_shared = self
            .shared_counts
            .iter()
            .enumerate()
            .filter(|(i, _)| rows[*i].status != "complete")
            .map(|(_, n)| n)
            .sum();
        if cancelled.load(Ordering::Acquire) {
            self.invalidate();
            cause = "cancelled";
            for row in &mut rows {
                row.status = "partial";
                row.reasons.push(cause);
            }
        } else if all_done && !self.retain_completed {
            self.restart = true;
            self.units.clear();
            self.shared.clear();
            self.directories.clear();
        }
        // Errors from an earlier cycle remain errors until this sweep is replaced.
        failure |= rows.iter().any(|r| {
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
        if failure && cause != "cancelled" {
            cause = rows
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
                .unwrap_or(cause);
        }
        let complete = rows.iter().all(|r| r.status == "complete");
        let outcome = if cause == "cancelled" {
            "cancelled"
        } else if failure {
            "failure"
        } else if complete {
            "success"
        } else {
            "incomplete"
        };
        Cycle {
            rows,
            stage: if self.changed || invalidated || cause == "filesystem-changed" {
                "invalidated"
            } else if complete {
                "complete"
            } else {
                "collecting"
            },
            cause: if complete { "complete" } else { cause },
            steps: steps as u64,
            covered_steps,
            shared_inodes,
            unresolved_shared,
            outcome,
            churn_observed: self.churn_observed,
            refresh: None,
        }
    }
}

#[cfg(test)]
impl From<[Category; 6]> for Cycle {
    fn from(rows: [Category; 6]) -> Self {
        Self {
            rows,
            stage: "complete",
            cause: "complete",
            steps: 0,
            covered_steps: 0,
            shared_inodes: 0,
            unresolved_shared: 0,
            outcome: "success",
            churn_observed: false,
            refresh: None,
        }
    }
}

#[cfg(test)]
use super::MAX_TIME;
#[cfg(test)]
mod tests;
