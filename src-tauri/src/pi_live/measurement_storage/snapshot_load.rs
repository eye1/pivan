use super::{Envelope, Identity, MAX_BYTES};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::pi_live::call_statistics::SavedStatistics;
use serde_json::Value;
use std::{fs::OpenOptions, io::Read, os::unix::fs::OpenOptionsExt, path::Path};

pub(super) fn load(root: &Path, identity: &Identity) -> Result<Option<SavedStatistics>, String> {
    read_snapshot(&root.join(identity.text_filename()))?
        .map(|value| decode_snapshot(value, identity))
        .transpose()
}

fn read_snapshot(path: &Path) -> Result<Option<Value>, String> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Numeric snapshot unavailable".into()),
    };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("Snapshot is not a regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage] read snapshot: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Snapshot read failed")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Oversized numeric snapshot".into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage] parse snapshot: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid numeric snapshot".into())
}

fn decode_snapshot(value: Value, identity: &Identity) -> Result<SavedStatistics, String> {
    let saved: Envelope = serde_json::from_value(value)
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage] decode snapshot: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid numeric snapshot")?;
    if saved.schema_version != 3
        || saved.identity != *identity
        || saved.revision == 0
        || !saved.statistics.valid()
    {
        return Err("Unsupported or inconsistent numeric snapshot".into());
    }
    Ok(saved.statistics)
}
