//! Native persisted-session/catalog/settings adapters. No live lifecycle authority.
use crate::pi_protocol::{
    assistant_failure, block_text, error_message_from_value, input_path, is_tool_call_block,
    is_tool_call_type, message_content_text, tool_call_block_id, tool_call_block_input,
    tool_call_block_name, tool_failure_detail,
};
use crate::pi_rpc_diff::diff_payload_from_pi_tool_diff;
use pivan_application::pi_history::SessionCatalogMeta;
use pivan_domain::pi_history::diff::PiRpcDiffPayload;
#[cfg(test)]
use pivan_domain::pi_history::settings::frontend_to_settings_key;
#[cfg(test)]
use pivan_domain::pi_history::settings::parse_settings_response;
use pivan_domain::pi_history::PiRpcActivityHydrateRef;
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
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

#[cfg(test)]
struct NativeSettings {
    path: PathBuf,
}
#[cfg(test)]
impl pivan_application::pi_history::settings::SettingsStore for NativeSettings {
    fn read(&self) -> Result<String, String> {
        fs::read_to_string(&self.path).map_err(|e| format!("Failed to read settings.json: {e}"))
    }
    fn write(&self, content: &str) -> Result<(), String> {
        fs::write(&self.path, content).map_err(|e| format!("Failed to write settings.json: {e}"))
    }
}
#[cfg(test)]
pub(crate) fn read_settings_json() -> Result<String, String> {
    pivan_application::pi_history::settings::read_settings_json(&NativeSettings {
        path: pi_agent_dir()?.join("settings.json"),
    })
}
#[cfg(test)]
pub(crate) fn write_settings_key(key: &str, value: &JsonValue) -> Result<(), String> {
    pivan_application::pi_history::settings::write_settings_key(
        &NativeSettings {
            path: pi_agent_dir()?.join("settings.json"),
        },
        key,
        value,
    )
}

/// App-owned global controls use Pi's proper-lockfile directory convention.
/// Never steal a lock: a busy/stale lock is a surfaced error, not overwrite authority.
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
    // Validate before creating storage or taking a lock.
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

/// Extract a human-readable label, session-start timestamp, and last-activity
/// timestamp and optional session-header ID from a pi session `.jsonl` file.
/// The label is the first user message (truncated to 120 chars).
/// `last_ts` comes from the last line's timestamp (most recent activity).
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

struct SessionMeta {
    default_label: String,
    label: String,
    created_ts: String,
    last_ts: String,
    session_id: Option<String>,
}

impl SessionMeta {
    fn new(path: &Path) -> Self {
        let default_label = path
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or("unknown")
            .to_string();
        Self {
            label: default_label.clone(),
            default_label,
            created_ts: String::new(),
            last_ts: String::new(),
            session_id: None,
        }
    }

    fn finish(mut self) -> SessionCatalogMeta {
        if self.last_ts.is_empty() {
            self.last_ts = self.created_ts.clone();
        }
        SessionCatalogMeta {
            label: self.label,
            created_ts: self.created_ts,
            last_ts: self.last_ts,
            session_id: self.session_id,
        }
    }
}

fn apply_session_meta_entry(meta: &mut SessionMeta, entry: &JsonValue) {
    if let Some(ts) = entry.get("timestamp").and_then(|v| v.as_str()) {
        if !ts.is_empty() {
            meta.last_ts = ts.to_string();
        }
    }

    match entry.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "session_info" => apply_session_info_meta(meta, entry),
        "session" => apply_session_start_meta(meta, entry),
        "message" => apply_session_message_meta(meta, entry),
        _ => {}
    }
}

fn apply_session_info_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    if let Some(name) = entry.get("name").and_then(|v| v.as_str()) {
        if !name.trim().is_empty() {
            meta.label = name.to_string();
        }
    }
}

fn apply_session_start_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    if meta.session_id.is_none() {
        meta.session_id = entry
            .get("id")
            .and_then(JsonValue::as_str)
            .filter(|id| !id.trim().is_empty())
            .map(str::to_owned);
    }
    if let Some(ts) = entry.get("timestamp").and_then(|v| v.as_str()) {
        meta.created_ts = ts.to_string();
    }
}

fn apply_session_message_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    let Some(msg) = entry.get("message") else {
        return;
    };
    if meta.label != meta.default_label || msg.get("role").and_then(|v| v.as_str()) != Some("user")
    {
        return;
    }
    let Some(content) = msg.get("content") else {
        return;
    };
    let text = message_content_label_text(content);
    let text =
        pivan_domain::pi_history::attachments::image_prompt_display_text(&text).unwrap_or(text);
    if !text.is_empty() {
        meta.label = truncate_session_label(&text);
    }
}

fn message_content_label_text(content: &JsonValue) -> String {
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| block.get("text").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
}

fn truncate_session_label(text: &str) -> String {
    let truncated: String = text.chars().take(120).collect();
    if text.len() > 120 {
        format!("{}…", truncated)
    } else {
        truncated
    }
}

struct SessionFileCandidate {
    path: PathBuf,
    modified: SystemTime,
}

/// Recursively collect session file paths without opening their JSONL contents.
/// Filesystem modification time tracks Pi's append-only session activity and lets
/// the picker bound expensive metadata parsing before reading large transcripts.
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

/// Recursively find recent `.jsonl` files under `dir` and parse metadata only
/// for the bounded picker candidate set.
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

pub(crate) fn find_session_path_by_name(name: &str) -> Result<Option<String>, String> {
    let target = name.trim();
    if target.is_empty() {
        return Ok(None);
    }
    let sessions_dir = pi_agent_dir()?.join("sessions");
    if !sessions_dir.exists() {
        return Ok(None);
    }
    let sessions = collect_sessions(&sessions_dir);
    for session in sessions {
        let label = session
            .get("label")
            .and_then(|value| value.as_str())
            .unwrap_or("");
        if label == target {
            return Ok(session
                .get("path")
                .and_then(|value| value.as_str())
                .map(|path| path.to_string()));
        }
    }
    Ok(None)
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

fn session_activity_ts(message: &JsonValue, fallback: usize) -> u64 {
    message
        .get("timestamp")
        .and_then(|v| v.as_u64())
        .unwrap_or(fallback as u64)
}

#[derive(Default)]
struct NativeHistory {
    snapshot: Option<std::sync::Arc<[u8]>>,
}
struct NativeHistoryCursor {
    path: PathBuf,
    lines: std::iter::Enumerate<std::io::Lines<Box<dyn BufRead>>>,
    snapshot: bool,
    read_cwd: Option<PathBuf>,
    current: JsonValue,
    line_number: usize,
    tool_calls: HashMap<String, (String, JsonValue)>,
    origins: HashMap<String, JsonValue>,
    pending_origins: HashSet<String>,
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
            snapshot: self.snapshot.is_some(),
            read_cwd: None,
            current: JsonValue::Null,
            line_number: 0,
            tool_calls: HashMap::new(),
            origins: HashMap::new(),
            pending_origins: HashSet::new(),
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
        if self.current["message"]["role"] == "toolResult" {
            if let Some(call) = self.current["message"]["toolCallId"].as_str() {
                self.origins.remove(call);
            }
        }
        for (line_index, line) in self.lines.by_ref() {
            let Some(val) = parse_session_activity_line(line) else {
                continue;
            };
            self.line_number = line_index + 1;
            if line_index == 0 && val["type"] == "session" {
                self.read_cwd = val["cwd"]
                    .as_str()
                    .map(PathBuf::from)
                    .filter(|p| p.is_absolute());
            }
            let id = val.get("id").and_then(|v| v.as_str()).map(str::to_string);
            if val["message"]["role"] == "assistant" {
                if let Some(blocks) = val["message"]["content"].as_array() {
                    for block in blocks {
                        if is_tool_call_block(block) {
                            let call = tool_call_block_id(block);
                            self.origins.remove(call);
                            self.pending_origins.insert(call.to_string());
                        }
                    }
                }
            }
            if val["message"]["role"] == "toolResult" {
                if let Some(call) = val["message"]["toolCallId"].as_str() {
                    self.pending_origins.remove(call);
                }
            }
            if val["type"] == "custom"
                && val["customType"] == "pivan-tool-origin"
                && val["data"]["schemaVersion"] == 1
            {
                if let Some(call) = val["data"]["toolCallId"].as_str() {
                    if let Some(origin) =
                        pivan_domain::pi_history::origin::validated_origin(&val["data"], call)
                    {
                        if self.pending_origins.contains(call) {
                            self.origins.insert(call.to_string(), origin);
                        }
                    }
                }
            }
            self.current = val;
            return Some((self.line_number, id));
        }
        None
    }
    fn project(&mut self) -> Vec<JsonValue> {
        if self.current["type"] == "custom" && self.current["customType"] == "pivan-tool-origin" {
            if self.current["data"]["schemaVersion"] == 1 {
                if let Some(origin) = self.current["data"]["toolCallId"].as_str().and_then(|id| {
                    self.pending_origins
                        .contains(id)
                        .then(|| {
                            pivan_domain::pi_history::origin::validated_origin(
                                &self.current["data"],
                                id,
                            )
                        })
                        .flatten()
                }) {
                    return vec![serde_json::json!({"type":"tool-log-origin", "origin":origin})];
                }
            }
            return Vec::new();
        }
        let mut entries = Vec::new();
        append_session_activity_entries(
            &mut entries,
            &mut self.tool_calls,
            &self.current,
            &self.path,
            self.line_number,
        );
        // Read summaries must not resolve old relative paths against today's workspace.
        for entry in &mut entries {
            if entry["type"] == "tool-result"
                && entry["toolName"]
                    .as_str()
                    .is_some_and(|name| name.eq_ignore_ascii_case("read"))
            {
                if let Some((_, input)) = entry["toolUseId"]
                    .as_str()
                    .and_then(|id| self.tool_calls.get(id))
                {
                    if let Some(path) =
                        crate::pi_protocol::input_path_at(input, self.read_cwd.as_deref())
                    {
                        entry["filePath"] = serde_json::json!(path.to_string_lossy());
                    }
                }
            }
        }
        if self.snapshot {
            // SessionManager IDs are authoritative; array offsets are not physical
            // JSONL line numbers (unflushed and imported histories included).
            for entry in &mut entries {
                if let Some(reference) = entry
                    .get_mut("hydrateRef")
                    .and_then(JsonValue::as_object_mut)
                {
                    reference.remove("lineNumber");
                }
            }
        }
        entries
    }
    fn index_tool_calls(&mut self) {
        index_session_activity_tool_calls(&mut self.tool_calls, &self.current);
    }
    fn origin_for(&mut self, call: &str) -> Option<JsonValue> {
        if let Some(origin) = self.origins.get(call) {
            return Some(origin.clone());
        }
        if self.current["message"]["role"] == "toolResult" {
            return None;
        }
        while self.advance().is_some() {
            if self.current["message"]["toolCallId"].as_str() == Some(call) {
                return None;
            }
            if self.current["message"]["content"]
                .as_array()
                .is_some_and(|blocks| {
                    blocks
                        .iter()
                        .any(|block| is_tool_call_block(block) && tool_call_block_id(block) == call)
                })
            {
                return None;
            }
            if let Some(origin) = self.origins.get(call) {
                return Some(origin.clone());
            }
        }
        None
    }
}
/// Project the transient original-entry snapshot with the ordinary history owner.
/// No session file write, retained transcript cache, model-context substitution or live effects.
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

fn index_session_activity_tool_calls(
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
) {
    let Some(message) = val.get("message") else {
        return;
    };
    if message.get("role").and_then(|v| v.as_str()) != Some("assistant") {
        return;
    }
    let Some(blocks) = message.get("content").and_then(|v| v.as_array()) else {
        return;
    };
    for block in blocks {
        if !is_tool_call_block(block) {
            continue;
        }
        let id = tool_call_block_id(block);
        if id.is_empty() {
            continue;
        }
        let name = tool_call_block_name(block);
        let input = tool_call_block_input(block);
        tool_calls.insert(id.to_string(), (name.to_string(), input));
    }
}

fn parse_session_activity_line(line: std::io::Result<String>) -> Option<JsonValue> {
    let raw = line.ok()?;
    let val: JsonValue = serde_json::from_str(&raw).ok()?;
    // Structural entries carry the current-branch parent chain and settings.
    // Retain their minimal facts for Resume; activity projection still emits only
    // the existing supported message/error/origin surfaces, never these records.
    val.is_object().then_some(val)
}

fn append_session_activity_entries(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
    session_path: &Path,
    line_number: usize,
) {
    let message = val.get("message").unwrap_or(&JsonValue::Null);
    let ts = session_activity_ts(message, line_number);
    if matches!(
        val.get("type").and_then(|v| v.as_str()),
        Some("error" | "extension_error")
    ) {
        append_session_error_activity(entries, val, ts);
        return;
    }

    match message.get("role").and_then(|v| v.as_str()).unwrap_or("") {
        "user" => append_user_activity(entries, val, message, session_path, line_number, ts),
        "assistant" => append_assistant_activity(
            entries,
            tool_calls,
            val,
            message,
            session_path,
            line_number,
            ts,
        ),
        "toolResult" | "tool_result" => append_tool_result_activity(
            entries,
            tool_calls,
            val,
            message,
            session_path,
            line_number,
            ts,
        ),
        _ => {}
    }
}

fn append_user_activity(
    entries: &mut Vec<JsonValue>,
    val: &JsonValue,
    message: &JsonValue,
    session_path: &Path,
    line_number: usize,
    ts: u64,
) {
    use sha2::{Digest, Sha256};
    let text = message_content_text(message.get("content").unwrap_or(&JsonValue::Null));
    let text =
        pivan_domain::pi_history::attachments::image_prompt_display_text(&text).unwrap_or(text);
    if !text.is_empty() {
        entries.push(serde_json::json!({
            "type": "user-input",
            "operatorKey": format!("{:x}", Sha256::digest(text.as_bytes())),
            "text": text,
            "ts": ts,
            "hydrateRef": session_activity_hydrate_ref(session_path, line_number, val["id"].as_str(), None, None),
        }));
    }
}

fn append_session_error_activity(entries: &mut Vec<JsonValue>, val: &JsonValue, ts: u64) {
    let message = error_message_from_value(val);
    if message.trim().is_empty() {
        return;
    }
    entries.push(serde_json::json!({
        "type": "status",
        "status": format!("error: {message}"),
        "ts": ts,
    }));
}

struct SessionActivityLineContext<'a> {
    val: &'a JsonValue,
    session_path: &'a Path,
    line_number: usize,
    ts: u64,
}

fn append_assistant_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
    message: &JsonValue,
    session_path: &Path,
    line_number: usize,
    ts: u64,
) {
    if let Some(error) = assistant_failure(message) {
        entries.push(
            serde_json::json!({ "type": "status", "status": format!("error: {error}"), "ts": ts }),
        );
    }
    let Some(blocks) = message.get("content").and_then(|v| v.as_array()) else {
        return;
    };
    let context = SessionActivityLineContext {
        val,
        session_path,
        line_number,
        ts,
    };
    for (block_index, block) in blocks.iter().enumerate() {
        append_assistant_activity_block(entries, tool_calls, block, block_index, &context);
    }
}

fn append_assistant_activity_block(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    match block.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "thinking" => append_assistant_text_block(
            entries,
            "thinking",
            "thinking",
            block,
            block_index,
            context,
        ),
        "text" => append_assistant_text_block(entries, "text", "text", block, block_index, context),
        raw_type if is_tool_call_type(raw_type) => {
            append_tool_call_activity(entries, tool_calls, block, block_index, context)
        }
        _ => {}
    }
}

fn session_activity_hydrate_ref(
    session_path: &Path,
    line_number: usize,
    message_id: Option<&str>,
    block_index: Option<usize>,
    tool_use_id: Option<&str>,
) -> JsonValue {
    serde_json::to_value(PiRpcActivityHydrateRef {
        session_path: session_path.to_string_lossy().to_string(),
        line_number: Some(line_number),
        message_id: message_id.map(|id| id.to_string()),
        block_index,
        tool_use_id: tool_use_id.map(|id| id.to_string()),
    })
    .unwrap_or(JsonValue::Null)
}

fn append_assistant_text_block(
    entries: &mut Vec<JsonValue>,
    entry_type: &str,
    block_key: &str,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    let delta = block_text(block, block_key);
    if delta.is_empty() {
        return;
    }
    let mut entry = serde_json::json!({
        "type": entry_type,
        "delta": delta,
        "ts": context.ts,
        "hydrateRef": session_activity_hydrate_ref(
            context.session_path,
            context.line_number,
            context.val.get("id").and_then(|v| v.as_str()),
            Some(block_index),
            None,
        ),
    });
    if entry_type == "thinking" {
        entry["complete"] = serde_json::json!(true);
    }
    entries.push(entry);
}

fn append_tool_call_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    let id = tool_call_block_id(block);
    let name = tool_call_block_name(block);
    let input = tool_call_block_input(block);
    if !id.is_empty() {
        tool_calls.insert(id.to_string(), (name.to_string(), input.clone()));
    }
    entries.push(serde_json::json!({
        "type": "tool-use",
        "id": id,
        "name": name,
        "input": input,
        "ts": context.ts,
        "hydrateRef": session_activity_hydrate_ref(
            context.session_path,
            context.line_number,
            context.val.get("id").and_then(|v| v.as_str()),
            Some(block_index),
            Some(id),
        ),
    }));
}

fn append_tool_result_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
    message: &JsonValue,
    session_path: &Path,
    line_number: usize,
    ts: u64,
) {
    let content = message_content_text(message.get("content").unwrap_or(&JsonValue::Null));
    let content = if message["isError"] == true {
        tool_failure_detail(&content)
    } else {
        content
    };
    let tool_call_id = message
        .get("toolCallId")
        .or_else(|| message.get("toolUseId"))
        .or_else(|| message.get("tool_use_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let stored_tool = tool_calls.get(tool_call_id);
    let tool_name = session_activity_tool_name(message, stored_tool);
    let file_path = stored_tool.and_then(|(_, input)| {
        if tool_name.eq_ignore_ascii_case("read") {
            crate::pi_protocol::input_path_at(input, None)
        } else {
            input_path(input)
        }
    });
    let diff_payload =
        session_activity_diff_payload(message, stored_tool, &file_path, tool_call_id, tool_name);

    let mut entry = serde_json::json!({
        "type": "tool-result",
        "toolUseId": tool_call_id,
        "toolName": tool_name,
        "content": content,
        "isError": message.get("isError").and_then(|v| v.as_bool()).unwrap_or(false),
        "ts": ts,
        "hydrateRef": session_activity_hydrate_ref(
            session_path,
            line_number,
            val.get("id").and_then(|v| v.as_str()),
            None,
            Some(tool_call_id),
        ),
    });
    if let Some(duration) = message["durationMs"]
        .as_f64()
        .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 9_007_199_254_740_991.0)
    {
        entry["durationMs"] = serde_json::json!(duration);
        entry["durationBasis"] = serde_json::json!("native-execution");
    }
    if let Some(path) = file_path {
        entry["filePath"] = serde_json::json!(path.to_string_lossy());
        if tool_name.eq_ignore_ascii_case("read")
            && message["isError"] != true
            && has_authoritative_read_text(&message["content"])
        {
            // Measure the returned projection before any frontend body compaction.
            // Empty text is exact zero; missing or multimodal content is not.
            entry["exactResultBytes"] = serde_json::json!(content.len());
        }
    }
    if let Some(payload) = diff_payload {
        entry["diffPayload"] = serde_json::to_value(payload).unwrap_or(JsonValue::Null);
    }
    entries.push(entry);
}

fn has_authoritative_read_text(content: &JsonValue) -> bool {
    content.is_string()
        || content.as_array().is_some_and(|blocks| {
            !blocks.is_empty()
                && blocks.iter().all(|block| {
                    block["type"] == "text"
                        && ["text", "content", "output"]
                            .iter()
                            .find_map(|key| block.get(key))
                            .is_some_and(JsonValue::is_string)
                })
        })
}

fn session_activity_tool_name<'a>(
    message: &'a JsonValue,
    stored_tool: Option<&'a (String, JsonValue)>,
) -> &'a str {
    message
        .get("toolName")
        .or_else(|| message.get("tool_name"))
        .or_else(|| message.get("name"))
        .and_then(|v| v.as_str())
        .or_else(|| stored_tool.map(|(name, _)| name.as_str()))
        .unwrap_or("tool")
}

pub(crate) fn session_activity_diff_payload(
    message: &JsonValue,
    stored_tool: Option<&(String, JsonValue)>,
    file_path: &Option<PathBuf>,
    tool_call_id: &str,
    tool_name: &str,
) -> Option<PiRpcDiffPayload> {
    let diff = message
        .get("details")
        .and_then(|details| details.get("diff"))
        .and_then(|value| value.as_str())?;
    stored_tool?;
    let path = file_path.as_ref()?;
    diff_payload_from_pi_tool_diff(tool_call_id, tool_name, &path.to_string_lossy(), diff).ok()
}

/// Scan .agents/commands/ for workspace slash commands (rh-* prefixed .md files).
/// Parses the first H1 heading as the command description.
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
            // Parse first H1 line as description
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
