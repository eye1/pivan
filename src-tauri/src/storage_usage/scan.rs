//! Read-only allocated-block observation. Every descent is descriptor-relative,
//! O_NOFOLLOW, identity checked and confined to the selected root's device.
#[cfg(test)]
use std::collections::{HashMap, HashSet};
mod incremental;
pub(super) use incremental::{
    roots::{Provenance, RootSession as Session},
    Cycle,
};
use std::ffi::{CStr, CString, OsString};
use std::fs::{File, OpenOptions};
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
#[cfg(target_os = "macos")]
use std::os::macos::fs::MetadataExt as DarwinMetadataExt;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
#[cfg(test)]
use std::path::PathBuf;
use std::path::{Component, Path};
#[cfg(test)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(test)]
use std::time::Duration;
#[cfg(test)]
use std::time::Instant;

use super::Category;
const MAX_BYTES: u64 = (1 << 53) - 1;
#[cfg(test)]
const MAX_ENTRIES: usize = 2_000_000;
const MAX_DEPTH: usize = 128;
#[cfg(test)]
const MAX_TIME: Duration = Duration::from_secs(60);

// Test-only legacy proof inputs ensure observation never depends on deletion permission.
#[cfg(test)]
#[allow(dead_code)]
#[derive(Clone, Debug)]
pub(super) struct ProofTarget {
    path: PathBuf,
    device: u64,
    inode: u64,
}
#[cfg(test)]
#[allow(dead_code)]
pub(super) struct Proof {
    pub targets: Vec<ProofTarget>,
    pub complete: bool,
}

/// Called only for an opened directory inside the already admitted tmp tree.
/// The shape is relative to that physical root, never a suffix or alias target.
fn physical_disposable(tmp: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(tmp) else {
        return false;
    };
    let mut parts = relative.components();
    let id = |part: Option<Component<'_>>, prefix: u8| {
        let Some(Component::Normal(name)) = part else {
            return false;
        };
        let bytes = name.as_bytes();
        bytes.len() == 5 && bytes[0] == prefix && bytes[1..].iter().all(u8::is_ascii_digit)
    };
    id(parts.next(), b'E')
        && id(parts.next(), b'T')
        && parts.next() == Some(Component::Normal(std::ffi::OsStr::new("disposable")))
        && parts.next().is_none()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
struct Node {
    device: u64,
    inode: u64,
    blocks: Option<u64>,
    directory: bool,
    regular: bool,
    links: u64,
    stamp: [i64; 5],
    birth: Option<[i64; 2]>,
}
impl Node {
    fn file(file: &File) -> std::io::Result<Self> {
        let m = file.metadata()?;
        Ok(Self {
            device: m.dev(),
            inode: m.ino(),
            blocks: m.blocks().checked_mul(512),
            directory: m.is_dir(),
            regular: m.is_file(),
            links: m.nlink(),
            #[cfg(target_os = "macos")]
            birth: Some([m.st_birthtime(), m.st_birthtime_nsec()]),
            #[cfg(not(target_os = "macos"))]
            birth: None,
            stamp: [
                m.mtime(),
                m.mtime_nsec(),
                m.ctime(),
                m.ctime_nsec(),
                i64::try_from(m.size()).unwrap_or(i64::MAX),
            ],
        })
    }
    fn at(fd: RawFd, name: &CStr) -> std::io::Result<Self> {
        let mut raw = std::mem::MaybeUninit::<libc::stat>::uninit();
        // No target is followed, including FIFO/socket/symlink entries.
        if unsafe {
            libc::fstatat(
                fd,
                name.as_ptr(),
                raw.as_mut_ptr(),
                libc::AT_SYMLINK_NOFOLLOW,
            )
        } != 0
        {
            return Err(std::io::Error::last_os_error());
        }
        let m = unsafe { raw.assume_init() };
        // Linux dev_t is already u64; Darwin needs the existing widening cast.
        // Keep the platform types explicit rather than suppressing Clippy.
        #[cfg(target_os = "linux")]
        let device = m.st_dev;
        #[cfg(not(target_os = "linux"))]
        let device = m.st_dev as u64;
        #[cfg(target_os = "linux")]
        let links = m.st_nlink;
        #[cfg(not(target_os = "linux"))]
        let links = u64::from(m.st_nlink);
        Ok(Self {
            device,
            inode: m.st_ino,
            blocks: u64::try_from(m.st_blocks)
                .ok()
                .and_then(|n| n.checked_mul(512)),
            directory: m.st_mode & libc::S_IFMT == libc::S_IFDIR,
            regular: m.st_mode & libc::S_IFMT == libc::S_IFREG,
            links,
            #[cfg(target_os = "macos")]
            birth: Some([m.st_birthtime, m.st_birthtime_nsec]),
            #[cfg(not(target_os = "macos"))]
            birth: None,
            stamp: [
                m.st_mtime,
                m.st_mtime_nsec,
                m.st_ctime,
                m.st_ctime_nsec,
                m.st_size,
            ],
        })
    }
    fn identity(self) -> (u64, u64) {
        (self.device, self.inode)
    }
    /// Mutable content metadata is not a containment invariant.
    fn same_directory(self, other: Self) -> bool {
        self.directory
            && other.directory
            && self.identity() == other.identity()
            && self.birth == other.birth
    }
}

fn io_reason(error: std::io::Error) -> &'static str {
    match error.kind() {
        std::io::ErrorKind::NotFound => "root-missing",
        std::io::ErrorKind::InvalidInput | std::io::ErrorKind::NotADirectory => {
            "unsafe-or-unreadable"
        }
        _ if error.raw_os_error() == Some(libc::ELOOP) => "unsafe-or-unreadable",
        _ if error.raw_os_error().is_some() => "io-error",
        _ => "unsafe-or-unreadable",
    }
}
fn open_at(parent: RawFd, name: &CString) -> std::io::Result<File> {
    let fd = unsafe {
        libc::openat(
            parent,
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}

/// Pin all ancestors without resolving aliases. No ancestor is enumerated.
fn pin(path: &Path) -> std::io::Result<File> {
    if !path.is_absolute() || path == Path::new("/") {
        return Err(std::io::Error::other("unsafe storage root"));
    }
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open("/")?;
    for part in path.components() {
        match part {
            Component::RootDir => (),
            Component::Normal(name) => {
                file = open_at(file.as_raw_fd(), &CString::new(name.as_bytes())?)?
            }
            _ => return Err(std::io::Error::other("nonordinary storage root")),
        }
    }
    Ok(file)
}

struct Directory(*mut libc::DIR);
impl Directory {
    fn new(file: &File) -> std::io::Result<Self> {
        let copy = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 0) };
        if copy < 0 {
            return Err(std::io::Error::last_os_error());
        }
        let dir = unsafe { libc::fdopendir(copy) };
        if dir.is_null() {
            unsafe { libc::close(copy) };
            Err(std::io::Error::last_os_error())
        } else {
            Ok(Self(dir))
        }
    }
    fn next(&self) -> std::io::Result<Option<OsString>> {
        loop {
            #[cfg(target_os = "macos")]
            let errno = unsafe { libc::__error() };
            #[cfg(not(target_os = "macos"))]
            let errno = unsafe { libc::__errno_location() };
            unsafe { *errno = 0 };
            let entry = unsafe { libc::readdir(self.0) };
            if entry.is_null() {
                return if unsafe { *errno } == 0 {
                    Ok(None)
                } else {
                    Err(std::io::Error::last_os_error())
                };
            }
            let bytes = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) }.to_bytes();
            if bytes != b"." && bytes != b".." {
                return Ok(Some(OsString::from_vec(bytes.to_vec())));
            }
        }
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0) };
    }
}

#[cfg(test)]
struct Scan<'a> {
    cancelled: &'a AtomicBool,
    started: Instant,
    entries: usize,
    max_entries: usize,
    max_time: Duration,
    shared: HashMap<(u64, u64), (Node, usize, u8)>,
    disposable_visited: bool,
    seen: HashSet<(u64, u64)>,
    tmp: PathBuf,
    categories: [Category; 6],
}
#[cfg(test)]
impl Scan<'_> {
    fn issue(&mut self, category: usize) {
        self.reason(category, "unsafe-or-unreadable");
    }
    fn reason(&mut self, category: usize, reason: &'static str) {
        let row = &mut self.categories[category];
        if row.status == "complete" {
            row.status = "partial";
        }
        row.issues = row.issues.saturating_add(1);
        if !row.reasons.contains(&reason) {
            row.reasons.push(reason);
        }
    }
    fn exhausted(&mut self, category: usize) {
        let reason = if self.cancelled.load(Ordering::Acquire) {
            "cancelled"
        } else if self.entries >= self.max_entries {
            "entry-budget"
        } else {
            "time-budget"
        };
        self.reason(category, reason);
    }
    fn available(&self) -> bool {
        !self.cancelled.load(Ordering::Acquire)
            && self.entries < self.max_entries
            && self.started.elapsed() < self.max_time
    }
    fn count(&mut self, node: Node, category: usize) {
        self.disposable_visited |= category == 4;
        // Defer multi-link non-directory blocks, never discover additional paths.
        if !node.directory && node.links > 1 {
            let entry = self
                .shared
                .entry(node.identity())
                .or_insert((node, category, 0));
            entry.2 |= 1 << category;
            // Display order is canonical: Disposable precedes Other within tmp.
            if category < entry.1 {
                entry.1 = category;
            }
            return;
        }
        if !self.seen.insert(node.identity()) {
            return;
        }
        self.add(node, category);
    }
    fn add(&mut self, node: Node, category: usize) {
        let row = &mut self.categories[category];
        let bytes = row
            .allocated_bytes
            .and_then(|n| node.blocks.and_then(|b| n.checked_add(b)))
            .filter(|n| *n <= MAX_BYTES);
        row.allocated_bytes = bytes;
        if bytes.is_none() {
            row.status = "unavailable";
            self.reason(category, "numeric-overflow");
        }
    }
    fn finish_shared(&mut self) {
        let complete = self.categories.iter().all(|c| c.status == "complete");
        for (_, (node, category, mask)) in std::mem::take(&mut self.shared) {
            if complete {
                self.add(node, category);
            } else {
                for i in 0..6 {
                    if mask & (1 << i) != 0 {
                        self.reason(i, "shared-links-unresolved");
                    }
                }
            }
        }
    }
    fn walk(&mut self, file: &File, path: &Path, category: usize, device: u64, depth: usize) {
        if !self.available() {
            self.exhausted(category);
            return;
        }
        if depth > MAX_DEPTH {
            self.reason(category, "depth-bound");
            return;
        }
        let node = match Node::file(file) {
            Ok(n) if n.device == device => n,
            _ => {
                self.issue(category);
                return;
            }
        };
        let category = if category == 5 && physical_disposable(&self.tmp, path) {
            4
        } else {
            category
        };
        if self.seen.contains(&node.identity()) {
            return;
        }
        self.count(node, category);
        let entries = match Directory::new(file) {
            Ok(d) => d,
            Err(_) => {
                self.issue(category);
                return;
            }
        };
        loop {
            if !self.available() {
                self.exhausted(category);
                break;
            }
            let name = match entries.next() {
                Ok(Some(n)) => n,
                Ok(None) => break,
                Err(_) => {
                    self.issue(category);
                    break;
                }
            };
            self.entries += 1;
            let name_c = match CString::new(name.as_bytes()) {
                Ok(n) => n,
                Err(_) => {
                    self.issue(category);
                    continue;
                }
            };
            let child = match Node::at(file.as_raw_fd(), &name_c) {
                Ok(n) => n,
                Err(_) => {
                    self.issue(category);
                    continue;
                }
            };
            if child.device != device {
                self.issue(category);
                continue;
            }
            if child.directory {
                match open_at(file.as_raw_fd(), &name_c) {
                    Ok(child_fd)
                        if Node::file(&child_fd)
                            .is_ok_and(|n| n.identity() == child.identity()) =>
                    {
                        self.walk(&child_fd, &path.join(name), category, device, depth + 1)
                    }
                    _ => self.issue(category),
                }
            } else {
                self.count(child, category);
            }
        }
    }
    fn root(&mut self, path: &Path, category: usize) {
        if !self.available() {
            self.exhausted(category);
            return;
        }
        match pin(path) {
            Ok(file) => match Node::file(&file) {
                Ok(n) => self.walk(&file, path, category, n.device, 0),
                Err(_) => self.unavailable(category),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => self.unavailable(category),
        }
    }
    fn unavailable(&mut self, category: usize) {
        self.categories[category].allocated_bytes = None;
        self.categories[category].status = "unavailable";
        self.reason(category, "unsafe-or-unreadable");
    }
    fn catalog(&mut self, root: &Path, category: usize) {
        if !self.available() {
            self.exhausted(category);
            return;
        }
        let file = match pin(root) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(_) => {
                self.unavailable(category);
                return;
            }
        };
        self.candidates(
            &file,
            root,
            root,
            category,
            if category == 0 { 1 } else { 2 },
        );
    }
    fn candidates(
        &mut self,
        file: &File,
        path: &Path,
        root: &Path,
        category: usize,
        levels: usize,
    ) {
        let dir = match Directory::new(file) {
            Ok(d) => d,
            Err(_) => {
                self.issue(category);
                return;
            }
        };
        let device = match Node::file(file) {
            Ok(n) => n.device,
            Err(_) => {
                self.issue(category);
                return;
            }
        };
        loop {
            if !self.available() {
                self.exhausted(category);
                break;
            }
            let name = match dir.next() {
                Ok(Some(n)) => n,
                Ok(None) => break,
                Err(_) => {
                    self.issue(category);
                    break;
                }
            };
            self.entries += 1;
            let Ok(name_c) = CString::new(name.as_bytes()) else {
                self.issue(category);
                continue;
            };
            let Ok(node) = Node::at(file.as_raw_fd(), &name_c) else {
                self.issue(category);
                continue;
            };
            if !node.directory {
                continue;
            }
            if node.device != device {
                self.issue(category);
                continue;
            }
            let child = path.join(name);
            let child_file = match open_at(file.as_raw_fd(), &name_c) {
                Ok(f) if Node::file(&f).is_ok_and(|n| n.identity() == node.identity()) => f,
                _ => {
                    self.issue(category);
                    continue;
                }
            };
            if levels > 1 {
                self.candidates(&child_file, &child, root, category, levels - 1);
            } else if pivan_domain::source_browser::checkout_at_depth(
                &child,
                root,
                if category == 0 { 1 } else { 2 },
            ) && CString::new(".git")
                .ok()
                .and_then(|name| Node::at(child_file.as_raw_fd(), &name).ok())
                .is_some_and(|git| git.directory || git.regular)
            {
                self.walk(&child_file, &child, category, device, 0);
            }
        }
    }
}

#[cfg(test)]
fn measure(
    workspace: &Path,
    repositories: Option<&Path>,
    worktrees: Option<&Path>,
    proof: Result<Proof, String>,
    cancelled: &AtomicBool,
) -> [Category; 6] {
    measure_with_limit(
        workspace,
        repositories,
        worktrees,
        proof,
        cancelled,
        MAX_ENTRIES,
    )
}
#[cfg(test)]
fn measure_with_limit(
    workspace: &Path,
    repositories: Option<&Path>,
    worktrees: Option<&Path>,
    proof: Result<Proof, String>,
    cancelled: &AtomicBool,
    max_entries: usize,
) -> [Category; 6] {
    measure_with_budget(
        workspace,
        repositories,
        worktrees,
        proof,
        cancelled,
        ([0, 1, 2, 3, 5], max_entries, MAX_TIME),
    )
}

#[cfg(test)]
fn measure_with_budget(
    workspace: &Path,
    repositories: Option<&Path>,
    worktrees: Option<&Path>,
    _proof: Result<Proof, String>,
    cancelled: &AtomicBool,
    (order, max_entries, max_time): ([usize; 5], usize, Duration),
) -> [Category; 6] {
    let mut scan = Scan {
        cancelled,
        started: Instant::now(),
        entries: 0,
        max_entries,
        max_time,
        shared: HashMap::new(),
        disposable_visited: false,
        seen: HashSet::new(),
        tmp: workspace.join("tmp"),
        categories: std::array::from_fn(|_| Category::unknown()),
    };
    let data = [
        workspace.join("epics"),
        workspace.join("artifacts"),
        workspace.join("tmp"),
    ];
    let mut roots: Vec<&Path> = data.iter().map(PathBuf::as_path).collect();
    roots.extend(repositories);
    roots.extend(worktrees);
    // Reject lexical overlap before opening/enumerating any root. Pin additionally
    // refuses alias ancestors, so canonical overlap cannot hide behind a symlink.
    let unsafe_topology = roots.iter().any(|p| {
        !p.is_absolute()
            || *p == Path::new("/")
            || p.components()
                .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    }) || roots.iter().enumerate().any(|(i, a)| {
        roots
            .iter()
            .skip(i + 1)
            .any(|b| a.starts_with(b) || b.starts_with(a))
    });
    if unsafe_topology {
        for i in 0..6 {
            scan.unavailable(i);
        }
        return scan.categories;
    }
    for category in order {
        if !scan.available() {
            scan.exhausted(category);
            if category == 5 {
                scan.exhausted(4);
            }
            continue;
        }
        scan.categories[category] = Category::empty();
        if category == 5 {
            scan.categories[4] = Category::empty();
        }
        match category {
            0 | 1 => {
                if let Some(root) = if category == 0 {
                    repositories
                } else {
                    worktrees
                } {
                    scan.catalog(root, category);
                } else {
                    scan.unavailable(category);
                }
            }
            2 => scan.root(&data[0], 2),
            3 => scan.root(&data[1], 3),
            5 => scan.root(&data[2], 5),
            _ => unreachable!("native storage work order"),
        }
    }
    if !scan.disposable_visited && scan.categories[5].status != "complete" {
        // No current carve was measured: an incomplete dependency is not a zero reading.
        scan.categories[4].allocated_bytes = None;
        scan.categories[4].status = "unavailable";
    }
    // Both outputs depend on a complete tmp traversal, including carved descendants.
    if scan.categories[4].status != "complete" || scan.categories[5].status != "complete" {
        scan.reason(4, "scratch-split-incomplete");
        scan.reason(5, "scratch-split-incomplete");
    }
    scan.finish_shared();
    scan.categories
}

#[cfg(test)]
mod tests;
