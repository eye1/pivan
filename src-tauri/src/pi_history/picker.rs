//! Process-local picker work admission and read-only metadata reuse. No history writes.
use super::{apply_session_meta_entry, pi_agent_dir, SessionMeta};
use pivan_application::pi_history::{SessionCatalog, SessionCatalogMeta};
use serde::Deserialize;
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::SystemTime;

const PAGE_SIZE: usize = 100;
const CACHE_ENTRIES: usize = 4096;
const CACHE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PickerRequest {
    scope: String,
    generation: u64,
    cursor: Option<String>,
    #[serde(default)]
    cancel: bool,
}

#[derive(Default)]
struct Scope {
    generation: AtomicU64,
    gate: tauri::async_runtime::Mutex<()>,
}
fn scopes() -> &'static Mutex<HashMap<String, Arc<Scope>>> {
    static SCOPES: OnceLock<Mutex<HashMap<String, Arc<Scope>>>> = OnceLock::new();
    SCOPES.get_or_init(Mutex::default)
}

fn admit(request: &PickerRequest) -> Result<Arc<Scope>, String> {
    if request.scope.is_empty() || request.scope.len() > 128 || request.generation == 0 {
        return Err("Invalid session search lifetime".into());
    }
    let scope = {
        let mut scopes = scopes()
            .lock()
            .map_err(|_| "Session search admission unavailable")?;
        if !scopes.contains_key(&request.scope) && scopes.len() >= 16 {
            scopes.retain(|_, value| Arc::strong_count(value) > 1);
            if scopes.len() >= 16 {
                return Err("Too many active session pickers".into());
            }
        }
        scopes.entry(request.scope.clone()).or_default().clone()
    };
    scope
        .generation
        .fetch_max(request.generation, Ordering::SeqCst);
    Ok(scope)
}

/// Admission happens before spawn_blocking. Obsolete waiters never start scans;
/// each dialog has an independent gate, and the UI retains only its latest pending call.
pub(crate) async fn snapshot(query: String, request: PickerRequest) -> Result<JsonValue, String> {
    let scope = admit(&request)?;
    if request.cancel {
        return Ok(serde_json::json!({"sessions":[]}));
    }
    let guard = scope.gate.lock().await;
    if scope.generation.load(Ordering::SeqCst) != request.generation {
        return Err("Session search superseded".into());
    }
    let work_scope = scope.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let root = pi_agent_dir()?.join("sessions");
        page(&root, &query, request.cursor.as_deref(), &|| {
            work_scope.generation.load(Ordering::SeqCst) != request.generation
        })
    })
    .await
    .map_err(|error| format!("Failed to load sessions: {error}"))?;
    drop(guard);
    result
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct Fingerprint {
    len: u64,
    modified: Option<SystemTime>,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}
fn fingerprint(path: &Path) -> Option<Fingerprint> {
    let metadata = fs::metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    Some(Fingerprint {
        len: metadata.len(),
        modified: metadata.modified().ok(),
        #[cfg(unix)]
        identity: {
            use std::os::unix::fs::MetadataExt;
            (
                metadata.dev(),
                metadata.ino(),
                metadata.ctime(),
                metadata.ctime_nsec(),
            )
        },
    })
}
struct Cached {
    fingerprint: Fingerprint,
    meta: SessionCatalogMeta,
    used: u64,
    bytes: usize,
}
#[derive(Default)]
struct MetadataCache {
    entries: HashMap<PathBuf, Cached>,
    clock: u64,
    bytes: usize,
}
impl MetadataCache {
    fn get(&mut self, path: &Path, fingerprint: &Fingerprint) -> Option<SessionCatalogMeta> {
        self.clock += 1;
        let entry = self.entries.get_mut(path)?;
        if &entry.fingerprint != fingerprint {
            return None;
        }
        entry.used = self.clock;
        Some(entry.meta.clone())
    }
    fn insert(&mut self, path: PathBuf, fingerprint: Fingerprint, meta: SessionCatalogMeta) {
        if let Some(old) = self.entries.remove(&path) {
            self.bytes -= old.bytes;
        }
        let bytes = path.as_os_str().len()
            + meta.label.len()
            + meta.created_ts.len()
            + meta.last_ts.len()
            + meta.session_id.as_ref().map_or(0, String::len);
        if bytes > 64 * 1024 {
            return;
        }
        while self.entries.len() >= CACHE_ENTRIES || self.bytes + bytes > CACHE_BYTES {
            let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, value)| value.used)
                .map(|(key, _)| key.clone())
            else {
                break;
            };
            if let Some(old) = self.entries.remove(&oldest) {
                self.bytes -= old.bytes;
            }
        }
        self.clock += 1;
        self.bytes += bytes;
        self.entries.insert(
            path,
            Cached {
                fingerprint,
                meta,
                used: self.clock,
                bytes,
            },
        );
    }
}
fn cache() -> &'static Mutex<MetadataCache> {
    static CACHE: OnceLock<Mutex<MetadataCache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

/// Cancellation is checked between buffered chunks as well as records. One already
/// admitted record's JSON parse/OS read may finish; no full transcript is retained.
fn read_meta(path: &Path, cancelled: &dyn Fn() -> bool) -> Result<SessionCatalogMeta, String> {
    let before =
        fingerprint(path).ok_or("Session file is no longer available; Retry to refresh")?;
    if let Some(meta) = cache()
        .lock()
        .map_err(|_| "Metadata cache unavailable")?
        .get(path, &before)
    {
        return Ok(meta);
    }
    let file = fs::File::open(path).map_err(|e| format!("Cannot read session metadata: {e}"))?;
    let mut reader = BufReader::new(file);
    let mut meta = SessionMeta::new(path);
    let mut record = Vec::new();
    loop {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let chunk = reader
            .fill_buf()
            .map_err(|e| format!("Cannot read session metadata: {e}"))?;
        if chunk.is_empty() {
            if let Ok(entry) = serde_json::from_slice::<JsonValue>(&record) {
                apply_session_meta_entry(&mut meta, &entry);
            }
            break;
        }
        let count = chunk
            .iter()
            .position(|byte| *byte == b'\n')
            .map_or(chunk.len(), |index| index + 1);
        record.extend_from_slice(&chunk[..count]);
        let complete = chunk[count - 1] == b'\n';
        reader.consume(count);
        if complete {
            if let Ok(entry) = serde_json::from_slice::<JsonValue>(&record) {
                apply_session_meta_entry(&mut meta, &entry);
            }
            record.clear();
        }
    }
    if fingerprint(path).as_ref() != Some(&before) {
        return Err("Session history changed while reading; Retry to refresh".into());
    }
    let meta = meta.finish();
    cache()
        .lock()
        .map_err(|_| "Metadata cache unavailable")?
        .insert(path.to_path_buf(), before, meta.clone());
    Ok(meta)
}

struct PickerCatalog<'a> {
    paths: Vec<PathBuf>,
    cancelled: &'a dyn Fn() -> bool,
    error: Option<String>,
}
impl SessionCatalog for PickerCatalog<'_> {
    fn candidates(&self) -> Vec<PathBuf> {
        self.paths.clone()
    }
    fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
        match read_meta(path, self.cancelled) {
            Ok(meta) => meta,
            Err(error) => {
                self.error = Some(error);
                SessionCatalogMeta::default()
            }
        }
    }
    fn cancelled(&self) -> bool {
        self.error.is_some() || (self.cancelled)()
    }
}

fn collect(
    dir: &Path,
    paths: &mut Vec<(PathBuf, Fingerprint)>,
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("Cannot list session histories: {error}")),
    };
    for entry in entries {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let entry = entry.map_err(|e| format!("Cannot inspect session history: {e}"))?;
        let kind = entry
            .file_type()
            .map_err(|e| format!("Cannot inspect session history: {e}"))?;
        let path = entry.path();
        if kind.is_dir() {
            collect(&path, paths, cancelled)?;
        } else if kind.is_file()
            && path
                .extension()
                .is_some_and(|extension| extension == "jsonl")
        {
            if let Some(fingerprint) = fingerprint(&path) {
                paths.push((path, fingerprint));
            }
        }
    }
    Ok(())
}
fn page(
    root: &Path,
    query: &str,
    cursor: Option<&str>,
    cancelled: &dyn Fn() -> bool,
) -> Result<JsonValue, String> {
    // Canonical root/path keys prevent alias/root contamination, no caller-supplied root.
    let root = if root.exists() {
        fs::canonicalize(root).map_err(|e| e.to_string())?
    } else {
        root.to_path_buf()
    };
    let query = query.trim().to_lowercase();
    let mut paths = Vec::new();
    collect(&root, &mut paths, cancelled)?;
    paths.sort_by(|a, b| b.1.modified.cmp(&a.1.modified).then_with(|| b.0.cmp(&a.0)));
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut hash);
    query.hash(&mut hash);
    paths.hash(&mut hash);
    let view = format!("{:016x}", hash.finish());
    let offset = if let Some(cursor) = cursor {
        let (cursor_view, offset) = cursor
            .split_once(':')
            .ok_or("Invalid session page; Retry to refresh")?;
        let offset = offset
            .parse::<usize>()
            .map_err(|_| "Invalid session page; Retry to refresh")?;
        if cursor_view != view || offset == 0 || offset % PAGE_SIZE != 0 || offset > paths.len() {
            return Err("Session list changed; Retry to refresh".into());
        }
        offset
    } else {
        0
    };
    let mut catalog = PickerCatalog {
        paths: paths.into_iter().map(|(path, _)| path).collect(),
        cancelled,
        error: None,
    };
    let result =
        pivan_application::pi_history::session_page(&mut catalog, &query, offset, PAGE_SIZE);
    if let Some(error) = catalog.error {
        return Err(error);
    }
    let (sessions, more) = result?;
    Ok(
        serde_json::json!({"sessions":sessions,"nextCursor":more.then(|| format!("{view}:{}", offset + PAGE_SIZE)),"offset":offset}),
    )
}

#[cfg(test)]
mod tests;
