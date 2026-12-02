//! Private storage retention, never consent or worker-start authority.
//! A closed marker AND an unowned kernel lease are required before any move/removal.
use super::{read, write, Context, Request};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    os::{
        fd::AsRawFd,
        unix::{
            fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
            process::CommandExt,
        },
    },
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_PROTECTED: usize = 256;
const MAX_ARCHIVED: usize = 64;
const MAX_ARCHIVE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_AGE_SECONDS: u64 = 30 * 24 * 60 * 60;
const MAX_FILES: usize = 512;
const ARCHIVE: &str = ".archive";
const LEASE: &str = ".owner.lock";
const CLOSED: &str = "retired.json";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Retired {
    schema_version: u8,
    context: Context,
    retired_at: u64,
    #[serde(default)]
    confirmed_launches: BTreeMap<String, (String, String)>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Inventory {
    protected: usize,
    eligible: usize,
    archived: usize,
    archive_bytes: u64,
    unknown_archived: usize,
}

pub(crate) struct Lease(File);
impl Lease {
    pub(super) fn create(directory: &Path) -> Result<Self, String> {
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(directory.join(LEASE))
            .map_err(|_| "Cannot create task-start channel lease")?;
        lock(&file)?;
        Ok(Self(file))
    }
    pub(crate) fn inherit(&self, command: &mut Command) {
        let fd = self.0.as_raw_fd();
        // Parent stays CLOEXEC. Only this worker inherits the same open description.
        unsafe {
            command.pre_exec(move || {
                let flags = libc::fcntl(fd, libc::F_GETFD);
                if flags < 0 || libc::fcntl(fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
}

fn lock(file: &File) -> Result<(), String> {
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err("Task-start storage is owned; wait for its current operation/worker, never remove its lock".into());
    }
    Ok(())
}
fn directory(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|_| "Task-start storage unavailable")?;
    if !meta.is_dir()
        || meta.file_type().is_symlink()
        || path.canonicalize().ok().as_deref() != Some(path)
    {
        return Err("Unsafe task-start storage path; preserve it for reviewed recovery".into());
    }
    Ok(())
}
fn store_lock(root: &Path) -> Result<File, String> {
    fs::create_dir_all(root).map_err(|_| "Cannot prepare task-start storage")?;
    directory(root)?;
    fs::set_permissions(root, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(root.join(".retention.lock"))
        .map_err(|_| "Cannot verify task-start store ownership")?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err("Invalid task-start store lock".into());
    }
    lock(&file)?;
    Ok(file)
}
fn entries(path: &Path) -> Result<Vec<PathBuf>, String> {
    fs::read_dir(path)
        .map_err(|_| "Cannot inventory task-start storage")?
        .take(4097)
        .map(|entry| {
            entry
                .map(|entry| entry.path())
                .map_err(|_| "Cannot inventory task-start entry".to_string())
        })
        .collect::<Result<Vec<_>, _>>()
        .and_then(|entries| if entries.len() > 4096 {
            Err("Task-start inventory bound exceeded; preserve this store for reviewed recovery".into())
        } else { Ok(entries) })
}

fn terminal_outcome(
    outcome: &serde_json::Value,
    id: &str,
    confirmed: &BTreeMap<String, (String, String)>,
) -> bool {
    if outcome["status"] == "started" {
        // Native confirmation plus a lease inherited by every outgoing worker;
        // an editable old started outcome alone never supplies this proof.
        return confirmed.get(id).is_some_and(|identity| {
            serde_json::to_value(identity)
                .ok()
                .is_some_and(|expected| outcome.get("launchIdentity") == Some(&expected))
        });
    }
    matches!(
        outcome["status"].as_str(),
        Some("rejected" | "skipped" | "applied")
    ) && outcome
        .get("launchIdentity")
        .is_none_or(serde_json::Value::is_null)
        && outcome.get("rpcSessionId").is_none()
}

/// Validate the entire flat directory before changing any of its bytes. No aliases,
/// nested data, oversized files or unrecognized names are eligible for retirement.
fn records(
    path: &Path,
    confirmed: &BTreeMap<String, (String, String)>,
) -> Result<(Context, Vec<PathBuf>, u64), String> {
    directory(path)?;
    let files: Vec<_> = fs::read_dir(path)
        .map_err(|_| "Channel unreadable")?
        .take(MAX_FILES + 1)
        .map(|entry| {
            entry
                .map(|entry| entry.path())
                .map_err(|_| "Channel unreadable".to_string())
        })
        .collect::<Result<_, _>>()?;
    if files.len() > MAX_FILES {
        return Err("Channel file bound exceeded".into());
    }
    let context: Context = serde_json::from_value(read(&path.join("start-context.json"))?)
        .map_err(|_| "Unknown channel context")?;
    if context.schema_version != 1 {
        return Err("Unknown channel version".into());
    }
    for id in confirmed.keys() {
        if !super::valid_id(id)
            || !files.contains(&path.join(format!("request-{id}.json")))
            || !files.contains(&path.join(format!("outcome-{id}.json")))
        {
            return Err("Confirmed launch records missing/changed".into());
        }
    }
    let mut bytes = 0;
    for file in &files {
        let meta = fs::symlink_metadata(file).map_err(|_| "Channel changed")?;
        if !meta.is_file() || meta.file_type().is_symlink() || meta.nlink() != 1 {
            return Err("Unsafe channel file".into());
        }
        bytes += meta.len();
        let name = file
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("Unknown channel filename")?;
        if let Some(limit) = super::models::record_limit(name) {
            if meta.len() > limit {
                return Err("Oversized discovery record".into());
            }
            continue;
        }
        if meta.len() > 262144 {
            return Err("Unsafe channel file".into());
        }
        if matches!(name, LEASE | "start-context.json") {
            continue;
        }
        if name == CLOSED {
            let marker: Retired =
                serde_json::from_value(read(file)?).map_err(|_| "Unknown retirement record")?;
            if marker.schema_version != 1
                || marker.context != context
                || marker.retired_at > now()?
                || marker.confirmed_launches != *confirmed
            {
                return Err("Unknown retirement binding".into());
            }
            continue;
        }
        if let Some(result) = super::creation::retained_record(file, &context.workspace_root) {
            result?;
            continue;
        }
        if name == "start-completion.json" {
            if read(file)? != serde_json::to_value(&context).map_err(|e| e.to_string())? {
                return Err("Unknown completion binding".into());
            }
            continue;
        }
        if name == "operator-message.json" {
            let value = read(file)?;
            if value.as_object().is_none_or(|object| object.len() != 1)
                || !value["id"].as_str().is_some_and(super::valid_id)
            {
                return Err("Unknown operator reference".into());
            }
            continue;
        }
        let id = ["operator-", "request-", "outcome-"]
            .iter()
            .find_map(|prefix| name.strip_prefix(prefix))
            .and_then(|name| name.strip_suffix(".json"))
            .filter(|id| super::valid_id(id))
            .ok_or("Unknown channel record")?;
        if name.starts_with("request-") {
            let request: Request =
                serde_json::from_value(read(file)?).map_err(|_| "Unknown request")?;
            if request.id != id
                || request.task_start != 1
                || !matches!(
                    request.action.as_str(),
                    "start" | "approve-chain" | "revoke"
                )
            {
                return Err("Request identity/schema changed".into());
            }
            let outcome = read(&path.join(format!("outcome-{id}.json")))?;
            if !terminal_outcome(&outcome, id, confirmed) {
                return Err("Unresolved or committed launch evidence".into());
            }
        } else if name.starts_with("outcome-") {
            let outcome = read(file)?;
            if !terminal_outcome(&outcome, id, confirmed) {
                return Err("Unresolved or committed launch evidence".into());
            }
        } else {
            let operator = read(file)?;
            if operator["id"] != id
                || !operator["message"].is_string()
                || operator.as_object().is_none_or(|object| object.len() != 2)
            {
                return Err("Unknown operator record".into());
            }
        }
    }
    Ok((context, files, bytes))
}

pub(super) fn mark_closed(
    path: &Path,
    context: &Context,
    confirmed: &BTreeMap<String, (String, String)>,
) -> Result<(), String> {
    let (observed, _, _) = records(path, confirmed)?;
    if observed != *context {
        return Err("Channel context changed".into());
    }
    write(
        &path.join(CLOSED),
        &Retired {
            schema_version: 1,
            context: context.clone(),
            retired_at: now()?,
            confirmed_launches: confirmed.clone(),
        },
    )
}

struct Eligible {
    path: PathBuf,
    retired_at: u64,
    files: Vec<PathBuf>,
    bytes: u64,
    _lease: File,
}
fn eligible(path: &Path) -> Result<Eligible, String> {
    directory(path)?;
    let marker: Retired = serde_json::from_value(read(&path.join(CLOSED))?)
        .map_err(|_| "Missing native closed marker")?;
    let (context, files, bytes) = records(path, &marker.confirmed_launches)?;
    if marker.schema_version != 1 || marker.context != context || marker.retired_at > now()? {
        return Err("Unknown closed marker".into());
    }
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path.join(LEASE))
        .map_err(|_| "Missing channel ownership evidence")?;
    lock(&file)?;
    Ok(Eligible {
        path: path.to_owned(),
        retired_at: marker.retired_at,
        files,
        bytes,
        _lease: file,
    })
}
fn now() -> Result<u64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|_| "Invalid retention clock".into())
}
fn archive(root: &Path) -> Result<PathBuf, String> {
    let path = root.join(ARCHIVE);
    if !path.exists() {
        fs::create_dir(&path).map_err(|e| e.to_string())?;
    }
    directory(&path)?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    Ok(path)
}

/// The transaction stays held through provision; a competing app cannot consume
/// the last slot between the sweep and fresh channel creation.
pub(super) fn prepare(root: &Path) -> Result<File, String> {
    let transaction = store_lock(root)?;
    let archive = archive(root)?;
    prune(&archive)?; // Never grow an archive whose unknown entries already prevent its bounds.
    for path in entries(root)? {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !name.starts_with("session-") {
            continue;
        }
        if let Ok(record) = eligible(&path) {
            let destination = archive.join(path.file_name().ok_or("Missing channel name")?);
            if fs::symlink_metadata(&destination).is_ok() {
                return Err("Archive collision; preserve both records for recovery".into());
            }
            fs::rename(&path, &destination)
                .map_err(|_| "Cannot archive closed channel; evidence preserved")?;
            File::open(root)
                .and_then(|f| f.sync_all())
                .map_err(|e| e.to_string())?;
            File::open(&archive)
                .and_then(|f| f.sync_all())
                .map_err(|e| e.to_string())?;
            drop(record);
            prune(&archive)?;
        }
    }
    let inventory = inventory_locked(root)?;
    if inventory.protected >= MAX_PROTECTED {
        return Err(format!("Task-start capacity blocked by {} protected/live/uncertain or legacy records ({} archived). Close positively owned inactive sessions or use reviewed recovery for legacy/unknown evidence; never clear claims or remove locks to retry. Native task-start inventory is available; this attempt did not spawn a worker.", inventory.protected, inventory.archived));
    }
    Ok(transaction)
}

fn prune(archive: &Path) -> Result<(), String> {
    let paths = entries(archive)?;
    let mut known = Vec::new();
    let mut count = paths.len();
    let mut bytes = 0;
    for path in paths {
        if let Ok(record) = eligible(&path) {
            bytes += record.bytes;
            known.push(record);
        } else {
            return Err("Protected/unknown archive entry prevents bounded retention; preserve it for reviewed recovery".into());
        }
    }
    known.sort_by_key(|record| record.retired_at);
    let current = now()?;
    for record in known {
        if count > MAX_ARCHIVED
            || bytes > MAX_ARCHIVE_BYTES
            || current.saturating_sub(record.retired_at) > MAX_AGE_SECONDS
        {
            // Flat unlink only: even an unexpected alias cannot redirect deletion into another tree.
            // Revalidate immediately; a failed/interrupted prune remains unknown, never replayable.
            let marker: Retired = serde_json::from_value(read(&record.path.join(CLOSED))?)
                .map_err(|_| "Archive changed")?;
            let (context, files, _) = records(&record.path, &marker.confirmed_launches)?;
            if marker.context != context || files.len() != record.files.len() {
                return Err("Archive changed during retention".into());
            }
            for file in files {
                fs::remove_file(file).map_err(|e| e.to_string())?;
            }
            fs::remove_dir(&record.path).map_err(|e| e.to_string())?;
            count -= 1;
            bytes -= record.bytes;
        }
    }
    File::open(archive)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())
}
fn inventory_locked(root: &Path) -> Result<Inventory, String> {
    let mut result = Inventory::default();
    for path in entries(root)? {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if matches!(name, ARCHIVE | ".retention.lock") {
            continue;
        }
        if name.starts_with("session-") && eligible(&path).is_ok() {
            result.eligible += 1;
        } else {
            result.protected += 1;
        }
    }
    let archive = root.join(ARCHIVE);
    if archive.exists() {
        directory(&archive)?;
        for path in entries(&archive)? {
            result.archived += 1;
            if let Ok(record) = eligible(&path) {
                result.archive_bytes += record.bytes;
            } else {
                result.unknown_archived += 1;
            }
        }
    }
    Ok(result)
}
pub(super) fn inventory(root: &Path) -> Result<Inventory, String> {
    let _transaction = store_lock(root)?;
    inventory_locked(root)
}

#[cfg(test)]
#[path = "retention_tests.rs"]
mod tests;
