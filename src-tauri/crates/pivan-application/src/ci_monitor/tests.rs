use super::*;
use pivan_domain::ci_monitor::parse_pr_ci_status;
use pivan_domain::local_ci_history::{LocalCiHistoryErrorRequest, LocalCiHistoryObservation};

struct Check {
    directory: bool,
    error: Option<String>,
    calls: Vec<String>,
}
impl LocalCheck for Check {
    fn timestamp(&mut self) -> String {
        self.calls.push("clock".into());
        "fixture-time".into()
    }
    fn workspace_directory(&mut self, path: &Path) -> bool {
        assert_eq!(path, Path::new("/fixture"));
        self.calls.push("directory".into());
        self.directory
    }
    fn check_and_repair(&mut self, _: &Path) -> Result<(), String> {
        self.calls.push("repair".into());
        self.error.clone().map_or(Ok(()), Err)
    }
}
impl Monitor for Check {
    fn query_pr(&mut self, candidate: &CiMonitorTaskCandidate) -> Result<PrCiStatus, String> {
        self.calls.push(candidate.pr_ref.clone());
        if candidate.pr_ref == "missing" {
            Err("unavailable GitHub".into())
        } else {
            parse_pr_ci_status(r#"{"statusCheckRollup":[]}"#, "pr-time".into())
        }
    }
}
fn request() -> CiMonitorStartRequest {
    CiMonitorStartRequest {
        workspace_root: " /fixture ".into(),
        tracked_pr_tasks: vec![],
        interval_ms: None,
    }
}
#[test]
fn unavailable_workspace_never_repairs_and_clock_is_explicit() {
    let mut effects = Check {
        directory: false,
        error: None,
        calls: vec![],
    };
    let result = query_snapshot(request(), &mut effects);
    assert_eq!(result.workspace_health.state, "unavailable");
    assert_eq!(
        result.workspace_health.monitor_stage,
        "workspace-prerequisite"
    );
    assert_eq!(result.checked_at, "fixture-time");
    assert_eq!(effects.calls, ["clock", "directory", "clock"]);
    assert_eq!(result.workspace_root, " /fixture ");
}
#[test]
fn pr_unavailability_and_unknown_checks_do_not_skip_local_repair() {
    let mut request = request();
    request.tracked_pr_tasks = ["missing", "empty"]
        .into_iter()
        .map(|pr_ref| CiMonitorTaskCandidate {
            task_path: "task".into(),
            pr_ref: pr_ref.into(),
            repo_path: None,
        })
        .collect();
    let mut effects = Check {
        directory: true,
        error: Some("Failed to start fixture".into()),
        calls: vec![],
    };
    let result = query_snapshot(request, &mut effects);
    assert_eq!(result.pr_records[0].state, "unavailable");
    assert_eq!(result.pr_records[1].state, "unknown");
    assert_eq!(result.workspace_health.state, "failed");
    assert_eq!(result.workspace_health.monitor_stage, "runner-launch");
    assert_eq!(
        effects.calls,
        [
            "missing",
            "clock",
            "empty",
            "clock",
            "directory",
            "repair",
            "clock"
        ]
    );
    let wire = serde_json::to_value(&result).unwrap();
    assert!(wire["workspaceHealth"].get("monitorStage").is_none());
    assert!(wire["workspaceHealth"]["runUrl"].is_null());
}
#[derive(Default)]
struct Delivery {
    cancelled: bool,
    fail_emit: bool,
    events: Vec<String>,
}
impl SnapshotDelivery for Delivery {
    fn cancelled(&self) -> bool {
        self.cancelled
    }
    fn record(&mut self, observation: &LocalCiHistoryObservation) {
        self.events.push(observation.state.clone());
    }
    fn emit(&mut self, _: CiMonitorSnapshot) -> Result<(), String> {
        self.events.push("emit".into());
        if self.fail_emit {
            Err("closed".into())
        } else {
            Ok(())
        }
    }
    fn record_error(&mut self, request: LocalCiHistoryErrorRequest) {
        assert_eq!(request.error, "closed");
        self.events.push(request.monitor_stage);
    }
}
#[test]
fn stale_publication_writes_neither_history_nor_event() {
    let mut effects = Check {
        directory: true,
        error: None,
        calls: vec![],
    };
    let mut delivery = Delivery {
        cancelled: true,
        ..Delivery::default()
    };
    publish_snapshot(
        "/fixture",
        query_snapshot(request(), &mut effects),
        &mut delivery,
    );
    assert!(delivery.events.is_empty());
}
#[test]
fn history_precedes_event_and_emit_failure_is_only_diagnostic() {
    let mut effects = Check {
        directory: true,
        error: Some("validation failed".into()),
        calls: vec![],
    };
    let mut delivery = Delivery {
        fail_emit: true,
        ..Delivery::default()
    };
    publish_snapshot(
        "/fixture",
        query_snapshot(request(), &mut effects),
        &mut delivery,
    );
    assert_eq!(delivery.events, ["failed", "emit", "snapshot-emit"]);
}
