//! Durable picker metadata. Only the one-time importer opens transcript contents.
use super::{apply_session_meta_entry, SessionMeta};
use pivan_application::pi_history::SessionCatalogMeta;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;

const MAX_RECORD_BYTES: u64 = 64 * 1024;
const COMPLETE: &str = "{\"schemaVersion\":1}\n";
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    schema_version: u8,
    path: String,
    session_id: Option<String>,
    name: Option<String>,
    fallback: String,
    cwd: Option<String>,
}

#[derive(Default, Debug)]
pub(super) struct ReadAccounting {
    pub(super) opens: usize,
    pub(super) bytes: u64,
}
struct CountedRead<'a> {
    file: fs::File,
    accounting: &'a mut ReadAccounting,
}
impl Read for CountedRead<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        let count = self.file.read(buffer)?;
        self.accounting.bytes += count as u64;
        Ok(count)
    }
}

#[derive(Debug)]
pub(super) struct Entry {
    pub(super) path: PathBuf,
    pub(super) modified: SystemTime,
    pub(super) meta: SessionCatalogMeta,
}
fn key(path: &str) -> String {
    format!("{:x}", Sha256::digest(path.as_bytes()))
}
fn record_path(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let path = path.to_str().ok_or("Session path is not UTF-8")?;
    Ok(root.join("records").join(format!("{}.json", key(path))))
}
fn storage_error(error: impl std::fmt::Display) -> String {
    format!("Cannot load Resume catalog: {error}")
}
fn regular(path: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(path).map_err(storage_error)?;
    if !meta.is_file() {
        return Err("Resume catalog input must be a regular file".into());
    }
    Ok(meta)
}
fn read_record(path: &Path) -> Result<Record, String> {
    if regular(path)?.len() > MAX_RECORD_BYTES {
        return Err("Resume catalog record is too large".into());
    }
    let file = fs::File::open(path).map_err(storage_error)?;
    let record: Record = serde_json::from_reader(file.take(MAX_RECORD_BYTES + 1))
        .map_err(|_| "Resume catalog record is invalid or unsupported")?;
    let transcript = Path::new(&record.path);
    if record.schema_version != 1
        || !transcript.is_absolute()
        || transcript
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
        || transcript
            .extension()
            .is_none_or(|extension| extension != "jsonl")
        || path.file_stem().and_then(|s| s.to_str()) != Some(key(&record.path).as_str())
    {
        return Err("Resume catalog record identity is invalid or unsupported".into());
    }
    Ok(record)
}

/// Unique complete temp, then create-only publication. A live rename always wins,
/// including when it races the hard link; no read/modify/write or lock is needed.
fn publish(root: &Path, path: &Path, bytes: &[u8], create_only: bool) -> Result<(), String> {
    let temp = root.join(format!(
        ".{}-{}.tmp",
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let mut created = false;
    let result = (|| {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp)?;
        created = true;
        file.write_all(bytes)?;
        file.sync_all()?;
        if create_only {
            match fs::hard_link(&temp, path) {
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
                other => other,
            }
        } else {
            fs::rename(&temp, path)
        }
    })();
    if created {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(storage_error)
}
fn collect(
    dir: &Path,
    paths: &mut Vec<PathBuf>,
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(storage_error(error)),
    };
    for entry in entries {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let entry = entry.map_err(storage_error)?;
        let kind = entry.file_type().map_err(storage_error)?;
        let path = entry.path();
        if kind.is_dir() {
            collect(&path, paths, cancelled)?;
        } else if path.extension().is_some_and(|s| s == "jsonl") {
            if !kind.is_file() {
                return Err(
                    "Unsupported linked session history; Resume catalog import incomplete".into(),
                );
            }
            paths.push(path);
        }
    }
    Ok(())
}
fn import_record(
    path: &Path,
    cancelled: &dyn Fn() -> bool,
    accounting: &mut ReadAccounting,
) -> Result<Record, String> {
    let before = regular(path)?;
    let file = fs::File::open(path).map_err(storage_error)?;
    accounting.opens += 1;
    let mut reader = BufReader::new(CountedRead { file, accounting });
    let mut meta = SessionMeta::new(path);
    let mut cwd = None;
    let mut name = None;
    let mut fallback = meta.default_label.clone();
    let mut record = Vec::new();
    loop {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let chunk = reader.fill_buf().map_err(storage_error)?;
        if chunk.is_empty() {
            if !record.is_empty() {
                apply_import_entry(&record, &mut meta, &mut cwd, &mut name, &mut fallback)?;
            }
            break;
        }
        let count = chunk
            .iter()
            .position(|b| *b == b'\n')
            .map_or(chunk.len(), |i| i + 1);
        record.extend_from_slice(&chunk[..count]);
        let complete = chunk[count - 1] == b'\n';
        reader.consume(count);
        if complete {
            apply_import_entry(&record, &mut meta, &mut cwd, &mut name, &mut fallback)?;
            record.clear();
        }
    }
    let after = regular(path)?;
    if before.len() != after.len() || before.modified().ok() != after.modified().ok() {
        return Err("Session changed during catalog import; Retry to finish import".into());
    }
    Ok(Record {
        schema_version: 1,
        path: path.to_str().ok_or("Session path is not UTF-8")?.into(),
        session_id: meta.session_id,
        name,
        fallback,
        cwd,
    })
}
fn apply_import_entry(
    bytes: &[u8],
    meta: &mut SessionMeta,
    cwd: &mut Option<String>,
    name: &mut Option<String>,
    fallback: &mut String,
) -> Result<(), String> {
    let Ok(entry) = serde_json::from_slice::<Value>(bytes) else {
        return Ok(());
    };
    if entry["type"] == "session" {
        if entry["version"].as_u64().is_some_and(|version| version > 3) {
            return Err("Unsupported session version; Resume catalog import incomplete".into());
        }
        if cwd.is_none() {
            *cwd = entry["cwd"].as_str().map(str::to_owned);
        }
    }
    // Keep the legacy parser for its established first-user/image-context fallback.
    // Track explicit clear separately: it must never revive an older name.
    if entry["type"] == "message" && *fallback == meta.default_label {
        let mut unnamed = SessionMeta::new(Path::new(&meta.default_label));
        unnamed.default_label = meta.default_label.clone();
        unnamed.label = meta.default_label.clone();
        apply_session_meta_entry(&mut unnamed, &entry);
        *fallback = unnamed.label;
    }
    if entry["type"] == "session_info" {
        if let Some(value) = entry["name"].as_str() {
            *name = (!value.trim().is_empty()).then(|| value.to_owned());
        }
    }
    apply_session_meta_entry(meta, &entry);
    Ok(())
}

pub(super) fn load(
    sessions: &Path,
    cancelled: &dyn Fn() -> bool,
    accounting: &mut ReadAccounting,
) -> Result<Vec<Entry>, String> {
    let agent = sessions.parent().ok_or("Missing Pi agent directory")?;
    let root = agent.join("pivan-session-catalog-v1");
    let records = root.join("records");
    fs::create_dir_all(agent).map_err(storage_error)?;
    for directory in [&root, &records] {
        match fs::symlink_metadata(directory) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => return Err("Resume catalog directory must not be a link".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                match fs::create_dir(directory) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                        if !fs::symlink_metadata(directory)
                            .map_err(storage_error)?
                            .is_dir()
                        {
                            return Err("Resume catalog directory must not be a link".into());
                        }
                    }
                    Err(error) => return Err(storage_error(error)),
                }
            }
            Err(error) => return Err(storage_error(error)),
        }
    }
    // Name enumeration and stat are allowed after migration; never content repair.
    let mut paths = Vec::new();
    collect(sessions, &mut paths, cancelled)?;
    let marker = root.join("legacy-import-complete.json");
    match fs::symlink_metadata(&marker) {
        Ok(metadata) if !metadata.is_file() || metadata.len() > 1024 => {
            return Err("Resume catalog import marker is invalid".into());
        }
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return Err(storage_error(error))
        }
        _ => {}
    }
    let complete = match fs::read_to_string(&marker) {
        Ok(value) if value == COMPLETE => true,
        Ok(_) => return Err("Resume catalog import marker is invalid".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(storage_error(error)),
    };
    for path in &paths {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let target = record_path(&root, path)?;
        match fs::symlink_metadata(&target) {
            Ok(_) => {
                let record = read_record(&target)?;
                if Path::new(&record.path) != path { return Err("Resume catalog path identity mismatch".into()); }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && !complete => {
                let record = import_record(path, cancelled, accounting)?;
                let bytes = serde_json::to_vec(&record).map_err(storage_error)?;
                if bytes.len() as u64 > MAX_RECORD_BYTES { return Err("Session name is too large for Resume catalog import".into()); }
                publish(&records, &target, &bytes, true)?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err("A session is missing from the Resume catalog; its Pi catalog extension may not have written metadata".into()),
            Err(error) => return Err(storage_error(error)),
        }
    }
    if !complete {
        publish(&root, &marker, COMPLETE.as_bytes(), true)?;
    }
    let admitted: HashSet<_> = paths.into_iter().collect();
    let mut entries = Vec::new();
    for item in fs::read_dir(&records).map_err(storage_error)? {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let path = item.map_err(storage_error)?.path();
        if path.extension().is_none_or(|s| s != "json") {
            continue;
        }
        let record = read_record(&path)?;
        let path = PathBuf::from(&record.path);
        // Preserve the picker's existing discovery scope. Pi may explicitly open
        // an external file, but catalog bytes cannot authorize arbitrary-root stat.
        if !admitted.contains(&path) {
            continue;
        }
        let metadata = match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_file() => meta,
            Ok(_) => continue,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(storage_error(error)),
        };
        let modified = metadata.modified().map_err(storage_error)?;
        let timestamp = chrono::DateTime::<chrono::Utc>::from(modified)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        entries.push(Entry {
            path,
            modified,
            meta: SessionCatalogMeta {
                label: record.name.unwrap_or(record.fallback),
                created_ts: timestamp.clone(),
                last_ts: timestamp,
                session_id: record.session_id,
            },
        });
    }
    entries.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| b.path.cmp(&a.path))
    });
    Ok(entries)
}

#[cfg(test)]
mod tests;
