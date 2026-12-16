use super::{io_reason, open_at, Category, Directory, Node, MAX_BYTES, MAX_DEPTH};
use std::collections::HashSet;
use std::ffi::{CString, OsStr};
use std::fs::{File, Metadata};
use std::io;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const PREFIXES: [&str; 2] = ["pivan-", "pi-claude-code-"];
const EXCLUDED: &str = "pivan-pi-rpc-image-attachments";
const COMPILE_CACHE: &str = "node-compile-cache";
const MAX_ENTRIES: usize = 500_000;
const MAX_TIME: Duration = Duration::from_secs(2);

pub(in crate::storage_usage) fn measure_app_temp(cancelled: &AtomicBool) -> Category {
    if std::env::var_os("TMPDIR").is_none_or(|value| value.is_empty()) {
        return unavailable("unsafe-or-unreadable");
    }
    measure(&std::env::temp_dir(), cancelled, MAX_ENTRIES, MAX_TIME)
}

fn measure(path: &Path, cancelled: &AtomicBool, entries: usize, time: Duration) -> Category {
    let mut walk = Walk {
        cancelled,
        deadline: Instant::now() + time,
        entries,
        uid: unsafe { libc::getuid() },
        device: 0,
        shared: HashSet::new(),
        row: Category::empty(),
    };
    if let Err(reason) = walk.check_time() {
        walk.issue(reason);
        return walk.row;
    }
    let Some(path) = root_path(path) else {
        return unavailable("unsafe-or-unreadable");
    };
    let (root, info, stream) = match open_root(path, walk.uid) {
        Ok(root) => root,
        Err(error) => return unavailable(root_reason(error)),
    };
    walk.device = info.dev();
    if let Err(reason) = walk.directory(&root, &stream, 0) {
        walk.issue(reason);
    }
    match private_metadata(path, walk.uid) {
        Ok(current) if same_inode(&current, &info) => walk.row,
        Ok(_) => unavailable("filesystem-changed"),
        Err(error) => unavailable(root_reason(error)),
    }
}

fn root_path(path: &Path) -> Option<&Path> {
    let raw = path.as_os_str().as_bytes();
    if !path.is_absolute()
        || raw
            .split(|&byte| byte == b'/')
            .any(|p| p == b"." || p == b"..")
    {
        return None;
    }
    let end = raw.iter().rposition(|&byte| byte != b'/')? + 1;
    Some(Path::new(OsStr::from_bytes(raw.get(..end)?)))
}

fn private_info(info: &Metadata, uid: libc::uid_t) -> bool {
    info.is_dir() && info.uid() == uid && info.mode() & 0o077 == 0
}

fn private_metadata(path: &Path, uid: libc::uid_t) -> io::Result<Metadata> {
    let info = path.symlink_metadata()?;
    if private_info(&info, uid) {
        Ok(info)
    } else {
        Err(io::Error::other("not a private temp directory"))
    }
}

fn same_inode(a: &Metadata, b: &Metadata) -> bool {
    a.dev() == b.dev() && a.ino() == b.ino()
}

fn open_root(path: &Path, uid: libc::uid_t) -> io::Result<(File, Metadata, Directory)> {
    let before = private_metadata(path, uid)?;
    let name = CString::new(path.as_os_str().as_bytes())?;
    let root = open_at(libc::AT_FDCWD, &name)?;
    let opened = root.metadata()?;
    if !private_info(&opened, uid) || !same_inode(&before, &opened) {
        return Err(io::Error::other("temp directory replaced"));
    }
    let stream = Directory::new(&root)?;
    Ok((root, opened, stream))
}

fn root_reason(error: io::Error) -> &'static str {
    if error.kind() == io::ErrorKind::NotFound {
        "root-missing"
    } else {
        "unsafe-or-unreadable"
    }
}

fn unavailable(reason: &'static str) -> Category {
    Category {
        allocated_bytes: None,
        status: "unavailable",
        issues: 1,
        reasons: vec![reason],
        ..Category::empty()
    }
}

fn included(name: &OsStr) -> bool {
    let bytes = name.as_bytes();
    bytes == COMPILE_CACHE.as_bytes()
        || (bytes != EXCLUDED.as_bytes()
            && PREFIXES.iter().any(|p| bytes.starts_with(p.as_bytes())))
}

struct Walk<'a> {
    cancelled: &'a AtomicBool,
    deadline: Instant,
    entries: usize,
    uid: libc::uid_t,
    device: u64,
    shared: HashSet<(u64, u64)>,
    row: Category,
}

impl Walk<'_> {
    fn check_time(&self) -> Result<(), &'static str> {
        if self.cancelled.load(Ordering::Acquire) {
            Err("cancelled")
        } else if Instant::now() >= self.deadline {
            Err("time-budget")
        } else {
            Ok(())
        }
    }

    fn issue(&mut self, reason: &'static str) {
        self.row.status = "partial";
        self.row.issues = self.row.issues.saturating_add(1);
        if !self.row.reasons.contains(&reason) {
            self.row.reasons.push(reason);
        }
    }

    fn entry_error(&mut self, error: io::Error) {
        if error.kind() != io::ErrorKind::NotFound {
            self.issue(io_reason(error));
        }
    }

    fn directory(
        &mut self,
        file: &File,
        stream: &Directory,
        depth: usize,
    ) -> Result<(), &'static str> {
        loop {
            self.check_time()?;
            let name = match stream.next() {
                Ok(Some(name)) => name,
                Ok(None) => return self.check_time(),
                Err(error) => {
                    self.issue(io_reason(error));
                    return Ok(());
                }
            };
            self.entries = self.entries.checked_sub(1).ok_or("entry-budget")?;
            if depth != 0 || included(&name) {
                let name = CString::new(name.as_bytes()).map_err(|_e| "unsafe-or-unreadable")?;
                self.entry(file, &name, depth)?;
            }
        }
    }

    fn entry(&mut self, parent: &File, name: &CString, depth: usize) -> Result<(), &'static str> {
        let fd = parent.as_raw_fd();
        let (node, uid) = match Node::at_with_uid(fd, name) {
            Ok(reading) => reading,
            Err(error) => {
                self.entry_error(error);
                return Ok(());
            }
        };
        if uid != self.uid {
            self.issue("unsafe-or-unreadable");
            return Ok(());
        }
        if node.device != self.device {
            self.issue("device-changed");
            return Ok(());
        }
        if !node.directory {
            self.add(node);
            return Ok(());
        }
        if depth >= MAX_DEPTH {
            self.issue("depth-bound");
            return Ok(());
        }
        let opened = open_at(fd, name).and_then(|child| Ok((child.metadata()?, child)));
        match opened {
            Ok((info, child))
                if (info.dev(), info.ino(), info.uid()) == (node.device, node.inode, uid) =>
            {
                self.add(node);
                match Directory::new(&child) {
                    Ok(stream) => self.directory(&child, &stream, depth + 1)?,
                    Err(error) => self.entry_error(error),
                }
            }
            Ok(_) => self.issue("filesystem-changed"),
            Err(error) => self.entry_error(error),
        }
        Ok(())
    }

    fn add(&mut self, node: Node) {
        if !node.directory && node.links > 1 && !self.shared.insert(node.identity()) {
            return;
        }
        let bytes = self
            .row
            .allocated_bytes
            .zip(node.blocks)
            .and_then(|(total, bytes)| total.checked_add(bytes))
            .filter(|&total| total <= MAX_BYTES);
        if bytes.is_none() && self.row.allocated_bytes.is_some() {
            self.issue("numeric-overflow");
        }
        self.row.allocated_bytes = bytes;
    }
}

#[cfg(test)]
mod tests;
