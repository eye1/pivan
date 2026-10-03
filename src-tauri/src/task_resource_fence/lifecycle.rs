//! Durable record locations and coherent persistence reads, not launch authority.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Read;
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

pub(crate) const NAMES: [&str; 3] = [
    "delivery-facts.json",
    "close-operation.json",
    "closure.json",
];
const LIMITS: [u64; 3] = [32 * 1024, 4 * 1024 * 1024, 256 * 1024];

fn regular(path: &Path, directory: bool) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(info)
            if if directory {
                info.is_dir()
            } else {
                info.is_file()
            } =>
        {
            Ok(true)
        }
        Ok(_) => Err(format!("Unsafe lifecycle path: {}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.to_string()),
    }
}

pub(crate) fn directory(task: &Path) -> Result<PathBuf, String> {
    if !regular(task, true)? {
        return Err("Lifecycle task unavailable".into());
    }
    let state = task.join("state");
    let exists = regular(&state, true)?;
    if exists && fs::symlink_metadata(state.join(".lifecycle-migration.json")).is_ok() {
        return Err("Interrupted lifecycle migration; explicit recovery required".into());
    }
    let mut legacy = false;
    let mut canonical = false;
    for name in NAMES {
        legacy |= regular(&task.join(name), false)?;
        if exists {
            canonical |= regular(&state.join(name), false)?;
        }
    }
    if legacy && canonical {
        return Err("Mixed lifecycle layouts; explicit reviewed recovery required".into());
    }
    Ok(if legacy { task.to_path_buf() } else { state })
}

pub(crate) fn lease(task: &Path) -> Result<File, String> {
    let directory = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(task)
        .map_err(|error| format!("Cannot lock lifecycle snapshot: {error}"))?;
    if unsafe { libc::flock(directory.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err("Task state writer busy; lifecycle sync deferred".into());
    }
    let opened = directory.metadata().map_err(|error| error.to_string())?;
    let current = fs::symlink_metadata(task).map_err(|error| error.to_string())?;
    if (opened.dev(), opened.ino()) != (current.dev(), current.ino()) {
        return Err("Task identity changed before lifecycle snapshot".into());
    }
    if let (Some(workspace), Some(epic), Some(id)) = (
        task.parent().and_then(Path::parent).and_then(Path::parent),
        task.parent()
            .and_then(Path::file_name)
            .and_then(|v| v.to_str())
            .and_then(|v| v.get(..5)),
        task.file_name()
            .and_then(|v| v.to_str())
            .and_then(|v| v.get(..5)),
    ) {
        if workspace
            .join("tmp")
            .join(epic)
            .join(id)
            .join("checkpoint-incomplete.json")
            .exists()
        {
            return Err("Incomplete checkpoint; lifecycle sync deferred".into());
        }
    }
    Ok(directory)
}

fn bytes(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let file = File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|error| error.to_string())?;
    let info = file.metadata().map_err(|error| error.to_string())?;
    if !info.is_file() || info.len() > limit {
        return Err("Invalid lifecycle record type/budget".into());
    }
    let mut value = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut value)
        .map_err(|error| error.to_string())?;
    if value.len() as u64 > limit {
        return Err("Lifecycle record exceeds budget".into());
    }
    Ok(value)
}

/// Caller holds `lease` through staging and the path-limited commit. An incomplete
/// receipt/operation is never published alongside completed canonical task state.
pub(crate) fn validate_snapshot(task: &Path) -> Result<(), String> {
    let directory = directory(task)?;
    let info = fs::symlink_metadata(task).map_err(|error| error.to_string())?;
    let identity = format!("{}:{}", info.dev(), info.ino());
    let mut values: [Option<Value>; 3] = [None, None, None];
    for (index, name) in NAMES.iter().enumerate() {
        let path = directory.join(name);
        if regular(&path, false)? {
            let value: Value = serde_json::from_slice(&bytes(&path, LIMITS[index])?)
                .map_err(|error| error.to_string())?;
            if value["version"] != 1 || value["taskIdentity"] != identity {
                return Err("Lifecycle record identity/version mismatch".into());
            }
            values[index] = Some(value);
        }
    }
    match (&values[1], &values[2]) {
        (None, None) => Ok(()),
        (Some(operation), Some(receipt))
            if operation["state"] == "completed"
                && receipt["closure"] == "closed"
                && operation["id"].as_str().is_some_and(|id| {
                    id.len() == 64 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
                })
                && receipt["operationId"] == operation["id"] =>
        {
            let checklist = bytes(&task.join("checklist.md"), 1024 * 1024)?;
            let digest = format!("{:x}", Sha256::digest(&checklist));
            let metadata: Value =
                serde_json::from_slice(&bytes(&task.join("kanban.json"), 1024 * 1024)?)
                    .map_err(|error| error.to_string())?;
            if operation["checklistDigest"] != digest
                || metadata["currentLane"] != "Done"
                || metadata["substate"] != "Complete"
            {
                return Err("Closed lifecycle snapshot differs from canonical task state".into());
            }
            Ok(())
        }
        _ => Err("Incomplete lifecycle close; sync deferred until coherent receipt commit".into()),
    }
}
