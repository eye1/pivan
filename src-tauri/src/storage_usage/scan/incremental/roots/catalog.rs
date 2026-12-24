use super::{
    io_reason, open_at, pin, ByCategory, Directory, Membership, Node, Sample, ScanCategory,
    SharedMap, SharedRecognition, MAX_BYTES, MAX_IDENTITIES, MAX_PATH, MAX_ROOTS,
};
use pivan_domain::task::identity::catalog_folder_selector;
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::CString;
use std::fs::File;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use ScanCategory::{Artifacts, MainRepos, OtherScratch, TaskFiles, Worktrees};

const MAX_TASK_HINTS: usize = 65_536;
const MAX_TASK_HINT_PATH_BYTES: usize = 16 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Descriptor {
    pub path: PathBuf,
    pub category: ScanCategory,
    pub container: bool,
    pub identity: Node,
}
impl Descriptor {
    pub(super) fn key(&self) -> String {
        use sha2::{Digest, Sha256};
        let digest = Sha256::digest(self.path.as_os_str().as_bytes());
        let path_key = digest
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        let (category, container) = (u8::from(self.category), u8::from(self.container));
        format!("{category}:{container}:{path_key}")
    }
}
struct Discovery {
    file: File,
    stream: Directory,
    desc: Descriptor,
    level: usize,
    start: i64,
    end: i64,
    last_wall: i64,
    clock_changed: bool,
    bytes: ByCategory<u64>,
    shared: SharedMap,
}
impl Discovery {
    fn indexing_tasks(&self) -> bool {
        !self.desc.container && self.desc.category == TaskFiles
    }
}

#[derive(Default)]
pub(super) struct CatalogFlags {
    pub complete: bool,
    pub failed: bool,
    pub tasks_complete: bool,
}

#[derive(Default)]
pub(super) struct Catalog {
    queue: Vec<(PathBuf, ScanCategory)>,
    frames: Vec<Discovery>,
    pub seen: HashSet<String>,
    recognition: Rc<RefCell<SharedRecognition>>,
    pub state: CatalogFlags,
    pub churn: bool,
    pub last_category: ScanCategory,
    pub completed_categories: ByCategory<bool>,
    task_hints: usize,
    task_hint_path_bytes: usize,
}
pub(super) struct DiscoveryStep {
    pub roots: Vec<Descriptor>,
    pub sample: Option<(Descriptor, Sample)>,
    pub task: Option<((String, String), PathBuf)>,
    pub gone: Option<PathBuf>,
}
fn selector(name: &std::ffi::OsStr, prefix: u8, allow_slug_suffix: bool) -> Option<String> {
    catalog_folder_selector(name.as_bytes(), prefix, allow_slug_suffix).map(str::to_owned)
}
impl Catalog {
    pub(super) fn new(
        workspace: &Path,
        repos: Option<&Path>,
        trees: Option<&Path>,
        recognition: Rc<RefCell<SharedRecognition>>,
    ) -> Self {
        Self {
            queue: vec![
                (workspace.join(WORKSPACE_SCRATCH_DIR), OtherScratch),
                (workspace.join("artifacts"), Artifacts),
                (workspace.join("epics"), TaskFiles),
            ]
            .into_iter()
            .chain(trees.map(|p| (p.to_owned(), Worktrees)))
            .chain(repos.map(|p| (p.to_owned(), MainRepos)))
            .collect(),
            recognition,
            ..Self::default()
        }
    }
    fn open(
        &mut self,
        path: PathBuf,
        category: ScanCategory,
        level: usize,
        now: i64,
    ) -> Result<Descriptor, &'static str> {
        let file = pin(&path).map_err(io_reason)?;
        self.push(file, path, category, level, now)
    }
    fn push(
        &mut self,
        file: File,
        path: PathBuf,
        category: ScanCategory,
        level: usize,
        now: i64,
    ) -> Result<Descriptor, &'static str> {
        let node = Node::file(&file).map_err(io_reason)?;
        let desc = Descriptor {
            path,
            category,
            container: category != TaskFiles || level == 0,
            identity: node,
        };
        let stream = Directory::new(&file).map_err(io_reason)?;
        let mut bytes = ByCategory::<u64>::default();
        bytes[category] = node.blocks.ok_or("numeric-overflow")?;
        self.frames.push(Discovery {
            file,
            stream,
            desc: desc.clone(),
            level,
            start: now,
            end: now,
            last_wall: now,
            clock_changed: false,
            bytes,
            shared: SharedMap::bound(self.recognition.clone()),
        });
        Ok(desc)
    }
    fn complete(&mut self, category: ScanCategory) {
        self.completed_categories[category] = true;
        if category == TaskFiles {
            self.state.tasks_complete = true;
        }
    }
    pub(super) fn abandon_current(&mut self) {
        self.frames.clear();
        self.state.failed = true;
        self.completed_categories[self.last_category] = false;
        if self.last_category == TaskFiles {
            self.state.tasks_complete = false;
        }
    }

    fn update_and_validate_frames(
        &mut self,
        now: i64,
        result: &mut DiscoveryStep,
    ) -> Result<bool, &'static str> {
        for frame in &mut self.frames {
            frame.clock_changed |= now < frame.last_wall;
            frame.last_wall = now;
            frame.start = frame.start.min(now);
            frame.end = frame.end.max(now);
        }
        for (i, frame) in self.frames.iter().enumerate() {
            let current = match pin(&frame.desc.path).and_then(|f| Node::file(&f)) {
                Ok(node) => node,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    let path = frame.desc.path.clone();
                    let level = frame.level;
                    let category = frame.desc.category;
                    self.frames.truncate(i);
                    self.churn = true;
                    result.gone = Some(path);
                    if level == 0 {
                        self.complete(category);
                    }
                    return Ok(false);
                }
                Err(e) => return Err(io_reason(e)),
            };
            if !current.same_directory(frame.desc.identity) {
                return Err(if current.device != frame.desc.identity.device {
                    "device-changed"
                } else {
                    "filesystem-changed"
                });
            }
            self.churn |= current != frame.desc.identity;
        }
        Ok(true)
    }

    fn complete_last_frame(
        &mut self,
        mut result: DiscoveryStep,
    ) -> Result<DiscoveryStep, &'static str> {
        let frame = self.frames.pop().ok_or("catalog-error")?;
        let current = match pin(&frame.desc.path).and_then(|f| Node::file(&f)) {
            Ok(node) => node,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.churn = true;
                result.gone = Some(frame.desc.path);
                if frame.level == 0 {
                    self.complete(frame.desc.category);
                }
                return Ok(result);
            }
            Err(e) => return Err(io_reason(e)),
        };
        if !current.same_directory(frame.desc.identity) {
            return Err(if current.device != frame.desc.identity.device {
                "device-changed"
            } else {
                "filesystem-changed"
            });
        }
        if frame.level == 0 {
            self.complete(frame.desc.category);
        }
        if frame.indexing_tasks() {
            return Ok(result);
        }
        result.sample = Some((
            frame.desc.clone(),
            Sample {
                shallow: None,
                identity: frame.desc.identity,
                start: frame.start,
                end: frame.end,
                sequence: 0,
                clock_changed: frame.clock_changed,
                non_shared_sample_bytes: frame.bytes,
                shared: frame
                    .shared
                    .values()
                    .map(|s| Membership {
                        node: s.node,
                        category: s.owner,
                        uncertain: s.uncertain,
                    })
                    .collect(),
                directories: vec![frame.desc.identity.identity()],
                churn: false,
            },
        ));
        Ok(result)
    }

    #[allow(clippy::too_many_arguments, reason = "filesystem entry attributes")]
    fn step_on_node(
        &mut self,
        name: &std::ffi::OsStr,
        name_c: &std::ffi::CString,
        path: std::path::PathBuf,
        category: ScanCategory,
        node: Node,
        result: &mut DiscoveryStep,
        now: i64,
    ) -> Result<(), &'static str> {
        let frame = self.frames.last_mut().ok_or("catalog-error")?;
        if node.directory {
            let child = match open_at(frame.file.as_raw_fd(), name_c) {
                Ok(child) => child,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    self.churn = true;
                    return Ok(());
                }
                Err(e) => return Err(io_reason(e)),
            };
            let current = Node::file(&child).map_err(io_reason)?;
            if !current.same_directory(node) {
                return Err(if current.device != node.device {
                    "device-changed"
                } else {
                    "filesystem-changed"
                });
            }
            let discover = frame.level == 0
                && (category == Worktrees
                    || (category == TaskFiles && selector(name, b'E', true).is_some())
                    || (category == OtherScratch && selector(name, b'E', false).is_some()));
            if discover {
                let level = frame.level + 1;
                let desc = self.push(child, path, category, level, now)?;
                self.seen.insert(desc.key());
                result.roots.push(desc);
            } else {
                let admitted = if category <= Worktrees {
                    Node::at(child.as_raw_fd(), c".git")
                        .is_ok_and(|git| git.directory || git.regular)
                        && pivan_domain::source_browser::checkout_at_depth(
                            &path,
                            self.queue_root(category).unwrap_or(&path),
                            category.checkout_levels(),
                        )
                } else {
                    true
                };
                if admitted {
                    let desc = Descriptor {
                        path,
                        category,
                        container: false,
                        identity: node,
                    };
                    self.seen.insert(desc.key());
                    result.roots.push(desc);
                }
            }
        } else if category >= TaskFiles {
            let bytes = node.blocks.ok_or("numeric-overflow")?;
            if node.links > 1 || frame.shared.known(node.identity()) {
                if let Some(entry) = frame.shared.get_mut(&node.identity()) {
                    self.churn |= entry.node != node;
                    entry.uncertain |=
                        entry.node.regular != node.regular || entry.node.birth != node.birth;
                } else {
                    if frame.shared.len() >= MAX_IDENTITIES {
                        return Err("resource-bound");
                    }
                    frame.shared.try_reserve(1).map_err(|_e| "resource-bound")?;
                    frame.shared.stage(node.identity())?;
                    frame.shared.insert(
                        node.identity(),
                        super::super::Shared {
                            node,
                            owner: category,
                            uncertain: false,
                        },
                    );
                }
            } else {
                frame.bytes[category] = frame.bytes[category]
                    .checked_add(bytes)
                    .filter(|n| *n <= MAX_BYTES)
                    .ok_or("numeric-overflow")?;
            }
        }
        Ok(())
    }

    fn index_task(
        &mut self,
        name: &std::ffi::OsStr,
        result: &mut DiscoveryStep,
    ) -> Result<(), &'static str> {
        let frame = self.frames.last().ok_or("catalog-error")?;
        let Some(task) = selector(name, b'T', true) else {
            return Ok(());
        };
        let path = frame.desc.path.join(name);
        let name_c = CString::new(name.as_bytes()).map_err(|_e| "unsafe-or-unreadable")?;
        let node = match Node::at(frame.file.as_raw_fd(), &name_c) {
            Ok(node) => node,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.churn = true;
                return Ok(());
            }
            Err(e) => return Err(io_reason(e)),
        };
        if !node.directory
            || node.device != frame.desc.identity.device
            || path.as_os_str().len() > MAX_PATH
        {
            return Ok(());
        }
        let epic = frame
            .desc
            .path
            .file_name()
            .and_then(|n| selector(n, b'E', true))
            .ok_or("catalog-error")?;
        self.task_hints += 1;
        self.task_hint_path_bytes += path.capacity();
        if self.task_hints > MAX_TASK_HINTS || self.task_hint_path_bytes > MAX_TASK_HINT_PATH_BYTES
        {
            return Err("task-index-bound");
        }
        result.task = Some(((epic, task), path));
        Ok(())
    }

    pub(super) fn step(&mut self, now: i64) -> Result<DiscoveryStep, &'static str> {
        let mut result = DiscoveryStep {
            roots: vec![],
            sample: None,
            task: None,
            gone: None,
        };
        if self.frames.is_empty() {
            if let Some((path, category)) = self.queue.pop() {
                self.last_category = category;
                match self.open(path.clone(), category, 0, now) {
                    Ok(desc) => {
                        self.seen.insert(desc.key());
                        result.roots.push(desc);
                    }
                    Err("root-missing") => {
                        result.gone = Some(path);
                        self.complete(category);
                    }
                    Err(reason) => {
                        self.state.failed = true;
                        return Err(reason);
                    }
                }
                return Ok(result);
            }
            self.state.complete = true;
            return Ok(result);
        }
        if !self.update_and_validate_frames(now, &mut result)? {
            return Ok(result);
        }
        let frame = self.frames.last_mut().ok_or("catalog-error")?;
        let Some(name) = frame.stream.next().map_err(io_reason)? else {
            return self.complete_last_frame(result);
        };
        if frame.indexing_tasks() {
            self.index_task(&name, &mut result)?;
            return Ok(result);
        }
        let name_c = CString::new(name.as_bytes()).map_err(|_e| "unsafe-or-unreadable")?;
        let node = match Node::at(frame.file.as_raw_fd(), &name_c) {
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.churn = true;
                return Ok(result);
            }
            Err(e) => return Err(io_reason(e)),
        };
        if node.device != frame.desc.identity.device {
            return Err("device-changed");
        }
        let path = frame.desc.path.join(&name);
        if path.as_os_str().len() > MAX_PATH {
            return Err("resource-bound");
        }
        let category = frame.desc.category;
        self.step_on_node(
            name.as_os_str(),
            &name_c,
            path,
            category,
            node,
            &mut result,
            now,
        )?;
        if self.seen.len() > MAX_ROOTS {
            return Err("folder-count-bound");
        }
        Ok(result)
    }
    fn queue_root(&self, category: ScanCategory) -> Option<&Path> {
        self.frames
            .first()
            .filter(|f| f.desc.category == category)
            .map(|f| f.desc.path.as_path())
    }
}
