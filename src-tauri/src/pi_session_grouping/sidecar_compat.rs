use super::{check_root, DisplayType, Identity, LIMIT};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
};

pub(super) const MAX_SIDECARS: usize = 100_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SavedIdentity {
    pub(super) transcript: PathBuf,
    pub(super) workspace: PathBuf,
    header_id: String,
    #[serde(default)]
    device: Option<u64>,
    inode: u64,
}
impl SavedIdentity {
    fn is(&self, identity: &Identity) -> bool {
        self.transcript == identity.transcript
            && self.workspace == identity.workspace
            && self.header_id == identity.header_id
            && self.inode == identity.inode
    }
}

fn legacy_filename(identity: &Identity, device: u64) -> String {
    let mut hash = Sha256::new();
    for field in [
        identity.transcript.as_os_str().as_encoded_bytes(),
        identity.workspace.as_os_str().as_encoded_bytes(),
        identity.header_id.as_bytes(),
    ] {
        hash.update((field.len() as u64).to_le_bytes());
        hash.update(field);
    }
    hash.update(device.to_le_bytes());
    hash.update(identity.inode.to_le_bytes());
    format!("{:x}.json", hash.finalize())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SavedEnvelope {
    schema_version: u32,
    pub(super) identity: SavedIdentity,
    pub(super) generation: u64,
    pub(super) epic_id: Option<String>,
    #[serde(default)]
    pub(super) display_type: Option<DisplayType>,
}

pub(super) fn read_saved(path: &Path) -> Result<Option<SavedEnvelope>, String> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Grouping metadata unavailable".into()),
    };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("Grouping metadata is not a regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping sidecar] read: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping read failed")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Grouping metadata exceeds bound".into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping sidecar] parse: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid grouping metadata".into())
}
fn consistent(saved: &SavedEnvelope, identity: &Identity) -> bool {
    matches!(saved.schema_version, 1 | 2)
        && !(saved.schema_version == 1 && saved.display_type.is_some())
        && saved.identity.is(identity)
        && saved.generation != 0
}
fn legacy(root: &Path, identity: &Identity) -> Result<Option<SavedEnvelope>, String> {
    let paths = fs::read_dir(root)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping sidecar] read dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping directory unavailable")?
        .map(|entry| {
            entry
                .map(|entry| entry.path())
                .map_err(|_e| "Grouping directory unavailable".to_owned())
        });
    legacy_candidates(identity, paths)
}
fn legacy_candidates(
    identity: &Identity,
    paths: impl IntoIterator<Item = Result<PathBuf, String>>,
) -> Result<Option<SavedEnvelope>, String> {
    let mut found = None;
    for (seen, path) in paths.into_iter().enumerate() {
        if seen >= MAX_SIDECARS {
            return Err("Grouping metadata inventory exceeds bound".into());
        }
        let path = path?;
        if path.extension().is_none_or(|ext| ext != "json") {
            continue;
        }
        let Ok(Some(saved)) = read_saved(&path) else {
            continue;
        };
        let named = saved.identity.device.is_some_and(|device| {
            path.file_name()
                .is_some_and(|name| *name == *legacy_filename(identity, device))
        });
        if named && saved.identity.is(identity) {
            if found.is_some() {
                return Err(
                    "Conflicting grouping metadata for one history; reconcile exact sidecars"
                        .into(),
                );
            }
            found = Some(saved);
        }
    }
    Ok(found)
}
pub(super) fn load(root: &Path, identity: &Identity) -> Result<Option<SavedEnvelope>, String> {
    load_indexed(root, identity, None)
}
pub(super) fn load_indexed(
    root: &Path,
    identity: &Identity,
    candidates: Option<Vec<PathBuf>>,
) -> Result<Option<SavedEnvelope>, String> {
    check_root(root)?;
    let saved = match read_saved(&root.join(identity.filename()))? {
        Some(saved) => Some(saved),
        None if root.exists() => match candidates {
            Some(paths) => legacy_candidates(identity, paths.into_iter().map(Ok))?,
            None => legacy(root, identity)?,
        },
        None => None,
    };
    match saved {
        Some(saved) if !consistent(&saved, identity) => {
            Err("Unsupported or inconsistent grouping metadata".into())
        }
        other => Ok(other),
    }
}
