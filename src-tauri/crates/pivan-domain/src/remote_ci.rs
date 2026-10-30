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
    let path = message[marker_index + CONCURRENT_KANBAN_OVERWRITE_MARKER.len()..]
        .trim()
        .lines()
        .next()
        .unwrap_or("")
        .trim();

    !path.is_empty() && (path == "kanban.json" || path.ends_with("/kanban.json"))
}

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

#[cfg(test)]
mod recovered_alarm_tests {
    use super::*;
    #[test]
    fn diagnostic_projection_preserves_raw_identity_and_legacy_counts() {
        let raw: Value = serde_json::from_str(r#"{"active": 3, "failed": 2, "unavailable": 1, "items": [{
            "path": "/fixture/epics/E9999/T1460/kanban.json", "failed": 2,
            "requestDiagnostics": [
                {"requestId": "original", "category": "historical-cancellation", "reason": "proof unavailable"},
                {"requestId": "other", "category": "executable-failure"}
            ]
        }]}"#).unwrap();
        let snapshot = snapshot_from_raw(
            RemoteCiMonitorStartRequest {
                workspace_root: "/fixture".into(),
                interval_ms: None,
            },
            "2026-10-30T12:00:00Z".into(),
            raw.clone(),
        );
        assert_eq!(snapshot.state, "failed");
        assert_eq!(
            (snapshot.active, snapshot.failed, snapshot.unavailable),
            (3, 2, 1)
        );
        assert_eq!(serde_json::to_value(snapshot).unwrap()["raw"], raw);
    }
}
