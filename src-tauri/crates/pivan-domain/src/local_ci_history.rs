use serde::{Deserialize, Serialize};
pub const LOCAL_CI_HISTORY_SCHEMA_VERSION: u8 = 1;
pub const MAX_DIAGNOSTIC_CHARS: usize = 4_000;
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LocalCiHistoryCategory {
    ActionableFailure,
    ActiveTaskLockWarning,
    ActiveSchemaDriftWarning,
    GeneratedProgressDrift,
    LocalCheckRuntimeSkew,
    IgnoredScratchKanban,
    RepairedGeneratedProgress,
    SchedulerUnavailable,
    HistoryIntegrity,
    Recovery,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalCiHistoryClassification {
    pub category: LocalCiHistoryCategory,
    pub signature: String,
}

impl LocalCiHistoryClassification {
    fn new(category: LocalCiHistoryCategory, signature: impl Into<String>) -> Self {
        Self {
            category,
            signature: signature.into(),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCiHistoryErrorRequest {
    pub workspace_root: String,
    pub monitor_stage: String,
    pub summary: String,
    pub error: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCiHistoryCheck {
    pub name: String,
    pub status: Option<String>,
    pub conclusion: Option<String>,
}

#[derive(Clone, Debug)]
pub struct LocalCiHistoryObservation {
    pub workspace_root: String,
    pub timestamp: String,
    pub monitor_stage: String,
    pub state: String,
    pub summary: String,
    pub failing_checks: Vec<LocalCiHistoryCheck>,
    pub diagnostic: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCiHistoryEvent {
    pub schema_version: u8,
    pub event_id: String,
    pub timestamp: String,
    pub event_kind: String,
    pub app_session_id: String,
    pub workspace_identity: String,
    pub source: String,
    pub monitor_stage: String,
    pub state: String,
    pub summary: String,
    pub failing_checks: Vec<LocalCiHistoryCheck>,
    pub diagnostic: Option<String>,
}

pub fn bounded_diagnostic(value: &str) -> String {
    if value.chars().count() <= MAX_DIAGNOSTIC_CHARS {
        return value.to_string();
    }
    const PREFIX: &str = "… diagnostic truncated …\n";
    let keep = MAX_DIAGNOSTIC_CHARS.saturating_sub(PREFIX.chars().count());
    let tail = value
        .chars()
        .rev()
        .take(keep)
        .collect::<String>()
        .chars()
        .rev()
        .collect::<String>();
    format!("{PREFIX}{tail}")
}

pub fn classify_history_line(line: &str) -> LocalCiHistoryClassification {
    let mut events = serde_json::Deserializer::from_str(line).into_iter::<LocalCiHistoryEvent>();
    let Some(first) = events.next() else {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::HistoryIntegrity,
            "empty-line",
        );
    };
    let Ok(event) = first else {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::HistoryIntegrity,
            "malformed-jsonl-record",
        );
    };
    if events.next().is_some() {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::HistoryIntegrity,
            "concatenated-jsonl-records",
        );
    }
    classify_history_event(&event)
}

fn classify_history_event(event: &LocalCiHistoryEvent) -> LocalCiHistoryClassification {
    if event.event_kind == "recovery" || event.state == "passed" {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::Recovery,
            "local-check-passed",
        );
    }
    let diagnostic = event.diagnostic.as_deref().unwrap_or("");
    let lower = diagnostic.to_ascii_lowercase();
    if event.monitor_stage == "scheduler-request" && lower.contains("scheduler is not running") {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::SchedulerUnavailable,
            "scheduler-request-unavailable",
        );
    }
    if lower.contains("kanban.json")
        && (lower.contains("/tmp/")
            || lower.contains("tmp/smoke-workspace")
            || lower.contains(&format!("{}/", crate::workspace::WORKSPACE_SCRATCH_DIR)))
    {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::IgnoredScratchKanban,
            "scratch-kanban-schema-drift",
        );
    }
    if lower.contains("fix progress_mismatch")
        || lower.contains("repairing generated progress")
        || lower.contains("generated progress repair completed")
    {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::RepairedGeneratedProgress,
            "generated-progress-repaired",
        );
    }
    if lower.contains("progress_mismatch") || lower.contains("status_mismatch") {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::GeneratedProgressDrift,
            "generated-progress-drift",
        );
    }
    if lower.contains("active-task-lock-warning") {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::ActiveTaskLockWarning,
            "active-task-lock-warning",
        );
    }
    if (lower.contains("unrecognized arguments") || lower.contains("unknown option"))
        && lower.contains("local-check-noise-policy")
    {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::LocalCheckRuntimeSkew,
            "local-check-runtime-skew",
        );
    }
    if lower.contains("local-check active")
        && lower.contains("warning-only")
        && lower.contains("terminal validation remains strict")
        && (lower.contains("repositories[") || lower.contains("pullrequests["))
    {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::ActiveSchemaDriftWarning,
            if lower.contains("structured ci metadata") {
                "active-pr-ci-structured-metadata"
            } else {
                "active-kanban-warning-only-metadata"
            },
        );
    }
    if lower.contains("schema drift")
        && lower.contains("repositories[")
        && (lower.contains("worktree") || lower.contains("worktreepath"))
    {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::ActiveSchemaDriftWarning,
            "active-repository-worktree-field-drift",
        );
    }
    if lower.contains("lastupdated") && lower.contains("kanban.json") {
        return LocalCiHistoryClassification::new(
            LocalCiHistoryCategory::ActiveSchemaDriftWarning,
            "active-last-updated-drift",
        );
    }
    LocalCiHistoryClassification::new(
        LocalCiHistoryCategory::ActionableFailure,
        "local-check-failure",
    )
}
