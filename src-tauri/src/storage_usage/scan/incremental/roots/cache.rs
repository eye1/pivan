//! Scope-bound derived data only. Two atomic slots retain a valid previous
//! generation even if the final directory sync fails. No cached path is authority.
use super::{
    aggregate, open_at, pin, Directory, Node, PhysicalIdentity, Record, MAX_PATH, MAX_ROOTS,
    MAX_ROOT_PATH_BYTES,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::ffi::CString;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
const MAX_PAYLOAD: usize = 8 * 1024 * 1024;
const MAX_FILES: usize = 4; // two slots per scope, two warm scopes
const HEADER: usize = 48;
const MAGIC: &[u8; 8] = b"PIVST001";

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Scope {
    version: u8,
    semantics: u8,
    scratch: String,
    admission_policy: String,
    workspace: PathBuf,
    workspace_identity: PhysicalIdentity,
    repositories: Option<(PathBuf, Option<PhysicalIdentity>)>,
    worktrees: Option<(PathBuf, Option<PhysicalIdentity>)>,
}
#[derive(Serialize, Deserialize)]
struct Checkpoint {
    scope: Scope,
    #[serde(deserialize_with = "records")]
    records: BTreeMap<String, Record>,
}
fn records<'de, D: serde::Deserializer<'de>>(d: D) -> Result<BTreeMap<String, Record>, D::Error> {
    struct Roots;
    impl<'de> serde::de::Visitor<'de> for Roots {
        type Value = BTreeMap<String, Record>;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("a bounded storage-root map")
        }
        fn visit_map<A: serde::de::MapAccess<'de>>(
            self,
            mut values: A,
        ) -> Result<Self::Value, A::Error> {
            let mut out = BTreeMap::new();
            while let Some(key) = values.next_key::<String>()? {
                if out.len() >= MAX_ROOTS || key.len() > 80 || out.contains_key(&key) {
                    return Err(serde::de::Error::custom("storage root bound or duplicate"));
                }
                out.insert(key, values.next_value()?);
            }
            Ok(out)
        }
    }
    d.deserialize_map(Roots)
}
#[derive(Serialize)]
struct CheckpointRef<'a> {
    scope: &'a Scope,
    records: &'a BTreeMap<String, Record>,
}
#[cfg(not(test))]
#[derive(Default)]
pub(super) struct Faults {
    _marker: (),
}
#[cfg(test)]
#[derive(Default)]
pub(super) struct Faults {
    pub point: Option<&'static str>,
}
#[cfg(not(test))]
impl Faults {
    fn check(&self, _point: &str) -> Result<(), &'static str> {
        Ok(())
    }
}
#[cfg(test)]
impl Faults {
    fn check(&self, point: &str) -> Result<(), &'static str> {
        if self.point == Some(point) {
            Err(match point {
                "write" => "cache-write",
                "sync" => "cache-sync",
                "rename" => "cache-rename",
                "directory-sync" => "cache-directory-sync",
                _ => "cache-write",
            })
        } else {
            Ok(())
        }
    }
}
pub(super) struct Cache {
    directory: File,
    path: PathBuf,
    identity: Node,
    scope: Scope,
    base: String,
    pub state: &'static str,
    pub write_error: bool,
    pub last_error: Option<&'static str>,
    pending: bool,
    retry_at: Option<Instant>,
    failures: u8,
    pub fault: Faults,
}
fn digest(generation: u64, bytes: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(generation.to_le_bytes());
    h.update(bytes);
    h.finalize().into()
}
fn file_at(directory: &File, name: &CString, flags: i32) -> std::io::Result<File> {
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
            0o600,
        )
    };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let file = unsafe { File::from_raw_fd(fd) };
    let m = file.metadata()?;
    if !m.is_file() || m.nlink() != 1 {
        return Err(std::io::Error::other("unsafe derived cache file"));
    }
    Ok(file)
}
struct Bounded(Vec<u8>);
impl Write for Bounded {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        if self.0.len().saturating_add(b.len()) > MAX_PAYLOAD {
            return Err(std::io::Error::new(
                std::io::ErrorKind::FileTooLarge,
                "cache payload bound",
            ));
        }
        self.0.try_reserve(b.len()).map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::OutOfMemory, "cache allocation bound")
        })?;
        self.0.extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
impl Cache {
    pub(super) fn open(
        path: &Path,
        workspace: &Path,
        repos: Option<&Path>,
        trees: Option<&Path>,
    ) -> Result<Self, &'static str> {
        if path.as_os_str().len() > MAX_PATH
            || [Some(workspace), repos, trees]
                .into_iter()
                .flatten()
                .any(|p| p.as_os_str().len() > MAX_PATH || !p.is_absolute() || p == Path::new("/"))
        {
            return Err("cache-unavailable");
        }
        if [Some(workspace), repos, trees]
            .into_iter()
            .flatten()
            .any(|p| path.starts_with(p) || p.starts_with(path))
        {
            return Err("cache-scope-overlap");
        }
        // Compare physical measured-root identities with cache ancestors as well
        // as spellings. Symlinked ancestors fail pin rather than being followed.
        let identity = |p: &Path| {
            pin(p)
                .and_then(|f| Node::file(&f))
                .map(|n| (n.device, n.inode, n.birth))
                .ok()
        };
        let measured: Vec<_> = [Some(workspace), repos, trees]
            .into_iter()
            .flatten()
            .filter_map(identity)
            .collect();
        if path
            .ancestors()
            .filter(|p| *p != Path::new("/"))
            .filter_map(identity)
            .any(|id| measured.contains(&id))
        {
            return Err("cache-scope-overlap");
        }
        let parent =
            pin(path.parent().ok_or("cache-unavailable")?).map_err(|_| "cache-unavailable")?;
        let child = CString::new(path.file_name().ok_or("cache-unavailable")?.as_bytes())
            .map_err(|_| "cache-unavailable")?;
        if unsafe { libc::mkdirat(parent.as_raw_fd(), child.as_ptr(), 0o700) } != 0
            && std::io::Error::last_os_error().kind() != std::io::ErrorKind::AlreadyExists
        {
            return Err("cache-unavailable");
        }
        let directory = open_at(parent.as_raw_fd(), &child).map_err(|_| "cache-unavailable")?;
        let node = Node::file(&directory).map_err(|_| "cache-unavailable")?;
        let scope = Scope {
            version: 1,
            semantics: 1,
            scratch: "physical-v1".into(),
            admission_policy: "physical-checkout-depth-1-2/root-remainders-v1".into(),
            workspace: workspace.to_owned(),
            workspace_identity: identity(workspace).ok_or("cache-unavailable")?,
            repositories: repos.map(|p| (p.to_owned(), identity(p))),
            worktrees: trees.map(|p| (p.to_owned(), identity(p))),
        };
        let encoded = serde_json::to_vec(&scope).map_err(|_| "cache-unavailable")?;
        let base = Sha256::digest(&encoded)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        Ok(Self {
            directory,
            path: path.to_owned(),
            identity: node,
            scope,
            base,
            state: "cold",
            write_error: false,
            last_error: None,
            pending: false,
            retry_at: None,
            failures: 0,
            fault: Faults::default(),
        })
    }
    fn bound(&self) -> Result<(), &'static str> {
        if !pin(&self.path)
            .and_then(|f| Node::file(&f))
            .is_ok_and(|n| n.same_directory(self.identity))
        {
            return Err("cache-unavailable");
        }
        Ok(())
    }
    fn slot_name(&self, slot: usize) -> Result<CString, &'static str> {
        CString::new(format!("{}.{slot}.cache", self.base)).map_err(|_| "cache-unavailable")
    }
    fn read_slot(&self, slot: usize) -> Result<Option<(u64, Vec<u8>)>, &'static str> {
        let file = match file_at(&self.directory, &self.slot_name(slot)?, libc::O_RDONLY) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("cache-unavailable"),
        };
        let size = file.metadata().map_err(|_| "cache-unavailable")?.len();
        if size < HEADER as u64 || size > MAX_PAYLOAD as u64 + HEADER as u64 {
            return Err("cache-invalid");
        }
        let mut bytes = Vec::new();
        file.take(MAX_PAYLOAD as u64 + HEADER as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "cache-unavailable")?;
        if bytes.len() != size as usize || &bytes[..8] != MAGIC {
            return Err("cache-invalid");
        }
        let generation = u64::from_le_bytes(bytes[8..16].try_into().map_err(|_| "cache-invalid")?);
        if digest(generation, &bytes[HEADER..]) != bytes[16..HEADER] {
            return Err("cache-invalid");
        }
        Ok(Some((generation, bytes.split_off(HEADER))))
    }
    fn decode(&self, bytes: &[u8]) -> Result<BTreeMap<String, Record>, &'static str> {
        let checkpoint: Checkpoint = serde_json::from_slice(bytes).map_err(|_| "cache-invalid")?;
        if checkpoint.scope != self.scope || checkpoint.records.len() > MAX_ROOTS {
            return Err("cache-incompatible");
        }
        let mut path_bytes = 0usize;
        for (key, r) in &checkpoint.records {
            path_bytes = path_bytes.saturating_add(r.desc.path.capacity());
            if path_bytes > MAX_ROOT_PATH_BYTES {
                return Err("cache-invalid");
            }
            let scope_root = match r.desc.category {
                0 => self.scope.repositories.as_ref().map(|(p, _)| p.clone()),
                1 => self.scope.worktrees.as_ref().map(|(p, _)| p.clone()),
                2 => Some(self.scope.workspace.join("epics")),
                3 => Some(self.scope.workspace.join("artifacts")),
                5 => Some(self.scope.workspace.join("tmp")),
                _ => None,
            };
            let contained = scope_root.is_some_and(|root| {
                r.desc
                    .path
                    .strip_prefix(root)
                    .is_ok_and(|p| p.components().all(|c| matches!(c, Component::Normal(_))))
            });
            let policy_valid = match &r.policy.life {
                super::policy::Life::Closed(episode) => episode.len() <= 128,
                _ => true,
            } && r
                .policy
                .final_episode
                .as_ref()
                .is_none_or(|s| s.len() <= 128);
            if !contained
                || !policy_valid
                || r.policy.selected > super::MAX_BYTES
                || [r.last_attempt, r.retry_at, r.policy.final_until]
                    .into_iter()
                    .flatten()
                    .any(|at| !(0..=8_640_000_000_000_000).contains(&at))
                || *key != r.desc.key()
                || r.desc.path.as_os_str().len() > MAX_PATH
                || !r.desc.path.is_absolute()
                || r.desc.path.as_os_str().as_bytes().contains(&0)
                || !r.desc.identity.directory
                || r.desc.identity.regular
                || r.desc
                    .identity
                    .birth
                    .is_some_and(|[_, ns]| !(0..1_000_000_000).contains(&ns))
                || r.sample
                    .as_ref()
                    .is_some_and(|s| !s.valid() || !s.identity.same_directory(r.desc.identity))
            {
                return Err("cache-invalid");
            }
        }
        aggregate(
            checkpoint
                .records
                .iter()
                .filter_map(|(k, r)| r.sample.as_ref().map(|s| (k.as_str(), s))),
        )?;
        Ok(checkpoint.records)
    }
    pub(super) fn load(&mut self) -> Result<BTreeMap<String, Record>, &'static str> {
        self.bound()?;
        let mut candidates = Vec::new();
        let mut rejected = false;
        for slot in 0..2 {
            match self.read_slot(slot) {
                Ok(Some((generation, bytes))) => candidates.push((generation, bytes)),
                Ok(None) => (),
                Err(_) => rejected = true,
            }
        }
        candidates.sort_by_key(|(generation, _)| std::cmp::Reverse(*generation));
        for (_, bytes) in candidates {
            match self.decode(&bytes) {
                Ok(records) => {
                    if rejected {
                        eprintln!("Storage derived cache {}: rejected invalid data; using compatible checkpoint",&self.base[..12]);
                    }
                    self.state = "loaded";
                    return Ok(records);
                }
                Err(_) => rejected = true,
            }
        }
        self.state = if rejected { "rejected" } else { "cold" };
        if rejected {
            eprintln!(
                "Storage derived cache {}: no compatible checkpoint; cold inventory",
                &self.base[..12]
            );
            Err("cache-invalid")
        } else {
            Ok(BTreeMap::new())
        }
    }
    pub(super) fn changed(&mut self) {
        self.pending = true;
    }
    pub(super) fn checkpoint(
        &mut self,
        records: &BTreeMap<String, Record>,
        cancelled: &AtomicBool,
        now: Instant,
    ) -> Result<(), &'static str> {
        if !self.pending || self.retry_at.is_some_and(|at| now < at) {
            return Ok(());
        }
        let result = self.write(records, cancelled);
        self.write_error = result.is_err();
        self.last_error = result.as_ref().err().copied();
        if result.is_ok() {
            self.pending = false;
            self.state = "persisted";
            self.failures = 0;
            self.retry_at = None;
        } else {
            self.state = "memory-only";
            self.failures = self.failures.saturating_add(1).min(5);
            self.retry_at =
                Some(now + Duration::from_secs((300u64 << (self.failures - 1)).min(3600)));
            eprintln!("Storage derived-cache checkpoint unavailable ({}, {}); measurements retained in memory",&self.base[..12],result.as_ref().err().copied().unwrap_or("unknown"));
        }
        result
    }
    fn fault(&self, point: &str) -> Result<(), &'static str> {
        self.fault.check(point)
    }
    fn write(
        &self,
        records: &BTreeMap<String, Record>,
        cancelled: &AtomicBool,
    ) -> Result<(), &'static str> {
        if cancelled.load(Ordering::Acquire) {
            return Err("cancelled");
        }
        self.bound().map_err(|_| "cache-binding")?;
        let lease = file_at(
            &self.directory,
            &c"writer.lock".to_owned(),
            libc::O_CREAT | libc::O_RDWR,
        )
        .map_err(|_| "cache-lease-open")?;
        if unsafe { libc::flock(lease.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("cache-writer-busy");
        }
        let mut latest = None;
        for slot in 0..2 {
            if let Ok(Some((generation, bytes))) = self.read_slot(slot) {
                if self.decode(&bytes).is_ok() && latest.is_none_or(|(old, _)| generation > old) {
                    latest = Some((generation, slot));
                }
            }
        }
        let generation = latest
            .map_or(Some(1), |(old, _)| old.checked_add(1))
            .ok_or("cache-generation-bound")?;
        let slot = latest.map_or(0, |(_, slot)| 1 - slot);
        let mut bytes = Bounded(Vec::new());
        serde_json::to_writer(
            &mut bytes,
            &CheckpointRef {
                scope: &self.scope,
                records,
            },
        )
        .map_err(|error| match error.io_error_kind() {
            Some(std::io::ErrorKind::FileTooLarge) => "cache-payload-bound",
            Some(std::io::ErrorKind::OutOfMemory) => "cache-allocation-bound",
            _ => "cache-serialization",
        })?;
        // The global nonblocking lease excludes every other conforming writer.
        // Strongly named regular orphan temps can therefore be evicted safely.
        self.evict().map_err(|error| {
            if error == "cache-directory-bound" {
                error
            } else {
                "cache-eviction"
            }
        })?;
        let temp = CString::new(format!("{}.cache.{}.tmp", self.base, std::process::id()))
            .map_err(|_| "cache-temp-open")?;
        let mut file = file_at(
            &self.directory,
            &temp,
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
        )
        .map_err(|_| "cache-temp-open")?;
        let result = (|| {
            self.fault("write")?;
            file.write_all(MAGIC)
                .and_then(|_| file.write_all(&generation.to_le_bytes()))
                .and_then(|_| file.write_all(&digest(generation, &bytes.0)))
                .and_then(|_| file.write_all(&bytes.0))
                .map_err(|_| "cache-write")?;
            self.fault("sync")?;
            file.sync_all().map_err(|_| "cache-sync")?;
            if cancelled.load(Ordering::Acquire) {
                return Err("cancelled");
            }
            self.bound().map_err(|_| "cache-binding")?;
            self.fault("rename")?;
            if cancelled.load(Ordering::Acquire) {
                return Err("cancelled");
            }
            if unsafe {
                libc::renameat(
                    self.directory.as_raw_fd(),
                    temp.as_ptr(),
                    self.directory.as_raw_fd(),
                    self.slot_name(slot)?.as_ptr(),
                )
            } != 0
            {
                return Err("cache-rename");
            }
            self.fault("directory-sync")?;
            self.directory
                .sync_all()
                .map_err(|_| "cache-directory-sync")?;
            Ok(())
        })();
        if result.is_err() && self.bound().is_ok() {
            unsafe { libc::unlinkat(self.directory.as_raw_fd(), temp.as_ptr(), 0) };
        }
        result
    }
    fn evict(&self) -> Result<(), &'static str> {
        // dup shares a directory offset: obtain a fresh description before every
        // census so later writes cannot accidentally inspect an exhausted DIR.
        let fresh = open_at(self.directory.as_raw_fd(), &c".".to_owned())
            .map_err(|_| "cache-write-error")?;
        let stream = Directory::new(&fresh).map_err(|_| "cache-write-error")?;
        let mut groups: BTreeMap<String, (i64, Vec<CString>)> = BTreeMap::new();
        let mut entries = 0;
        while let Some(name) = stream.next().map_err(|_| "cache-write-error")? {
            entries += 1;
            if entries > 32 {
                return Err("cache-directory-bound");
            }
            let raw = name.as_bytes();
            let Some(text) = name.to_str() else {
                continue;
            };
            let prefix = raw.len() > 64 && raw[..64].iter().all(u8::is_ascii_hexdigit);
            if !prefix {
                continue;
            }
            let slot = raw.len() == 72
                && matches!(raw[65], b'0' | b'1')
                && &raw[64..65] == b"."
                && &raw[66..] == b".cache";
            let temp = text
                .get(64..)
                .and_then(|s| s.strip_prefix(".cache."))
                .and_then(|s| s.strip_suffix(".tmp"))
                .is_some_and(|s| {
                    !s.is_empty() && s.len() <= 10 && s.bytes().all(|b| b.is_ascii_digit())
                });
            if !slot && !temp {
                continue;
            }
            let c = CString::new(raw).map_err(|_| "cache-write-error")?;
            let file =
                file_at(&self.directory, &c, libc::O_RDONLY).map_err(|_| "cache-write-error")?;
            let m = file.metadata().map_err(|_| "cache-write-error")?;
            if m.len() > MAX_PAYLOAD as u64 + HEADER as u64 {
                // This regular, single-link file has a reserved derived-cache
                // name. Under the writer lease it is safe to discard corruption
                // without reading it or making observation permanently memory-only.
                if unsafe { libc::unlinkat(self.directory.as_raw_fd(), c.as_ptr(), 0) } != 0 {
                    return Err("cache-write-error");
                }
                continue;
            }
            if temp {
                if unsafe { libc::unlinkat(self.directory.as_raw_fd(), c.as_ptr(), 0) } != 0 {
                    return Err("cache-write-error");
                }
                continue;
            }
            if text[..64] == self.base {
                continue;
            }
            let entry = groups.entry(text[..64].to_owned()).or_insert((0, vec![]));
            entry.0 = entry.0.max(m.atime().max(m.mtime()));
            entry.1.push(c);
        }
        let mut groups: Vec<_> = groups.into_values().collect();
        groups.sort_by_key(|(at, _)| *at);
        let mut slots = groups.iter().map(|(_, names)| names.len()).sum::<usize>() + 2;
        for (_, names) in groups {
            if slots <= MAX_FILES {
                break;
            }
            for name in names {
                if unsafe { libc::unlinkat(self.directory.as_raw_fd(), name.as_ptr(), 0) } != 0 {
                    return Err("cache-write-error");
                }
                slots -= 1;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payload_bound_is_distinct_from_serialization_and_stops_before_disk_writes() {
        let mut payload = Bounded(Vec::new());
        let value = "x".repeat(MAX_PAYLOAD);
        let error = serde_json::to_writer(&mut payload, &value).unwrap_err();
        assert_eq!(
            error.io_error_kind(),
            Some(std::io::ErrorKind::FileTooLarge)
        );
        assert!(payload.0.len() <= MAX_PAYLOAD);
    }
}
