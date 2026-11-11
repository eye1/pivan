//! Read-only persisted activity orchestration. No live emission, settlement or sync port.
use pivan_domain::pi_history::{
    bounded_session_activity_entries, hydrated_entry_matches, resumed_edit_activity_entries,
    PiRpcActivityHydrateRef,
};
use serde_json::Value;
use std::path::{Path, PathBuf};
pub mod attachments;
pub mod settings;

/// Storage/protocol cursor. Invalid/partial records are skipped while preserving physical line numbers.
/// Projection and indexing consume only the current record and prior tool metadata.
pub trait HistoryCursor {
    fn advance(&mut self) -> Option<(usize, Option<String>)>;
    fn project(&mut self) -> Vec<Value>;
    fn index_tool_calls(&mut self);
    /// Minimal original timestamp/ancestry facts, never display fallback timestamps.
    fn activity_range_entry(&self, _has_activity: bool) -> Option<Value> {
        None
    }
    fn resume_settings_entry(&self) -> Option<Value> {
        None
    }
    /// Optional additive facts following a call's stored message. Legacy cursors
    /// need no new storage/schema; native lookup consumes only the remaining file.
    fn origin_for(&mut self, _tool_call_id: &str) -> Option<Value> {
        None
    }
}
pub trait HistoryRead {
    type Cursor: HistoryCursor;
    fn open(&self, path: &Path) -> Result<Self::Cursor, String>;
}

pub fn load_session_activity(
    store: &impl HistoryRead,
    path: &Path,
    max_entries: usize,
    stop_message_id: Option<&str>,
) -> Result<Value, String> {
    let mut cursor = store.open(path)?;
    let mut entries = Vec::new();
    let mut setting_entries = Vec::new();
    let mut range_entries = Vec::new();
    let mut reached_cut = stop_message_id.is_none();
    let mut range_supported = true;
    while let Some((_, message_id)) = cursor.advance() {
        if let Some(entry) = cursor.resume_settings_entry() {
            setting_entries.push(entry);
        }
        let should_stop =
            stop_message_id.is_some_and(|id| id == message_id.as_deref().unwrap_or(""));
        let projected = cursor.project();
        // Origin companions are not wall-clock activity.
        let has_activity = projected
            .iter()
            .any(|entry| entry["type"] != "tool-log-origin");
        if let Some(fact) = cursor.activity_range_entry(has_activity) {
            range_entries.push(fact);
        } else {
            range_supported = false;
        }
        entries.extend(projected);
        if should_stop {
            reached_cut = true;
            break;
        }
    }
    let activity_range = range_supported.then(|| {
        pivan_domain::pi_history::activity_range::derive(
            &range_entries,
            stop_message_id,
            reached_cut,
        )
    });
    let entries = pivan_domain::pi_history::origin::attach_origins(entries);
    // Only compact user references outside the ordinary tail travel alongside it.
    // No eager original bodies or wider output window; explicit hydration reads one original.
    let operator_entries: Vec<Value> = if max_entries == 0 {
        Vec::new()
    } else {
        entries.iter().take(entries.len().saturating_sub(max_entries))
            .filter(|entry| entry["type"] == "user-input")
            .map(|entry| {
                let text = entry["text"].as_str().unwrap_or("");
                let preview = text.split_whitespace().collect::<Vec<_>>().join(" ");
                let detail: String = preview.chars().take(180).collect();
                serde_json::json!({"type":"compact", "originalType":"user-input", "title":"User",
                    "id":format!("saved-user:{}", entry["hydrateRef"]), "ts":entry["ts"],
                    "detail":if preview.chars().count() > 180 {format!("{detail}…")} else {detail},
                    "meta":format!("{} lines · {} chars", text.split('\n').count(), text.encode_utf16().count()),
                    "operatorKey":entry["operatorKey"], "hydrateRef":entry["hydrateRef"]})
            }).collect()
    };
    let edit_entries = if max_entries == 0 {
        Vec::new()
    } else {
        resumed_edit_activity_entries(&entries)
    };
    Ok(
        serde_json::json!({"sessionPath": path.to_string_lossy(), "entries": bounded_session_activity_entries(entries, max_entries), "editEntries": edit_entries, "operatorEntries": operator_entries, "activityRange": activity_range, "savedSettings": pivan_domain::pi_history::saved_session_settings(&setting_entries)}),
    )
}

pub fn hydrate_session_activity_entry(
    store: &impl HistoryRead,
    reference: &PiRpcActivityHydrateRef,
    original_type: &str,
) -> Result<Value, String> {
    let path = Path::new(&reference.session_path);
    let mut cursor = store.open(path)?;
    while let Some((line_number, message_id)) = cursor.advance() {
        if reference.line_number == Some(line_number)
            || reference
                .message_id
                .as_ref()
                .is_some_and(|id| message_id.as_ref() == Some(id))
        {
            // Preserve legacy output lookup behavior, but operator reads require
            // all supplied stable identity facts to agree. A stale line must not
            // silently select another saved user's text.
            if matches!(original_type, "user-input" | "initial-prompt")
                && (reference
                    .line_number
                    .is_some_and(|line| line != line_number)
                    || reference
                        .message_id
                        .as_ref()
                        .is_some_and(|id| message_id.as_ref() != Some(id)))
            {
                return Err(
                    "Saved operator reference no longer matches the message identity".into(),
                );
            }
            if let Some(mut entry) = cursor
                .project()
                .into_iter()
                .find(|entry| hydrated_entry_matches(entry, reference, original_type))
            {
                if let Some(id) = entry["id"]
                    .as_str()
                    .or_else(|| entry["toolUseId"].as_str())
                    .map(str::to_string)
                {
                    if let Some(origin) = cursor.origin_for(&id) {
                        entry["origin"] = origin;
                    }
                }
                return Ok(
                    serde_json::json!({"sessionPath": path.to_string_lossy(), "entry":entry}),
                );
            }
            return Err(format!(
                "Referenced session entry no longer contains a supported {original_type} block"
            ));
        }
        cursor.index_tool_calls();
    }
    Err("Referenced session entry was not found in the session history file".to_string())
}

/// Read-only discovery metadata; persisted identity is not the public filename-derived ID.
#[derive(Clone, Debug, Default)]
pub struct SessionCatalogMeta {
    pub label: String,
    pub created_ts: String,
    pub last_ts: String,
    pub session_id: Option<String>,
}

/// Native adapter returns candidates in descending mtime/path order; metadata is read lazily
/// only after the picker bound. Paths remain native values through filename admission.
pub trait SessionCatalog {
    fn candidates(&self) -> Vec<PathBuf>;
    fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta;
    fn cancelled(&self) -> bool {
        false
    }
}

/// Picker-only pages. Browse admits one mtime-ordered candidate window before IO;
/// search matches the whole catalog and then pages transcript-time ordered results.
pub fn session_page(
    catalog: &mut impl SessionCatalog,
    query: &str,
    offset: usize,
    page_size: usize,
) -> Result<(Vec<Value>, bool), String> {
    let query = query.trim().to_lowercase();
    let candidates = catalog.candidates();
    let mut sessions = Vec::new();
    let browse = query.is_empty();
    let has_more = browse && candidates.len() > offset.saturating_add(page_size);
    for path in candidates
        .into_iter()
        .skip(if browse { offset } else { 0 })
        .take(if browse { page_size } else { usize::MAX })
    {
        if catalog.cancelled() {
            return Err("Session search superseded".into());
        }
        let meta = catalog.read_meta(&path);
        if catalog.cancelled() {
            return Err("Session search superseded".into());
        }
        if let Some(row) = matching_session(&path, meta, &query) {
            sessions.push(row);
        }
    }
    sessions.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    let has_more = has_more || (!browse && sessions.len() > offset.saturating_add(page_size));
    Ok((
        sessions
            .into_iter()
            .skip(if browse { 0 } else { offset })
            .take(page_size)
            .map(|(_, _, row)| row)
            .collect(),
        has_more,
    ))
}

fn matching_session(
    path: &Path,
    meta: SessionCatalogMeta,
    query: &str,
) -> Option<(String, String, Value)> {
    let name = path.file_stem()?.to_str()?;
    let SessionCatalogMeta {
        label,
        created_ts,
        last_ts,
        session_id,
    } = meta;
    if !query.is_empty()
        && !label.to_lowercase().contains(query)
        && !path.to_string_lossy().to_lowercase().contains(query)
        && !session_id.is_some_and(|id| id.to_lowercase().contains(query))
    {
        return None;
    }
    let sort_key = if last_ts.is_empty() {
        created_ts
    } else {
        last_ts.clone()
    };
    let path = path.to_string_lossy().to_string();
    Some((
        sort_key.clone(),
        path.clone(),
        serde_json::json!({"id":name,"path":path,"label":label,"timestamp":last_ts,"sortKey":sort_key}),
    ))
}
pub fn collect_sessions(catalog: &mut impl SessionCatalog, limit: usize) -> Vec<Value> {
    collect_matching_sessions(catalog, limit, "")
}

/// Blank queries retain bounded recent discovery. Search evaluates every candidate;
/// matching labels/paths/session-header IDs are never silently truncated to the recent window.
pub fn search_sessions(
    catalog: &mut impl SessionCatalog,
    recent_limit: usize,
    query: &str,
) -> Vec<Value> {
    let query = query.trim().to_lowercase();
    let limit = if query.is_empty() {
        recent_limit
    } else {
        usize::MAX
    };
    collect_matching_sessions(catalog, limit, &query)
}

fn collect_matching_sessions(
    catalog: &mut impl SessionCatalog,
    limit: usize,
    query: &str,
) -> Vec<Value> {
    let mut sessions: Vec<(String, String, Value)> = catalog
        .candidates()
        .into_iter()
        .take(limit)
        .filter_map(|path| {
            // Preserve lazy filename admission for legacy callers.
            path.file_stem()?.to_str()?;
            let meta = catalog.read_meta(&path);
            matching_session(&path, meta, query)
        })
        .collect();
    sessions.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    sessions
        .into_iter()
        .map(|(_, _, session)| session)
        .collect()
}

#[cfg(test)]
mod tests;
