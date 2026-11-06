//! Version-2 disk boundary. No compression, interning or loss of per-observation facts.
//! Counts are cumulative across records and checked before allocation or iteration.
use super::super::{
    accounting::{Membership, Sample, MAX_DIRECTORY_IDS, MAX_IDENTITIES, MAX_MEMBERSHIPS},
    catalog::Descriptor,
    policy::{Life, Policy},
    RootFailure,
};
use super::{Node, Record, Scope, MAX_PATH, MAX_ROOTS, MAX_ROOT_PATH_BYTES};
use std::collections::BTreeMap;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(test)]
mod tests;

const SCOPE_BYTES: usize = 96 * 1024;
// Maximum wire costs, including all option values and two 128-byte episodes.
// Path bytes have their own admitted global pool. Keys are derived, not stored.
pub(super) const MAX_PAYLOAD: usize = SCOPE_BYTES
    + MAX_ROOT_PATH_BYTES
    + MAX_ROOTS * 768
    + MAX_MEMBERSHIPS * 94
    + MAX_DIRECTORY_IDS * 16;

type Result<T> = std::result::Result<T, &'static str>;

struct Encoder<'a> {
    bytes: Vec<u8>,
    cancelled: &'a AtomicBool,
}
impl Encoder<'_> {
    fn put(&mut self, bytes: &[u8]) -> Result<()> {
        if self.cancelled.load(Ordering::Acquire) {
            return Err("cancelled");
        }
        let end = self
            .bytes
            .len()
            .checked_add(bytes.len())
            .ok_or("cache-payload-bound")?;
        if end > MAX_PAYLOAD {
            return Err("cache-payload-bound");
        }
        if end > self.bytes.capacity() {
            let capacity = end.saturating_add(64 * 1024).min(MAX_PAYLOAD);
            self.bytes
                .try_reserve_exact(capacity - self.bytes.len())
                .map_err(|_| "cache-allocation-bound")?;
        }
        self.bytes.extend_from_slice(bytes);
        Ok(())
    }
    fn byte(&mut self, v: u8) -> Result<()> {
        self.put(&[v])
    }
    fn boolean(&mut self, v: bool) -> Result<()> {
        self.byte(u8::from(v))
    }
    fn number(&mut self, v: u64) -> Result<()> {
        self.put(&v.to_le_bytes())
    }
    fn signed(&mut self, v: i64) -> Result<()> {
        self.put(&v.to_le_bytes())
    }
    fn count(&mut self, n: usize) -> Result<()> {
        self.put(
            &u32::try_from(n)
                .map_err(|_| "cache-payload-bound")?
                .to_le_bytes(),
        )
    }
    fn blob(&mut self, b: &[u8]) -> Result<()> {
        self.count(b.len())?;
        self.put(b)
    }
    fn episode(&mut self, s: &str) -> Result<()> {
        if s.len() > 128 {
            return Err("cache-payload-bound");
        }
        self.blob(s.as_bytes())
    }
    fn optional_time(&mut self, v: Option<i64>) -> Result<()> {
        self.boolean(v.is_some())?;
        if let Some(v) = v {
            self.signed(v)?;
        }
        Ok(())
    }
    fn node(&mut self, n: Node) -> Result<()> {
        self.number(n.device)?;
        self.number(n.inode)?;
        self.boolean(n.blocks.is_some())?;
        if let Some(b) = n.blocks {
            self.number(b)?;
        }
        self.boolean(n.directory)?;
        self.boolean(n.regular)?;
        self.number(n.links)?;
        for n in n.stamp {
            self.signed(n)?;
        }
        self.boolean(n.birth.is_some())?;
        if let Some(b) = n.birth {
            for n in b {
                self.signed(n)?;
            }
        }
        Ok(())
    }
}

#[derive(Default)]
struct Budget {
    paths: usize,
    memberships: usize,
    directories: usize,
}
fn charge(total: &mut usize, n: usize, max: usize) -> Result<()> {
    *total = total
        .checked_add(n)
        .filter(|n| *n <= max)
        .ok_or("cache-payload-bound")?;
    Ok(())
}

pub(super) fn encode(
    scope: &Scope,
    records: &BTreeMap<String, Record>,
    cancelled: &AtomicBool,
) -> Result<Vec<u8>> {
    if records.len() > MAX_ROOTS {
        return Err("cache-payload-bound");
    }
    let scope = serde_json::to_vec(scope).map_err(|_| "cache-serialization")?;
    if scope.len() > SCOPE_BYTES - 8 {
        return Err("cache-payload-bound");
    }
    let mut e = Encoder {
        bytes: Vec::new(),
        cancelled,
    };
    e.blob(&scope)?;
    e.count(records.len())?;
    let mut budget = Budget::default();
    for (key, r) in records {
        let path = r.desc.path.as_os_str().as_bytes();
        if path.len() > MAX_PATH || *key != r.desc.key() {
            return Err("cache-serialization");
        }
        charge(&mut budget.paths, path.len(), MAX_ROOT_PATH_BYTES)?;
        // Keep the existing explicit refusal for non-UTF8 records; never lossy paths.
        if r.desc.path.to_str().is_none() {
            return Err("cache-serialization");
        }
        e.blob(path)?;
        e.byte(u8::try_from(r.desc.category).map_err(|_| "cache-serialization")?)?;
        e.boolean(r.desc.container)?;
        e.node(r.desc.identity)?;
        e.boolean(r.sample.is_some())?;
        if let Some(s) = &r.sample {
            if s.shared.len() > MAX_IDENTITIES {
                return Err("cache-payload-bound");
            }
            charge(&mut budget.memberships, s.shared.len(), MAX_MEMBERSHIPS)?;
            charge(
                &mut budget.directories,
                s.directories.len(),
                MAX_DIRECTORY_IDS,
            )?;
            e.node(s.identity)?;
            e.boolean(s.shallow.is_some())?;
            if let Some(digest) = s.shallow {
                for byte in digest {
                    e.byte(byte)?;
                }
            }
            e.signed(s.start)?;
            e.signed(s.end)?;
            e.number(s.sequence)?;
            e.boolean(s.clock_changed)?;
            for n in s.non_shared_sample_bytes {
                e.number(n)?;
            }
            e.boolean(s.churn)?;
            e.count(s.shared.len())?;
            for m in &s.shared {
                e.node(m.node)?;
                e.byte(u8::try_from(m.category).map_err(|_| "cache-serialization")?)?;
                e.boolean(m.uncertain)?;
            }
            e.count(s.directories.len())?;
            for (device, inode) in &s.directories {
                e.number(*device)?;
                e.number(*inode)?;
            }
        }
        match &r.policy.life {
            Life::Unknown => e.byte(0)?,
            Life::Active => e.byte(1)?,
            Life::Closed(s) => {
                e.byte(2)?;
                e.episode(s)?;
            }
        }
        e.boolean(r.policy.final_episode.is_some())?;
        if let Some(s) = &r.policy.final_episode {
            e.episode(s)?;
        }
        e.optional_time(r.policy.final_until)?;
        e.number(r.policy.selected)?;
        e.boolean(r.policy.dirty)?;
        e.byte(match r.error {
            None => 0,
            Some(RootFailure::UnsafeOrUnreadable) => 1,
            Some(RootFailure::IoError) => 2,
            Some(RootFailure::FilesystemChanged) => 3,
            Some(RootFailure::UnsafeDescendant) => 4,
            Some(RootFailure::OverlappingRoot) => 5,
            Some(RootFailure::DeviceChanged) => 6,
            Some(RootFailure::ResourceBound) => 7,
            Some(RootFailure::DepthBound) => 8,
            Some(RootFailure::NumericOverflow) => 9,
            Some(RootFailure::CatalogError) => 10,
            Some(RootFailure::CacheInvalid) => 11,
        })?;
        e.optional_time(r.last_attempt)?;
        e.optional_time(r.retry_at)?;
    }
    Ok(e.bytes)
}

struct Decoder<'a> {
    bytes: &'a [u8],
    cancelled: &'a AtomicBool,
}
impl<'a> Decoder<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        if self.cancelled.load(Ordering::Acquire) {
            return Err("cancelled");
        }
        if n > self.bytes.len() {
            return Err("cache-invalid");
        }
        let (value, rest) = self.bytes.split_at(n);
        self.bytes = rest;
        Ok(value)
    }
    fn byte(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    fn boolean(&mut self) -> Result<bool> {
        match self.byte()? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err("cache-invalid"),
        }
    }
    fn number(&mut self) -> Result<u64> {
        Ok(u64::from_le_bytes(
            self.take(8)?.try_into().map_err(|_| "cache-invalid")?,
        ))
    }
    fn signed(&mut self) -> Result<i64> {
        Ok(i64::from_le_bytes(
            self.take(8)?.try_into().map_err(|_| "cache-invalid")?,
        ))
    }
    fn count(&mut self, max: usize) -> Result<usize> {
        let n = u32::from_le_bytes(self.take(4)?.try_into().map_err(|_| "cache-invalid")?) as usize;
        if n > max {
            return Err("cache-invalid");
        }
        Ok(n)
    }
    fn blob(&mut self, max: usize) -> Result<&'a [u8]> {
        let n = self.count(max)?;
        self.take(n)
    }
    fn episode(&mut self) -> Result<String> {
        String::from_utf8(self.blob(128)?.to_vec()).map_err(|_| "cache-invalid")
    }
    fn optional_time(&mut self) -> Result<Option<i64>> {
        if self.boolean()? {
            Ok(Some(self.signed()?))
        } else {
            Ok(None)
        }
    }
    fn node(&mut self) -> Result<Node> {
        let device = self.number()?;
        let inode = self.number()?;
        let blocks = if self.boolean()? {
            Some(self.number()?)
        } else {
            None
        };
        let directory = self.boolean()?;
        let regular = self.boolean()?;
        let links = self.number()?;
        let mut stamp = [0; 5];
        for n in &mut stamp {
            *n = self.signed()?;
        }
        let birth = if self.boolean()? {
            Some([self.signed()?, self.signed()?])
        } else {
            None
        };
        Ok(Node {
            device,
            inode,
            blocks,
            directory,
            regular,
            links,
            stamp,
            birth,
        })
    }
    fn vector<T>(
        &mut self,
        count: usize,
        minimum_bytes: usize,
        mut read: impl FnMut(&mut Self) -> Result<T>,
    ) -> Result<Vec<T>> {
        // Refuse truncated/adversarial lengths before reserving even bounded objects.
        if count > self.bytes.len() / minimum_bytes {
            return Err("cache-invalid");
        }
        let mut values = Vec::new();
        values
            .try_reserve_exact(count)
            .map_err(|_| "cache-allocation-bound")?;
        for _ in 0..count {
            values.push(read(self)?);
        }
        Ok(values)
    }
}

pub(super) fn decode(
    scope: &Scope,
    bytes: &[u8],
    cancelled: &AtomicBool,
) -> Result<BTreeMap<String, Record>> {
    if bytes.len() > MAX_PAYLOAD {
        return Err("cache-invalid");
    }
    let mut d = Decoder { bytes, cancelled };
    let saved: Scope =
        serde_json::from_slice(d.blob(SCOPE_BYTES - 8)?).map_err(|_| "cache-invalid")?;
    if saved != *scope {
        return Err("cache-incompatible");
    }
    let count = d.count(MAX_ROOTS)?;
    let mut records = BTreeMap::new();
    let mut budget = Budget::default();
    for _ in 0..count {
        let path = d.blob(MAX_PATH)?;
        charge(&mut budget.paths, path.len(), MAX_ROOT_PATH_BYTES).map_err(|_| "cache-invalid")?;
        if std::str::from_utf8(path).is_err() {
            return Err("cache-invalid");
        }
        let path = PathBuf::from(std::ffi::OsString::from_vec(path.to_vec()));
        let desc = Descriptor {
            path,
            category: d.byte()? as usize,
            container: d.boolean()?,
            identity: d.node()?,
        };
        let sample = if d.boolean()? {
            let identity = d.node()?;
            let shallow = if d.boolean()? {
                let mut digest = [0; 32];
                for byte in &mut digest {
                    *byte = d.byte()?;
                }
                Some(digest)
            } else {
                None
            };
            let start = d.signed()?;
            let end = d.signed()?;
            let sequence = d.number()?;
            let clock_changed = d.boolean()?;
            let mut non_shared_sample_bytes = [0; 6];
            for n in &mut non_shared_sample_bytes {
                *n = d.number()?;
            }
            let churn = d.boolean()?;
            let n = d.count(MAX_IDENTITIES)?;
            charge(&mut budget.memberships, n, MAX_MEMBERSHIPS).map_err(|_| "cache-invalid")?;
            // A Node without optional blocks/birth costs 68 bytes, plus membership tags.
            let shared = d.vector(n, 70, |d| {
                Ok(Membership {
                    node: d.node()?,
                    category: d.byte()? as usize,
                    uncertain: d.boolean()?,
                })
            })?;
            let mut seen = std::collections::HashSet::new();
            seen.try_reserve(shared.len())
                .map_err(|_| "cache-allocation-bound")?;
            if shared.iter().any(|m| !seen.insert(m.node.identity())) {
                return Err("cache-invalid");
            }
            let n = d.count(MAX_DIRECTORY_IDS)?;
            charge(&mut budget.directories, n, MAX_DIRECTORY_IDS).map_err(|_| "cache-invalid")?;
            let directories = d.vector(n, 16, |d| Ok((d.number()?, d.number()?)))?;
            Some(Sample {
                shallow,
                identity,
                start,
                end,
                sequence,
                clock_changed,
                non_shared_sample_bytes,
                churn,
                shared,
                directories,
            })
        } else {
            None
        };
        let life = match d.byte()? {
            0 => Life::Unknown,
            1 => Life::Active,
            2 => Life::Closed(d.episode()?),
            _ => return Err("cache-invalid"),
        };
        let final_episode = if d.boolean()? {
            Some(d.episode()?)
        } else {
            None
        };
        let policy = Policy {
            life,
            final_episode,
            final_until: d.optional_time()?,
            selected: d.number()?,
            dirty: d.boolean()?,
        };
        let error = match d.byte()? {
            0 => None,
            1 => Some(RootFailure::UnsafeOrUnreadable),
            2 => Some(RootFailure::IoError),
            3 => Some(RootFailure::FilesystemChanged),
            4 => Some(RootFailure::UnsafeDescendant),
            5 => Some(RootFailure::OverlappingRoot),
            6 => Some(RootFailure::DeviceChanged),
            7 => Some(RootFailure::ResourceBound),
            8 => Some(RootFailure::DepthBound),
            9 => Some(RootFailure::NumericOverflow),
            10 => Some(RootFailure::CatalogError),
            11 => Some(RootFailure::CacheInvalid),
            _ => return Err("cache-invalid"),
        };
        let last_attempt = d.optional_time()?;
        let retry_at = d.optional_time()?;
        let key = desc.key();
        let record = Record {
            content_revision: 0,
            desc,
            sample,
            policy,
            error,
            last_attempt,
            retry_at,
            admitted: false,
            failure_stage: None,
            resource_limit: None,
            sampled_mono: None,
            age_at_bind: 0,
            retry_mono: None,
            final_mono: None,
        };
        if records.insert(key, record).is_some() {
            return Err("cache-invalid");
        }
    }
    if !d.bytes.is_empty() {
        return Err("cache-invalid");
    }
    Ok(records)
}
