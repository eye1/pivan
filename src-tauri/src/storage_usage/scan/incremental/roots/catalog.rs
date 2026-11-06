//! Resumable shallow discovery; an incomplete/failed generation never proves
//! absence. Catalog containers own only their blocks and non-delegated entries.
use super::{
    io_reason, open_at, pin, Directory, Membership, Node, Sample, SharedMap, SharedRecognition,
    MAX_BYTES, MAX_IDENTITIES, MAX_PATH, MAX_ROOTS,
};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::CString;
use std::fs::File;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::rc::Rc;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Descriptor {
    pub path: PathBuf,
    pub category: usize,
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
        format!("{}:{}:{path_key}", self.category, u8::from(self.container))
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
    bytes: [u64; 6],
    shared: SharedMap,
}
#[derive(Default)]
pub(super) struct Catalog {
    queue: Vec<(PathBuf, usize)>,
    frames: Vec<Discovery>,
    pub seen: HashSet<String>,
    recognition: Rc<RefCell<SharedRecognition>>,
    pub complete: bool,
    pub failed: bool,
    pub tasks_complete: bool,
    pub last_category: usize,
    pub completed_categories: [bool; 6],
    pub churn: bool,
}
pub(super) struct DiscoveryStep {
    pub roots: Vec<Descriptor>,
    pub sample: Option<(Descriptor, Sample)>,
    pub task: Option<((String, String), PathBuf)>,
    pub gone: Option<PathBuf>,
}
fn selector(name: &std::ffi::OsStr, prefix: u8, slug: bool) -> Option<String> {
    let bytes = name.as_bytes();
    if bytes.len() < 5
        || bytes[0] != prefix
        || !bytes[1..5].iter().all(u8::is_ascii_digit)
        || if slug {
            bytes.len() > 5 && bytes[5] != b'-'
        } else {
            bytes.len() != 5
        }
    {
        return None;
    }
    Some(std::str::from_utf8(&bytes[..5]).ok()?.to_owned())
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
                (workspace.join("tmp"), 5),
                (workspace.join("artifacts"), 3),
                (workspace.join("epics"), 2),
            ]
            .into_iter()
            .chain(trees.map(|p| (p.to_owned(), 1)))
            .chain(repos.map(|p| (p.to_owned(), 0)))
            .collect(),
            recognition,
            ..Self::default()
        }
    }
    fn open(
        &mut self,
        path: PathBuf,
        category: usize,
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
        category: usize,
        level: usize,
        now: i64,
    ) -> Result<Descriptor, &'static str> {
        let node = Node::file(&file).map_err(io_reason)?;
        let desc = Descriptor {
            path,
            category,
            container: true,
            identity: node,
        };
        let stream = Directory::new(&file).map_err(io_reason)?;
        let mut bytes = [0; 6];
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
    pub(super) fn abandon_current(&mut self) {
        self.frames.clear();
        self.failed = true;
        self.completed_categories[self.last_category] = false;
        if self.last_category == 2 {
            self.tasks_complete = false;
        }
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
                        self.completed_categories[category] = true;
                        if category == 2 {
                            self.tasks_complete = true;
                        }
                    }
                    Err(reason) => {
                        self.failed = true;
                        return Err(reason);
                    }
                }
                return Ok(result);
            }
            self.complete = true;
            return Ok(result);
        }
        for frame in &mut self.frames {
            frame.clock_changed |= now < frame.last_wall;
            frame.last_wall = now;
            frame.start = frame.start.min(now);
            frame.end = frame.end.max(now);
        }
        // Re-pin retained ancestors on each bounded discovery step. Never read
        // an unbound old descriptor after a catalog parent was replaced.
        for i in 0..self.frames.len() {
            let frame = &self.frames[i];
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
                        self.completed_categories[category] = true;
                        if category == 2 {
                            self.tasks_complete = true;
                        }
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
            self.churn |= current != frame.desc.identity;
        }
        let frame = self.frames.last_mut().ok_or("catalog-error")?;
        let Some(name) = frame.stream.next().map_err(io_reason)? else {
            let frame = self.frames.pop().ok_or("catalog-error")?;
            let current = match pin(&frame.desc.path).and_then(|f| Node::file(&f)) {
                Ok(node) => node,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    self.churn = true;
                    result.gone = Some(frame.desc.path);
                    if frame.level == 0 {
                        self.completed_categories[frame.desc.category] = true;
                        if frame.desc.category == 2 {
                            self.tasks_complete = true;
                        }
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
                self.completed_categories[frame.desc.category] = true;
                if frame.desc.category == 2 {
                    self.tasks_complete = true;
                }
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
            return Ok(result);
        };
        let name_c = CString::new(name.as_bytes()).map_err(|_| "unsafe-or-unreadable")?;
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
        if node.directory {
            let child = match open_at(frame.file.as_raw_fd(), &name_c) {
                Ok(child) => child,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    self.churn = true;
                    return Ok(result);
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
            let discover = match category {
                0 => false,
                1 => frame.level == 0,
                2 => frame.level == 0,
                5 => frame.level == 0 && selector(&name, b'E', false).is_some(),
                _ => false,
            };
            if discover {
                let level = frame.level + 1;
                let desc = self.push(child, path, category, level, now)?;
                self.seen.insert(desc.key());
                result.roots.push(desc);
            } else {
                let admitted = if category <= 1 {
                    Node::at(child.as_raw_fd(), c".git")
                        .is_ok_and(|git| git.directory || git.regular)
                        && pivan_domain::source_browser::checkout_at_depth(
                            &path,
                            if category == 0 {
                                self.queue_root(0).unwrap_or(&path)
                            } else {
                                self.queue_root(1).unwrap_or(&path)
                            },
                            if category == 0 { 1 } else { 2 },
                        )
                } else {
                    true
                };
                if admitted {
                    if category == 2 {
                        if let (Some(epic), Some(task)) = (
                            path.parent()
                                .and_then(Path::file_name)
                                .and_then(|n| selector(n, b'E', true)),
                            selector(&name, b'T', true),
                        ) {
                            result.task = Some(((epic, task), path.clone()));
                        }
                    }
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
        } else if category >= 2 {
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
                    frame.shared.try_reserve(1).map_err(|_| "resource-bound")?;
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
        if self.seen.len() > MAX_ROOTS {
            return Err("resource-bound");
        }
        Ok(result)
    }
    fn queue_root(&self, category: usize) -> Option<&Path> {
        self.frames
            .first()
            .filter(|f| f.desc.category == category)
            .map(|f| f.desc.path.as_path())
    }
}
