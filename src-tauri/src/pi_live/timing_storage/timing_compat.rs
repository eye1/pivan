use super::{valid, Envelope, Identity, MAX_BYTES, MAX_SAFE};
use std::{fs::OpenOptions, io::Read, os::unix::fs::OpenOptionsExt, path::Path};

pub(super) fn load(root: &Path, identity: &Identity) -> Result<Option<Envelope>, String> {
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
