//! Bounded transient continuations. Two independently reopened metadata sweeps
//! must agree; this is an interval estimate, never an atomic filesystem snapshot.
use super::{
    open_at, pin, Category, Directory, Node, Proof, MAX_BYTES, MAX_DEPTH, MAX_ENTRIES, MAX_TIME,
};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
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

#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct Summary {
    count: u64,
    // Addition modulo 2^256 gives an order-independent SHA-256 multiset summary.
    digest: [u64; 4],
}
impl Summary {
    fn add(&mut self, path: &Path, node: Node) {
        let mut hash = Sha256::new();
        hash.update(path.as_os_str().as_bytes());
        hash.update([0]);
        for n in [
            node.device,
            node.inode,
            node.blocks.unwrap_or(u64::MAX),
            node.links,
        ] {
            hash.update(n.to_le_bytes());
        }
        hash.update([u8::from(node.directory), u8::from(node.regular)]);
        for n in node.stamp {
            hash.update(n.to_le_bytes());
        }
        let digest = hash.finalize();
        let mut carry = false;
        for (word, bytes) in self.digest.iter_mut().zip(digest.as_chunks::<8>().0) {
            let (sum, a) = word.overflowing_add(u64::from_le_bytes(*bytes));
            let (sum, b) = sum.overflowing_add(u64::from(carry));
            *word = sum;
            carry = a || b;
        }
        self.count += 1;
    }
}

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
struct Shared {
    node: Node,
    owner: usize,
}
fn rank(category: usize) -> usize {
    match category {
        4 => 5,
        5 => 4,
        _ => category,
    }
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
}

/// Kept on the serialized worker's stack, not shared with passive readers. DIR
/// never crosses threads; dropping this session closes every retained descriptor.
#[derive(Default)]
pub(in super::super) struct Session {
    binding: Option<(PathBuf, u64, Option<PathBuf>, Option<PathBuf>)>,
    proof: Vec<(PathBuf, (u64, u64))>,
    proof_complete: bool,
    units: Vec<Unit>,
    rows: [Category; 6],
    summaries: [Summary; 6],
    baseline: Option<[Summary; 6]>,
    shared: HashMap<(u64, u64), Shared>,
    directories: HashSet<(u64, u64)>,
    shared_bytes: [u64; 6],
    shared_mask: u8,
    shared_counts: [usize; 6],
    sweep_steps: u64,
    next_unit: usize,
    restart: bool,
    changed: bool,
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
        self.summaries = [Summary::default(); 6];
        self.shared.clear();
        self.directories.clear();
        self.shared_bytes = [0; 6];
        self.shared_mask = 0;
        self.shared_counts = [0; 6];
        self.sweep_steps = 0;
        self.next_unit = 0;
        self.restart = false;
        self.changed = false;
    }
    fn invalidate(&mut self) {
        self.baseline = None;
        self.units.clear(); // Release descriptors even while waiting for next cadence.
        self.rows = std::array::from_fn(|_| Category::unknown());
        self.shared.clear();
        self.directories.clear();
        self.shared_bytes = [0; 6];
        self.shared_counts = [0; 6];
        self.changed = true;
        self.restart = true;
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
        if path.as_os_str().len() > MAX_PATH || self.frame_count() >= MAX_FRAMES {
            return Err("resource-bound");
        }
        let node = Node::file(&file).map_err(|_| "unsafe-or-unreadable")?;
        let stream = Directory::new(&file).map_err(|_| "unsafe-or-unreadable")?;
        // The duplicated descriptor now belongs solely to DIR; file is dropped.
        let category = if levels == 0
            && category == 5
            && self
                .proof
                .binary_search_by(|(p, _)| p.cmp(&path))
                .is_ok_and(|i| self.proof[i].1 == node.identity())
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
        path: &Path,
        node: Node,
        category: usize,
        count: bool,
    ) -> Result<(), &'static str> {
        if node.directory {
            if self.directories.len() >= MAX_DIRECTORIES || self.directories.try_reserve(1).is_err()
            {
                return Err("resource-bound");
            }
            if !self.directories.insert(node.identity()) {
                return Err("unsafe-or-unreadable");
            }
        }
        self.summaries[category].add(path, node);
        if !count {
            return Ok(());
        }
        let bytes = node.blocks.ok_or("numeric-overflow")?;
        if !node.directory && node.links > 1 {
            self.shared_mask |= 1 << category;
            if let Some(entry) = self.shared.get_mut(&node.identity()) {
                if entry.node != node {
                    return Err("filesystem-changed");
                }
                if rank(category) < rank(entry.owner) {
                    self.shared_counts[entry.owner] -= 1;
                    self.shared_counts[category] += 1;
                    self.shared_bytes[entry.owner] -= bytes;
                    entry.owner = category;
                    self.shared_bytes[category] = self.shared_bytes[category]
                        .checked_add(bytes)
                        .filter(|n| *n <= MAX_BYTES)
                        .ok_or("numeric-overflow")?;
                }
            } else {
                if self.shared.len() >= MAX_SHARED || self.shared.try_reserve(1).is_err() {
                    return Err("resource-bound");
                }
                self.shared.insert(
                    node.identity(),
                    Shared {
                        node,
                        owner: category,
                    },
                );
                self.shared_counts[category] += 1;
                self.shared_bytes[category] = self.shared_bytes[category]
                    .checked_add(bytes)
                    .filter(|n| *n <= MAX_BYTES)
                    .ok_or("numeric-overflow")?;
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
    /// Completed subtrees are independently reopened/validated by the next sweep.
    fn guards(&self) -> Result<(), &'static str> {
        let error = |e: std::io::Error| {
            if e.kind() == std::io::ErrorKind::NotFound {
                "filesystem-changed"
            } else {
                "unsafe-or-unreadable"
            }
        };
        for unit in &self.units {
            let Some(first) = unit.frames.first() else {
                continue;
            };
            if pin(&first.path)
                .and_then(|f| Node::file(&f))
                .map_err(error)?
                != first.node
            {
                return Err("filesystem-changed");
            }
            for (i, frame) in unit.frames.iter().enumerate() {
                let node = if i == 0 {
                    Node::at(frame.fd(), c".")
                } else {
                    let name = frame
                        .path
                        .file_name()
                        .and_then(|n| CString::new(n.as_bytes()).ok())
                        .ok_or("unsafe-or-unreadable")?;
                    Node::at(unit.frames[i - 1].fd(), &name)
                };
                if node.map_err(error)? != frame.node {
                    return Err("filesystem-changed");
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
                Err(_) => {
                    self.units[unit].done = true;
                    return Err("unsafe-or-unreadable");
                }
            }
            return Ok(());
        }
        let Some(frame) = self.units[unit].frames.pop() else {
            self.units[unit].done = true;
            return Ok(());
        };
        let name = frame.stream.next().map_err(|_| "unsafe-or-unreadable")?;
        let Some(name) = name else {
            if !Node::at(frame.fd(), c".").is_ok_and(|n| n == frame.node) {
                return Err("filesystem-changed");
            }
            if self.units[unit].frames.is_empty() {
                self.units[unit].done = true;
            }
            return Ok(());
        };
        let name_c = CString::new(name.as_bytes()).map_err(|_| "unsafe-or-unreadable")?;
        let node = Node::at(frame.fd(), &name_c).map_err(|_| "unsafe-or-unreadable")?;
        if node.device != frame.node.device {
            return Err("unsafe-or-unreadable");
        }
        let path = frame.path.join(name);
        if path.as_os_str().len() > MAX_PATH {
            return Err("resource-bound");
        }
        let (levels, depth, category) = (frame.levels, frame.depth, frame.category);
        if node.directory {
            let file = open_at(frame.fd(), &name_c).map_err(|_| "unsafe-or-unreadable")?;
            if !Node::file(&file).is_ok_and(|n| n == node) {
                return Err("filesystem-changed");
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
    pub(in super::super) fn cycle(
        &mut self,
        workspace: &Path,
        generation: u64,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        proof: Result<Proof, String>,
        cancelled: &AtomicBool,
    ) -> Cycle {
        self.cycle_with_budget(
            workspace,
            generation,
            repositories,
            worktrees,
            proof,
            cancelled,
            MAX_ENTRIES,
            MAX_TIME,
        )
    }
    #[allow(clippy::too_many_arguments)]
    fn cycle_with_budget(
        &mut self,
        workspace: &Path,
        generation: u64,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        proof: Result<Proof, String>,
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
            proof,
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
        proof: Result<Proof, String>,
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
        let proof_complete = matches!(&proof, Ok(p) if p.complete && p.targets.len() <= 16384
            && p.targets.iter().all(|t| t.path.as_os_str().len() <= MAX_PATH));
        let mut targets: Vec<_> = proof
            .ok()
            .filter(|_| proof_complete)
            .into_iter()
            .flat_map(|p| p.targets)
            .filter(|p| {
                p.path.starts_with(workspace.join("tmp")) && p.path != workspace.join("tmp")
            })
            .map(|p| (p.path, (p.device, p.inode)))
            .collect();
        targets.sort();
        targets.dedup();
        let rebound = self.binding.as_ref() != Some(&binding);
        let proof_changed =
            !rebound && (self.proof != targets || self.proof_complete != proof_complete);
        if rebound {
            *self = Self::default();
            self.binding = Some(binding);
            self.proof = targets;
            self.proof_complete = proof_complete;
            self.reset_sweep();
        } else if proof_changed {
            self.proof = targets;
            self.proof_complete = proof_complete;
            self.invalidate();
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
        let mut cause = if proof_changed {
            "proof-changed"
        } else {
            "verification-pending"
        };
        let mut failure = false;
        let mut steps = 0;
        let mut touched = [false; 6];
        if unsafe_roots {
            self.invalidate();
            cause = "unsafe-or-unreadable";
            failure = true;
        } else if !self.changed {
            if let Err(reason) = self.guards() {
                self.invalidate();
                cause = reason;
                failure = reason != "filesystem-changed";
            }
        }
        while !self.changed
            && steps < max_entries
            && elapsed() < max_time
            && !cancelled.load(Ordering::Acquire)
        {
            if self.units.iter().all(|u| u.done) {
                if self.baseline.is_none()
                    && !failure
                    && self.rows.iter().all(|r| r.reasons.is_empty())
                {
                    self.baseline = Some(self.summaries);
                    self.reset_sweep();
                } else {
                    break;
                }
            }
            if self.sweep_steps >= MAX_SWEEP_STEPS {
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
                if reason == "filesystem-changed" {
                    self.invalidate();
                    break;
                }
                failure = true;
                self.issue(category, reason);
                if category == 5 {
                    self.issue(4, reason);
                }
                self.units[unit].frames.clear();
                self.units[unit].done = true;
            }
            if self.units[unit].done
                && self.rows[category].reasons.is_empty()
                && self.baseline.is_some_and(|b| {
                    b[category] != self.summaries[category]
                        || (category == 5 && b[4] != self.summaries[4])
                })
            {
                self.invalidate();
                cause = "filesystem-changed";
                break;
            }
        }
        let covered_steps = self.sweep_steps;
        let shared_inodes = self.shared.len();
        let verifying = self.baseline.is_some();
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
                let verified = verifying
                    && unit_done
                    && (self.shared_bytes[i] == 0 || predecessors_done)
                    && row.reasons.is_empty();
                row.attempted = touched[i];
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
                if i >= 4 && !self.proof_complete {
                    row.status = "partial";
                    row.reasons.push("proof-unavailable-or-incomplete");
                    if i == 4 {
                        row.allocated_bytes = None;
                        row.status = "unavailable";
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
        } else if all_done {
            if !verifying && !failure && self.rows.iter().all(|r| r.reasons.is_empty()) {
                self.baseline = Some(self.summaries);
                self.reset_sweep();
            } else {
                self.baseline = None;
                self.restart = true;
                self.units.clear();
                self.shared.clear();
                self.directories.clear();
            }
        }
        // Errors from an earlier cycle remain errors until this sweep is replaced.
        failure |= rows.iter().any(|r| {
            r.reasons.iter().any(|r| {
                matches!(
                    *r,
                    "unsafe-or-unreadable" | "numeric-overflow" | "depth-bound" | "resource-bound"
                )
            })
        });
        if failure {
            cause = rows
                .iter()
                .flat_map(|r| &r.reasons)
                .copied()
                .find(|r| {
                    matches!(
                        *r,
                        "unsafe-or-unreadable"
                            | "numeric-overflow"
                            | "depth-bound"
                            | "resource-bound"
                    )
                })
                .unwrap_or(cause);
        }
        if !proof_complete && cause == "verification-pending" {
            cause = "proof-unavailable-or-incomplete";
        }
        let complete = rows.iter().all(|r| r.status == "complete");
        let outcome = if cause == "cancelled" {
            "cancelled"
        } else if failure {
            "failure"
        } else if complete {
            "success"
        } else if !proof_complete {
            "unavailable"
        } else {
            "incomplete"
        };
        Cycle {
            rows,
            stage: if self.changed {
                "invalidated"
            } else if complete {
                "complete"
            } else if verifying {
                "verifying"
            } else {
                "collecting"
            },
            cause: if complete { "complete" } else { cause },
            steps: steps as u64,
            covered_steps,
            shared_inodes,
            unresolved_shared,
            outcome,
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
        }
    }
}

#[cfg(test)]
mod tests;
