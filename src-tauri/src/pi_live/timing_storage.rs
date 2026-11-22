//! Small phase-coverage snapshots. No clock, transcript replay or call-statistics mutation.
use super::{measurement_storage::Identity, recovery};
use pivan_domain::frontend_recovery::TimingTotals;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

const MAX_BYTES: u64 = 16_384;
const MAX_SAFE: u64 = 9_007_199_254_740_991;
// CAS covers two live handles attached to the same saved identity, not just one caller.
static DISK: Mutex<()> = Mutex::new(());
static LEASE: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
pub(crate) struct TimingStore {
    accepted: Option<(Identity, u64, String)>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TimingRead {
    lease: String,
    revision: u64,
    totals: Option<TimingTotals>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TimingWrite {
    pub(crate) lease: String,
    pub(crate) revision: u64,
    pub(crate) totals: TimingTotals,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope {
    schema_version: u32,
    identity: Identity,
    revision: u64,
    totals: TimingTotals,
}
fn valid(totals: &TimingTotals) -> bool {
    totals.valid()
}
fn load(root: &Path, identity: &Identity) -> Result<Option<Envelope>, String> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(root.join(identity.filename()))
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Timing snapshot unavailable".into()),
    };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("Timing snapshot is not a file".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Timing snapshot read failed")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Timing snapshot exceeds bound".into());
    }
    let saved: Envelope = serde_json::from_slice(&bytes).map_err(|_| "Invalid timing snapshot")?;
    if !matches!(saved.schema_version, 1 | 2)
        || (saved.schema_version == 1 && saved.totals.split.is_some())
        || saved.identity != *identity
        || saved.revision == 0
        || saved.revision > MAX_SAFE
        || !valid(&saved.totals)
    {
        return Err("Unsupported or inconsistent timing snapshot".into());
    }
    Ok(Some(saved))
}
fn prepare(
    root: &Path,
    identity: Identity,
    revision: u64,
    totals: TimingTotals,
) -> Result<(tempfile::NamedTempFile, std::path::PathBuf), String> {
    identity.revalidate()?;
    fs::create_dir_all(root).map_err(|_| "Timing directory unavailable")?;
    let target = root.join(identity.filename());
    let bytes = serde_json::to_vec(&Envelope {
        schema_version: 2,
        identity,
        revision,
        totals,
    })
    .map_err(|_| "Timing encoding failed")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Timing snapshot exceeds bound".into());
    }
    let mut file =
        tempfile::NamedTempFile::new_in(root).map_err(|_| "Timing preparation failed")?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "Timing write failed")?;
    Ok((file, target))
}
fn binding(shared: &recovery::Shared, path: &str) -> Result<(String, u64), String> {
    shared
        .lock()
        .map_err(|_| "Timing owner unavailable")?
        .timing_binding(path)
}

pub(crate) fn read(
    shared: recovery::Shared,
    root: &Path,
    path: &str,
) -> Result<TimingRead, String> {
    let (workspace, epoch) = binding(&shared, path)?;
    let store = shared
        .lock()
        .map_err(|_| "Timing owner unavailable")?
        .timing
        .clone();
    let mut store = store.lock().map_err(|_| "Timing store unavailable")?;
    // A failed read cannot keep an older write capability alive.
    store.accepted = None;
    let _disk = DISK.lock().map_err(|_| "Timing storage busy")?;
    let identity = Identity::read(Path::new(path), Path::new(&workspace))?;
    let saved = load(root, &identity)?;
    if binding(&shared, path)? != (workspace, epoch) {
        return Err("Timing identity changed".into());
    }
    let revision = saved.as_ref().map_or(0, |saved| saved.revision);
    let lease = LEASE.fetch_add(1, Ordering::SeqCst).to_string();
    store.accepted = Some((identity, epoch, lease.clone()));
    Ok(TimingRead {
        lease,
        revision,
        totals: saved.map(|saved| saved.totals),
    })
}

pub(crate) fn write(
    shared: recovery::Shared,
    root: &Path,
    path: &str,
    input: TimingWrite,
) -> Result<u64, String> {
    if !valid(&input.totals) || input.lease.len() > 32 || input.revision >= MAX_SAFE {
        return Err("Invalid timing facts".into());
    }
    let (workspace, epoch) = binding(&shared, path)?;
    let store = shared
        .lock()
        .map_err(|_| "Timing owner unavailable")?
        .timing
        .clone();
    let store = store.lock().map_err(|_| "Timing store unavailable")?;
    let (identity, accepted_epoch, lease) =
        store.accepted.as_ref().ok_or("Timing restore required")?;
    if *accepted_epoch != epoch
        || *lease != input.lease
        || Identity::read(Path::new(path), Path::new(&workspace))? != *identity
    {
        return Err("Stale timing writer".into());
    }
    let _disk = DISK.lock().map_err(|_| "Timing storage busy")?;
    let saved = load(root, identity)?;
    if saved.as_ref().map_or(0, |saved| saved.revision) != input.revision {
        return Err("Timing revision changed".into());
    }
    if let Some(saved) = &saved {
        let old = &saved.totals;
        let new = &input.totals;
        if [
            new.idle - old.idle,
            new.wait - old.wait,
            new.stream - old.stream,
            new.tool - old.tool,
            new.split.as_ref().map_or(0.0, |s| s.thinking)
                - old.split.as_ref().map_or(0.0, |s| s.thinking),
            new.split.as_ref().map_or(0.0, |s| s.text) - old.split.as_ref().map_or(0.0, |s| s.text),
            new.split.as_ref().map_or(0.0, |s| s.arguments)
                - old.split.as_ref().map_or(0.0, |s| s.arguments),
        ]
        .iter()
        .any(|delta| *delta < 0.0)
        {
            return Err("Timing coverage cannot decrease".into());
        }
        if *new == *old {
            return Ok(input.revision);
        }
    }
    let revision = input.revision + 1;
    let (file, target) = prepare(root, identity.clone(), revision, input.totals)?;
    identity.revalidate()?;
    // Encoding, bounded reads, preparation and fsync run without the receipt/recovery lock.
    // Only final live-binding validation and atomic rename serialize with identity commands.
    let owner = shared.lock().map_err(|_| "Timing owner unavailable")?;
    if owner.timing_binding(path)? != (workspace, epoch) {
        return Err("Timing identity changed".into());
    }
    file.persist(target)
        .map_err(|_| "Timing replacement failed")?;
    Ok(revision)
}

#[cfg(test)]
#[path = "timing_storage/tests.rs"]
mod tests;
