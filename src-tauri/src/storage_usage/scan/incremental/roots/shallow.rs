//! Fixed-state, resumable immediate-entry observations. Never recurse or retain
//! per-file membership; equality is only against the committed sample interval.
use super::{io_reason, pin, Directory, Node, Record};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::ffi::CString;
use std::os::unix::ffi::OsStrExt;
use std::path::PathBuf;

pub(in super::super) fn add(digest: &mut [u8; 32], name: &[u8], node: Node) {
    let mut hash = Sha256::new();
    hash.update((name.len() as u64).to_le_bytes());
    hash.update(name);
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
    hash.update([u8::from(node.birth.is_some())]);
    for n in node.birth.unwrap_or_default() {
        hash.update(n.to_le_bytes());
    }
    // Each raw directory name occurs once. XOR makes enumeration order irrelevant;
    // SHA-256 collision resistance is a best-effort change hint, not containment.
    for (out, byte) in digest.iter_mut().zip(hash.finalize()) {
        *out ^= byte;
    }
}
struct Pass {
    key: String,
    path: PathBuf,
    stream: Directory,
    identity: Node,
    sequence: u64,
    digest: [u8; 32],
}
#[derive(Default)]
pub(super) struct Observer {
    pass: Option<Pass>,
    after: Option<String>,
    pub(super) changed: bool,
}
impl Observer {
    /// One charged start/entry/EOF. At most one additional DIR, fixed digest, and
    /// bounded root key/path are retained. Incomplete passes never prove stability.
    pub(super) fn step(
        &mut self,
        records: &mut BTreeMap<String, Record>,
    ) -> Result<bool, &'static str> {
        self.changed = false;
        let result = self.advance(records);
        if result.is_err() {
            self.changed = true;
            self.pass = None;
            if let Some(record) = self.after.as_ref().and_then(|key| records.get_mut(key)) {
                record.policy.dirty = true;
                record.content_revision = record.content_revision.saturating_add(1);
            }
        }
        result
    }
    fn advance(&mut self, records: &mut BTreeMap<String, Record>) -> Result<bool, &'static str> {
        if self.pass.is_none() {
            let next = records.iter().find(|(key, r)| {
                self.after.as_ref().is_none_or(|after| *key > after)
                    && r.admitted
                    && !r.desc.container
                    && r.desc.category < 4
                    && r.sample.is_some()
            });
            let Some((key, record)) = next else {
                self.after = None;
                return Ok(false);
            };
            self.after = Some(key.clone());
            let file = pin(&record.desc.path).map_err(io_reason)?;
            let identity = Node::file(&file).map_err(io_reason)?;
            if !identity.same_directory(record.desc.identity) {
                return Err("filesystem-changed");
            }
            self.pass = Some(Pass {
                key: key.clone(),
                path: record.desc.path.clone(),
                stream: Directory::new(&file).map_err(io_reason)?,
                identity,
                sequence: record.sample.as_ref().ok_or("catalog-error")?.sequence,
                digest: [0; 32],
            });
            return Ok(true);
        }
        let pass = self.pass.take().ok_or("catalog-error")?;
        let Some(record) = records.get_mut(&pass.key) else {
            return Ok(true);
        };
        if !record.admitted || !record.desc.identity.same_directory(pass.identity) {
            return Ok(true);
        }
        let fd = unsafe { libc::dirfd(pass.stream.0) };
        match pass.stream.next().map_err(io_reason)? {
            Some(name) => {
                let name_c = CString::new(name.as_bytes()).map_err(|_| "unsafe-or-unreadable")?;
                let mut pass = pass;
                match Node::at(fd, &name_c) {
                    Ok(node) if node.device == pass.identity.device => {
                        add(&mut pass.digest, name.as_bytes(), node)
                    }
                    _ => {
                        self.changed = true;
                        record.policy.dirty = true;
                        record.content_revision = record.content_revision.saturating_add(1);
                        return Ok(true);
                    }
                }
                self.pass = Some(pass);
            }
            None => {
                let current = pin(&pass.path)
                    .and_then(|f| Node::file(&f))
                    .map_err(io_reason)?;
                let sample = record.sample.as_ref().ok_or("catalog-error")?;
                if !current.same_directory(pass.identity)
                    || current.stamp != pass.identity.stamp
                    || sample.sequence != pass.sequence
                    || sample.identity.stamp != current.stamp
                    || sample.shallow != Some(pass.digest)
                {
                    self.changed = true;
                    record.policy.dirty = true;
                    record.content_revision = record.content_revision.saturating_add(1);
                }
            }
        }
        Ok(true)
    }
}
