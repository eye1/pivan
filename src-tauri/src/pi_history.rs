use crate::pi_protocol::input_path;
use pivan_application::pi_history::SessionCatalogMeta;
use pivan_domain::pi_history::activity::{
    ends_origin_search, is_tool_result, ActivityProjector, ProjectionEffects,
};
use pivan_domain::pi_history::metadata::{apply_session_meta_entry, SessionMeta};
#[cfg(test)]
use pivan_domain::pi_history::settings::frontend_to_settings_key;
#[cfg(test)]
use pivan_domain::pi_history::settings::parse_settings_response;
use pivan_domain::pi_history::PiRpcActivityHydrateRef;
use serde_json::Value as JsonValue;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::SystemTime;
mod catalog;
pub(crate) mod compactions;
pub(crate) mod picker;
const MAX_RESUME_SESSIONS: usize = 30;
pub(crate) fn pi_agent_dir() -> Result<std::path::PathBuf, String> {
    let home = std::env::var("HOME").unwrap_or_default();
    Ok(Path::new(&home).join(".pi/agent"))
}

struct ControlSettingsLock(PathBuf);
impl Drop for ControlSettingsLock {
    fn drop(&mut self) {
        let _ = fs::remove_dir(&self.0);
    }
}
struct NativeControlSettings(PathBuf);
impl pivan_application::pi_history::settings::SettingsStore for NativeControlSettings {
    fn read(&self) -> Result<String, String> {
        match fs::symlink_metadata(&self.0) {
            Ok(metadata) if !metadata.file_type().is_file() => {
                return Err("settings.json must be a regular file, not a link or directory".into())
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("Failed to inspect settings.json: {e}"))
            }
            _ => {}
        }
        match fs::read_to_string(&self.0) {
            Ok(content) => Ok(content),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("{}".into()),
            Err(e) => Err(format!("Failed to read settings.json: {e}")),
        }
    }
    fn write(&self, content: &str) -> Result<(), String> {
        use std::io::Write;
        static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let sequence = SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let temp = self
            .0
            .with_extension(format!("json.pivan-{}-{sequence}.tmp", std::process::id()));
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
            if let Ok(metadata) = fs::metadata(&self.0) {
                file.set_permissions(metadata.permissions())?;
            }
            file.write_all(content.as_bytes())?;
            file.sync_all()?;
            fs::rename(&temp, &self.0)
        })();
        if result.is_err() && created {
            let _ = fs::remove_file(&temp);
        }
        result.map_err(|e: std::io::Error| format!("Failed to write settings.json: {e}"))
    }
}
pub(crate) fn control_settings_snapshot() -> Result<JsonValue, String> {
    use pivan_application::pi_history::settings::SettingsStore;
    let content = NativeControlSettings(pi_agent_dir()?.join("settings.json")).read()?;
    pivan_domain::pi_history::settings::parse_control_settings(&content)
}
pub(crate) fn write_control_setting(key: &str, value: &JsonValue) -> Result<JsonValue, String> {
    pivan_domain::pi_history::settings::control_path(key)?;
    if !value.is_boolean() {
        return Err("Pi configuration controls must be boolean".into());
    }
    let path = pi_agent_dir()?.join("settings.json");
    if let Ok(metadata) = fs::symlink_metadata(&path) {
        if !metadata.file_type().is_file() {
            return Err("settings.json must be a regular file, not a link or directory".into());
        }
    }
    fs::create_dir_all(path.parent().ok_or("Missing Pi settings directory")?)
        .map_err(|e| format!("Failed to create Pi settings directory: {e}"))?;
    let lock = path.with_extension("json.lock");
    fs::create_dir(&lock).map_err(|e| format!("Pi settings are busy or cannot be locked: {e}"))?;
    let _guard = ControlSettingsLock(lock);
    pivan_application::pi_history::settings::write_control_key(
        &NativeControlSettings(path),
        key,
        value,
    )
}

fn read_session_meta(path: &Path) -> SessionCatalogMeta {
    let mut meta = SessionMeta::new(path);

    if let Ok(file) = fs::File::open(path) {
        use std::io::BufRead;
        let reader = std::io::BufReader::new(file);
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&line) {
                apply_session_meta_entry(&mut meta, &val);
            }
        }
    }
    meta.finish()
}

struct SessionFileCandidate {
    path: PathBuf,
    modified: SystemTime,
}

fn collect_session_file_candidates(dir: &Path, candidates: &mut Vec<SessionFileCandidate>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_session_file_candidates(&path, candidates);
        } else if path.extension().and_then(|extension| extension.to_str()) == Some("jsonl") {
            let modified = entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            candidates.push(SessionFileCandidate { path, modified });
        }
    }
}

struct NativeCatalog<'a, F> {
    dir: &'a Path,
    read_meta: F,
}
impl<F: FnMut(&Path) -> SessionCatalogMeta> pivan_application::pi_history::SessionCatalog
    for NativeCatalog<'_, F>
{
    fn candidates(&self) -> Vec<PathBuf> {
        let mut candidates = Vec::new();
        collect_session_file_candidates(self.dir, &mut candidates);
        candidates.sort_by(|a, b| {
            b.modified
                .cmp(&a.modified)
                .then_with(|| b.path.cmp(&a.path))
        });
        candidates
            .into_iter()
            .map(|candidate| candidate.path)
            .collect()
    }
    fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
        (self.read_meta)(path)
    }
}
fn collect_sessions_with_meta_reader<F: FnMut(&Path) -> SessionCatalogMeta>(
    dir: &Path,
    limit: usize,
    read_meta: F,
) -> Vec<JsonValue> {
    pivan_application::pi_history::collect_sessions(&mut NativeCatalog { dir, read_meta }, limit)
}

fn collect_sessions(dir: &Path) -> Vec<JsonValue> {
    collect_sessions_with_meta_reader(dir, MAX_RESUME_SESSIONS, read_session_meta)
}

pub(crate) fn sessions_snapshot(query: &str) -> Result<JsonValue, String> {
    let dir = pi_agent_dir()?.join("sessions");
    let sessions = pivan_application::pi_history::search_sessions(
        &mut NativeCatalog {
            dir: &dir,
            read_meta: read_session_meta,
        },
        MAX_RESUME_SESSIONS,
        query,
    );
    Ok(serde_json::json!({ "sessions": sessions }))
}

pub(crate) fn list_sessions_json() -> Result<String, String> {
    let sessions_dir = pi_agent_dir()?.join("sessions");
    if !sessions_dir.exists() {
        return Ok(
            serde_json::to_string(&serde_json::json!({ "sessions": [] })).unwrap_or_default(),
        );
    }
    let sessions = collect_sessions(&sessions_dir);
    Ok(
        serde_json::to_string(&serde_json::json!({ "sessions": sessions }))
            .unwrap_or_else(|_| "{\"sessions\":[]}".to_string()),
    )
}

fn existing_session_file_path(path: &str) -> Result<Option<String>, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let candidate = Path::new(trimmed);
    if !candidate.try_exists().map_err(|e| {
        format!(
            "Failed to check AI session path {}: {e}",
            candidate.display()
        )
    })? {
        return Ok(None);
    }
    let metadata = candidate.metadata().map_err(|e| {
        format!(
            "Failed to read AI session path {}: {e}",
            candidate.display()
        )
    })?;
    if !metadata.is_file() {
        return Ok(None);
    }
    Ok(Some(candidate.to_string_lossy().to_string()))
}

pub(crate) fn resolve_session_path(session_path: Option<&str>) -> Result<Option<String>, String> {
    if let Some(path) = session_path {
        return existing_session_file_path(path);
    }
    Ok(None)
}

#[derive(Default)]
struct NativeHistory {
    snapshot: Option<std::sync::Arc<[u8]>>,
}
struct NativeHistoryCursor {
    path: PathBuf,
    lines: std::iter::Enumerate<std::io::Lines<Box<dyn BufRead>>>,
    projector: ActivityProjector,
    current: JsonValue,
    line_number: usize,
}
impl pivan_application::pi_history::HistoryRead for NativeHistory {
    type Cursor = NativeHistoryCursor;
    fn open(&self, path: &Path) -> Result<Self::Cursor, String> {
        let reader: Box<dyn BufRead> = if let Some(snapshot) = &self.snapshot {
            Box::new(std::io::Cursor::new(snapshot.clone()))
        } else {
            Box::new(BufReader::new(fs::File::open(path).map_err(|error| {
                format!("Failed to open session history {}: {error}", path.display())
            })?))
        };
        Ok(NativeHistoryCursor {
            path: path.to_path_buf(),
            lines: reader.lines().enumerate(),
            projector: ActivityProjector::new(self.snapshot.is_some()),
            current: JsonValue::Null,
            line_number: 0,
        })
    }
}
impl pivan_application::pi_history::HistoryCursor for NativeHistoryCursor {
    fn activity_range_entry(&self, has_activity: bool) -> Option<JsonValue> {
        Some(pivan_domain::pi_history::activity_range::record(
            &self.current,
            has_activity,
        ))
    }
    fn resume_settings_entry(&self) -> Option<JsonValue> {
        Some(pivan_domain::pi_history::resume_settings_entry(
            &self.current,
        ))
    }
    fn advance(&mut self) -> Option<(usize, Option<String>)> {
        self.projector.finish_entry(&self.current);
        for (line_index, line) in self.lines.by_ref() {
            let Some(val) = parse_session_activity_line(line) else {
                continue;
            };
            self.line_number = line_index + 1;
            self.projector.observe(&val, self.line_number);
            let id = val
                .get("id")
                .and_then(JsonValue::as_str)
                .map(str::to_string);
            self.current = val;
            return Some((self.line_number, id));
        }
        None
    }
    fn project(&mut self) -> Vec<JsonValue> {
        self.projector.project(
            &self.current,
            &self.path,
            self.line_number,
            ProjectionEffects {
                operator_key,
                workspace_input_path: input_path,
            },
        )
    }
    fn index_tool_calls(&mut self) {
        self.projector.index_tool_calls(&self.current);
    }
    fn origin_for(&mut self, call: &str) -> Option<JsonValue> {
        if let Some(origin) = self.projector.origin(call) {
            return Some(origin);
        }
        if is_tool_result(&self.current) {
            return None;
        }
        while self.advance().is_some() {
            if ends_origin_search(&self.current, call) {
                return None;
            }
            if let Some(origin) = self.projector.origin(call) {
                return Some(origin);
            }
        }
        None
    }
}

fn operator_key(text: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

pub(crate) fn load_recovery_activity(
    path: &Path,
    original: Vec<JsonValue>,
) -> Result<JsonValue, String> {
    let mut bytes = Vec::new();
    for entry in original {
        serde_json::to_writer(&mut bytes, &entry).map_err(|error| error.to_string())?;
        bytes.push(b'\n');
    }
    pivan_application::pi_history::load_session_activity(
        &NativeHistory {
            snapshot: Some(bytes.into()),
        },
        path,
        400,
        None,
    )
}

pub(crate) fn load_session_activity(
    path: &Path,
    max_entries: usize,
    stop_message_id: Option<&str>,
) -> Result<JsonValue, String> {
    pivan_application::pi_history::load_session_activity(
        &NativeHistory::default(),
        path,
        max_entries,
        stop_message_id,
    )
}
pub(crate) fn hydrate_session_activity_entry(
    hydrate_ref: &PiRpcActivityHydrateRef,
    original_type: &str,
) -> Result<JsonValue, String> {
    pivan_application::pi_history::hydrate_session_activity_entry(
        &NativeHistory::default(),
        hydrate_ref,
        original_type,
    )
}

fn parse_session_activity_line(line: std::io::Result<String>) -> Option<JsonValue> {
    let raw = line.ok()?;
    let val: JsonValue = serde_json::from_str(&raw).ok()?;
    val.is_object().then_some(val)
}

pub(crate) fn scan_agent_commands(workspace_root: &Path) -> Vec<serde_json::Value> {
    let dir = workspace_root.join(".agents/commands");
    if !dir.exists() {
        return vec![];
    }
    let mut cmds = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let name = path
                .file_stem()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            if name.is_empty() {
                continue;
            }
            let description = if let Ok(content) = fs::read_to_string(&path) {
                content
                    .lines()
                    .find(|l| l.starts_with("# "))
                    .map(|l| l[2..].trim().to_string())
                    .unwrap_or_default()
            } else {
                String::new()
            };
            cmds.push(serde_json::json!({
                "name": name,
                "description": description,
                "source": "agent-command"
            }));
        }
    }
    cmds
}

#[cfg(test)]
mod log_origin_tests;
#[cfg(test)]
mod story_tests;
#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
pub(crate) use test_support::{read_settings_json, write_settings_key};
