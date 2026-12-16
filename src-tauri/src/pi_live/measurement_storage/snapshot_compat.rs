use super::{Envelope, Identity, MAX_BYTES};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::pi_live::call_statistics::SavedStatistics;
use serde_json::Value;
use std::{fs::OpenOptions, io::Read, os::unix::fs::OpenOptionsExt, path::Path};

pub(super) fn load(root: &Path, identity: &Identity) -> Result<Option<SavedStatistics>, String> {
    if let Some(value) = read_snapshot(&root.join(identity.text_filename()))? {
        return decode_snapshot(value, identity, false).map(Some);
    }
    read_snapshot(&root.join(identity.filename()))?
        .map(|value| decode_snapshot(value, identity, true))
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
                "[measurement storage compat] read snapshot: {}",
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
                "[measurement storage compat] parse snapshot: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid numeric snapshot".into())
}

fn decode_snapshot(
    value: Value,
    identity: &Identity,
    legacy: bool,
) -> Result<SavedStatistics, String> {
    if legacy
        && (value.pointer("/statistics/summary/text").is_some()
            || value
                .pointer("/statistics/records")
                .and_then(Value::as_array)
                .is_some_and(|records| records.iter().any(|r| r.get("text").is_some())))
    {
        return Err("Text facts in legacy snapshot".into());
    }
    let saved: Envelope = serde_json::from_value(value)
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage compat] decode snapshot: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid numeric snapshot")?;
    if (if legacy {
        !matches!(saved.schema_version, 1 | 2)
    } else {
        saved.schema_version != 3
    }) || (legacy
        && (saved.statistics.summary.text != Default::default()
            || saved.statistics.records.iter().any(|r| r.text.is_some())))
        || (saved.schema_version == 1
            && (saved.statistics.summary.answer != Default::default()
                || saved.statistics.records.iter().any(|r| r.answer.is_some())))
        || saved.identity != *identity
        || saved.revision == 0
        || !saved.statistics.valid()
    {
        return Err("Unsupported or inconsistent numeric snapshot".into());
    }
    Ok(saved.statistics)
}
