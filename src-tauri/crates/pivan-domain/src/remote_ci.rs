//! Remote evidence projection, not merge authorization.
use serde::{Deserialize, Serialize};
use serde_json::Value;
const CONCURRENT_KANBAN_OVERWRITE_MARKER: &str =
    "refusing to overwrite concurrently changed kanban.json:";
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCiMonitorStartRequest {
    pub workspace_root: String,
    pub interval_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCiMonitorSnapshot {
    pub checked_at: String,
    pub workspace_root: String,
    pub state: String,
    pub summary: String,
    pub active: u64,
    pub resolved: u64,
    pub failed: u64,
    pub unavailable: u64,
    pub merge_pending: u64,
    pub changed_tasks: u64,
    pub raw: Value,
    pub error: Option<String>,
}

#[derive(Debug)]
pub enum RemoteCiMonitorObservation {
    Snapshot(RemoteCiMonitorSnapshot),
    SuppressedTransient {
        checked_at: String,
        workspace_root: String,
        error: String,
    },
}

pub fn unavailable_snapshot(
    workspace_root: String,
    checked_at: String,
    error: String,
) -> RemoteCiMonitorSnapshot {
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root,
        state: "unavailable".to_string(),
        summary: "Remote CI observation unavailable".to_string(),
        active: 0,
        resolved: 0,
        failed: 0,
        unavailable: 1,
        merge_pending: 0,
        changed_tasks: 0,
        raw: Value::Null,
        error: Some(error),
    }
}

pub fn value_u64(raw: &Value, key: &str) -> u64 {
    raw.get(key).and_then(Value::as_u64).unwrap_or(0)
}

pub fn is_exact_concurrent_kanban_overwrite_error(message: &str) -> bool {
    let Some(marker_index) = message.find(CONCURRENT_KANBAN_OVERWRITE_MARKER) else {
        return false;
    };
    let detail = message[marker_index + CONCURRENT_KANBAN_OVERWRITE_MARKER.len()..]
        .lines()
        .next()
        .unwrap_or("")
        .trim();

    // The writer wraps safety refusals with the same marker. Only the exact
    // stale-byte reason, naming the same path, is safe to retry quietly.
    if let Some((path, reason)) = detail.split_once(": Task state changed since read: ") {
        return is_kanban_path(path)
            && reason.strip_suffix("; reread before retrying") == Some(path);
    }

    // Retain legacy bare paths, not enriched unknown refusals that happen to
    // end in another Kanban path (for example redirected-state errors).
    is_kanban_path(detail) && !detail.contains("kanban.json:")
}

fn is_kanban_path(path: &str) -> bool {
    path == "kanban.json" || path.ends_with("/kanban.json")
}

#[cfg(test)]
mod tests;

pub fn snapshot_from_raw(
    request: RemoteCiMonitorStartRequest,
    checked_at: String,
    raw: Value,
) -> RemoteCiMonitorSnapshot {
    let active = value_u64(&raw, "active");
    let resolved = value_u64(&raw, "resolved");
    let failed = value_u64(&raw, "failed");
    let unavailable = value_u64(&raw, "unavailable");
    let merge_pending = value_u64(&raw, "mergePending");
    let changed_tasks = value_u64(&raw, "changed");
    let state = if failed > 0 {
        "failed"
    } else if unavailable > 0 {
        "unavailable"
    } else if merge_pending > 0 {
        "merge-pending"
    } else if active > 0 {
        "pending"
    } else {
        "passed"
    };
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root: request.workspace_root,
        state: state.to_string(),
        summary: format!(
            "Remote CI hygiene: {active} active, {resolved} resolved, {failed} failed, {unavailable} unavailable, {merge_pending} runner merge pending"
        ),
        active,
        resolved,
        failed,
        unavailable,
        merge_pending,
        changed_tasks,
        raw,
        error: None,
    }
}
