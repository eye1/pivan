use chrono::{DateTime, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanGuardrail {
    pub label: String,
    pub checked: bool,
    pub status: Option<String>,
    pub group: Option<String>,
    pub evidence: Option<String>,
    pub reason: Option<String>,
    pub command: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanTransition {
    pub at: Option<String>,
    pub phase: Option<String>,
    pub from_lane: Option<String>,
    pub to_lane: Option<String>,
    pub reason: Option<String>,
    pub evidence: Option<String>,
    pub next_action: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanPullRequest {
    pub number: Option<u64>,
    pub url: Option<String>,
    pub state: Option<String>,
    pub ci: Option<String>,
    pub task_link: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRepository {
    pub name: String,
    pub base_branch: Option<String>,
    pub feature_branch: Option<String>,
    pub deploy_target: Option<String>,
    pub pull_requests: Vec<KanbanPullRequest>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanPushback {
    pub failed_check: Option<String>,
    pub observed: Option<String>,
    pub expected: Option<String>,
    pub repro: Option<String>,
    pub evidence: Option<String>,
    pub return_criteria: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanScheduler {
    pub run_state: Option<String>,
    pub run_id: Option<String>,
    pub attempt: Option<u32>,
    pub controller: Option<String>,
    pub task_path: Option<String>,
    pub version: Option<String>,
    pub pi_session: Option<String>,
    pub pi_session_name: Option<String>,
    pub pi_session_path: Option<String>,
    pub continuation_of: Option<String>,
    pub execution_model: Option<String>,
    pub session_cost_usd: Option<f64>,
    pub started: Option<String>,
    // Accept any obsolete value without exposing or serializing a task clock.
    #[serde(default, rename = "deadline", skip_serializing)]
    pub _legacy_deadline: serde::de::IgnoredAny,
    pub last_heartbeat: Option<String>,
    pub pause_requested: Option<bool>,
    pub stop_requested: Option<bool>,
    pub stop_reason: Option<String>,
    pub last_outcome: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanHitlGates {
    pub qa_manual_smoke: bool,
    pub review_pr: bool,
    #[serde(default)]
    pub deploy_release: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCiRepository {
    pub label: Option<String>,
    pub owner: String,
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCiWorkflow {
    pub name: Option<String>,
    pub path: Option<String>,
    pub id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCiCheck {
    pub name: String,
    pub status: Option<String>,
    pub conclusion: Option<String>,
    pub details_url: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCiObservation {
    pub run_id: Option<u64>,
    pub run_url: Option<String>,
    pub branch: Option<String>,
    pub head_sha: Option<String>,
    pub status: Option<String>,
    pub conclusion: Option<String>,
    pub observed_at: Option<String>,
    pub error: Option<String>,
    pub checks: Vec<KanbanRemoteCiCheck>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCiPullRequest {
    pub number: Option<u64>,
    pub url: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCiRequest {
    pub request_id: String,
    pub epic_id: String,
    pub epic_path: String,
    pub task_id: String,
    pub task_path: String,
    pub repository: KanbanRemoteCiRepository,
    pub kind: String,
    pub workflow: KanbanRemoteCiWorkflow,
    pub required_checks: Vec<String>,
    pub target_branch: Option<String>,
    pub target_ref: String,
    pub required_sha: String,
    pub pull_request: Option<KanbanRemoteCiPullRequest>,
    pub registered_at: String,
    pub state: String,
    pub last_observation: Option<KanbanRemoteCiObservation>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCiRunHistory {
    pub run_id: Option<u64>,
    pub attempt: Option<u64>,
    pub run_url: Option<String>,
    pub repository: KanbanRemoteCiRepository,
    pub workflow: KanbanRemoteCiWorkflow,
    pub branch: Option<String>,
    pub head_sha: Option<String>,
    pub status: Option<String>,
    pub conclusion: Option<String>,
    pub observed_at: String,
    pub request_ids: Vec<String>,
    pub epic_id: String,
    pub task_id: String,
    pub checks: Vec<KanbanRemoteCiCheck>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanRemoteCi {
    pub active_requests: Vec<KanbanRemoteCiRequest>,
    pub run_history: Vec<KanbanRemoteCiRunHistory>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KanbanMetadata {
    pub schema_version: u32,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_successor"
    )]
    pub successor: Option<String>,
    pub mode_type: Option<String>,
    pub autonomy_level: Option<String>,
    pub owner_session: Option<String>,
    pub last_updated: Option<String>,
    pub allowed_actions: Vec<String>,
    pub forbidden_actions: Vec<String>,
    pub time_budget: Option<String>,
    pub stop_conditions: Vec<String>,
    pub lane_persona: Option<String>,
    pub hitl_gates: Option<KanbanHitlGates>,
    pub current_lane: Option<String>,
    pub substate: Option<String>,
    pub return_count: Option<u32>,
    pub target_return_lane: Option<String>,
    pub repositories: Vec<KanbanRepository>,
    pub guardrails: Vec<KanbanGuardrail>,
    pub handoff_next_action: Option<String>,
    pub handoff_resume_prompt: Option<String>,
    pub handoff_evidence: Option<String>,
    pub transitions: Vec<KanbanTransition>,
    pub pushback: Option<KanbanPushback>,
    pub scheduler: Option<KanbanScheduler>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planning_session_cost_usd: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implementation_started_at: Option<String>,
    pub warnings: Vec<String>,
    pub historical_execution_evidence: Vec<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_ci: Option<KanbanRemoteCi>,
}

fn deserialize_successor<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    let value = String::deserialize(deserializer)?;
    if !crate::task::identity::valid_task_reference(&value) {
        return Err(serde::de::Error::custom(
            "successor must be a canonical workspace-relative task path",
        ));
    }
    Ok(Some(value))
}

impl KanbanMetadata {
    fn empty() -> Self {
        Self {
            schema_version: 1,
            successor: None,
            mode_type: None,
            autonomy_level: None,
            owner_session: None,
            last_updated: None,
            allowed_actions: Vec::new(),
            forbidden_actions: Vec::new(),
            time_budget: None,
            stop_conditions: Vec::new(),
            lane_persona: None,
            hitl_gates: None,
            current_lane: None,
            substate: None,
            return_count: None,
            target_return_lane: None,
            repositories: Vec::new(),
            guardrails: Vec::new(),
            handoff_next_action: None,
            handoff_resume_prompt: None,
            handoff_evidence: None,
            transitions: Vec::new(),
            pushback: None,
            scheduler: None,
            planning_session_cost_usd: None,
            implementation_started_at: None,
            warnings: Vec::new(),
            historical_execution_evidence: Vec::new(),
            remote_ci: None,
        }
    }

    pub fn validate_schema_v1(&self) -> Result<(), String> {
        if self.schema_version != 1 {
            return Err(format!("unsupported schemaVersion {}", self.schema_version));
        }
        if !matches!(
            self.current_lane.as_deref(),
            Some("Intake" | "Coding" | "QA" | "Review/PR" | "Integrate" | "Done" | "Cancelled")
        ) {
            return Err("currentLane is missing or invalid".to_string());
        }
        if self
            .substate
            .as_deref()
            .is_none_or(|value| value.trim().is_empty())
        {
            return Err("substate is missing or empty".to_string());
        }
        if self
            .last_updated
            .as_deref()
            .is_some_and(|value| !is_kanban_timestamp(value))
        {
            return Err("lastUpdated is not a canonical ISO-8601 timestamp".to_string());
        }
        if let Some(start) = &self.implementation_started_at {
            if !is_kanban_timestamp(start) || DateTime::parse_from_rfc3339(start).is_err() {
                return Err("implementationStartedAt is not a valid canonical instant".to_string());
            }
        }
        for repository in &self.repositories {
            if repository.name.trim().is_empty() {
                return Err("repository name is empty".to_string());
            }
            if repository
                .pull_requests
                .iter()
                .any(|pull_request| pull_request.number == Some(0))
            {
                return Err("pull-request number must be positive".to_string());
            }
        }
        if let Some(scheduler) = &self.scheduler {
            for value in [
                scheduler.started.as_deref(),
                scheduler.last_heartbeat.as_deref(),
            ]
            .into_iter()
            .flatten()
            {
                if !is_kanban_timestamp(value) {
                    return Err("scheduler timestamp is not canonical ISO-8601".to_string());
                }
            }
        }
        if let Some(remote_ci) = &self.remote_ci {
            remote_ci.validate_schema_v1()?;
        }
        Ok(())
    }
}

impl KanbanRemoteCi {
    pub fn validate_schema_v1(&self) -> Result<(), String> {
        for (index, request) in self.active_requests.iter().enumerate() {
            let path = format!("remoteCi.activeRequests[{index}]");
            require_non_empty(&request.request_id, &format!("{path}.requestId"))?;
            require_non_empty(&request.epic_id, &format!("{path}.epicId"))?;
            require_non_empty(&request.epic_path, &format!("{path}.epicPath"))?;
            require_non_empty(&request.task_id, &format!("{path}.taskId"))?;
            if !crate::task::identity::valid_task_id(&request.task_id) {
                return Err(format!(
                    "{path}.taskId: {}",
                    crate::task::identity::MIGRATION_GUIDANCE
                ));
            }
            require_non_empty(&request.task_path, &format!("{path}.taskPath"))?;
            validate_remote_ci_repository(&request.repository, &format!("{path}.repository"))?;
            if !matches!(request.kind.as_str(), "feature" | "base") {
                return Err(format!("{path}.kind is invalid"));
            }
            validate_remote_ci_workflow(&request.workflow, &format!("{path}.workflow"))?;
            require_non_empty(&request.target_ref, &format!("{path}.targetRef"))?;
            require_non_empty(&request.required_sha, &format!("{path}.requiredSha"))?;
            if !is_kanban_timestamp(&request.registered_at) {
                return Err(format!(
                    "{path}.registeredAt is not a canonical ISO-8601 timestamp"
                ));
            }
            if !matches!(
                request.state.as_str(),
                "pending" | "merge-pending" | "failed" | "unavailable"
            ) {
                return Err(format!("{path}.state is invalid"));
            }
            if request
                .pull_request
                .as_ref()
                .and_then(|pull_request| pull_request.number)
                == Some(0)
            {
                return Err(format!("{path}.pullRequest.number must be positive"));
            }
            if let Some(observation) = &request.last_observation {
                validate_remote_ci_observation(observation, &format!("{path}.lastObservation"))?;
            }
        }

        for (index, history) in self.run_history.iter().enumerate() {
            let path = format!("remoteCi.runHistory[{index}]");
            validate_remote_ci_repository(&history.repository, &format!("{path}.repository"))?;
            validate_remote_ci_workflow(&history.workflow, &format!("{path}.workflow"))?;
            if !is_kanban_timestamp(&history.observed_at) {
                return Err(format!(
                    "{path}.observedAt is not a canonical ISO-8601 timestamp"
                ));
            }
            require_non_empty(&history.epic_id, &format!("{path}.epicId"))?;
            require_non_empty(&history.task_id, &format!("{path}.taskId"))?;
            if !crate::task::identity::valid_task_id(&history.task_id) {
                return Err(format!(
                    "{path}.taskId: {}",
                    crate::task::identity::MIGRATION_GUIDANCE
                ));
            }
            validate_remote_ci_checks(&history.checks, &format!("{path}.checks"))?;
        }
        Ok(())
    }
}

fn require_non_empty(value: &str, path: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        Err(format!("{path} is empty"))
    } else {
        Ok(())
    }
}

fn validate_remote_ci_repository(
    repository: &KanbanRemoteCiRepository,
    path: &str,
) -> Result<(), String> {
    require_non_empty(&repository.owner, &format!("{path}.owner"))?;
    require_non_empty(&repository.name, &format!("{path}.name"))
}

fn validate_remote_ci_workflow(
    workflow: &KanbanRemoteCiWorkflow,
    path: &str,
) -> Result<(), String> {
    if [
        workflow.name.as_deref(),
        workflow.path.as_deref(),
        workflow.id.as_deref(),
    ]
    .into_iter()
    .flatten()
    .any(|value| !value.trim().is_empty())
    {
        Ok(())
    } else {
        Err(format!("{path} must identify a workflow"))
    }
}

fn validate_remote_ci_checks(checks: &[KanbanRemoteCiCheck], path: &str) -> Result<(), String> {
    for (index, check) in checks.iter().enumerate() {
        require_non_empty(&check.name, &format!("{path}[{index}].name"))?;
    }
    Ok(())
}

fn validate_remote_ci_observation(
    observation: &KanbanRemoteCiObservation,
    path: &str,
) -> Result<(), String> {
    if observation
        .observed_at
        .as_deref()
        .is_some_and(|value| !is_kanban_timestamp(value))
    {
        return Err(format!(
            "{path}.observedAt is not a canonical ISO-8601 timestamp"
        ));
    }
    validate_remote_ci_checks(&observation.checks, &format!("{path}.checks"))
}

fn is_kanban_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    let structural = matches!(bytes.len(), 20 | 25)
        && matches!(bytes.get(4), Some(b'-'))
        && matches!(bytes.get(7), Some(b'-'))
        && matches!(bytes.get(10), Some(b'T'))
        && matches!(bytes.get(13), Some(b':'))
        && matches!(bytes.get(16), Some(b':'))
        && (matches!(bytes.get(19), Some(b'Z'))
            || (matches!(bytes.get(19), Some(b'+' | b'-')) && matches!(bytes.get(22), Some(b':'))));
    structural && DateTime::parse_from_rfc3339(value).is_ok()
}

pub fn parse_task_created_by(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let (label, value) = parse_field_line(line.trim())?;
        if label == "created by" && !value.is_empty() {
            Some(value)
        } else {
            None
        }
    })
}

pub fn parse_task_created_date(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let (label, value) = parse_field_line(line.trim())?;
        if !matches!(label.as_str(), "created" | "created at" | "created date") {
            return None;
        }
        normalize_task_created_date(&value)
    })
}

fn normalize_task_created_date(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(timestamp) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(timestamp.to_rfc3339());
    }
    NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
        .ok()
        .map(|date| date.format("%Y-%m-%d").to_string())
}

pub fn parse_task_creation_state_marker(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let (label, value) = parse_field_line(line.trim())?;
        if label != "task creation state" && label != "creation state" {
            return None;
        }
        let normalized = normalize_label(&value);
        if matches!(normalized.as_str(), "finalized" | "final" | "ready") {
            Some("finalized".to_string())
        } else {
            Some("creating".to_string())
        }
    })
}

pub fn looks_like_remote_published_stub(checklist_content: &str, plan_content: &str) -> bool {
    let checklist = checklist_content.to_lowercase();
    let plan = plan_content.to_lowercase();
    checklist.contains("remote-published stub for")
        || checklist.contains("created by `scripts/rh-create-task-stub.py`")
        || checklist.contains("created by scripts/rh-create-task-stub.py")
        || plan.contains("## stub notice")
        || plan.contains("this is a remote-published pivan task stub")
        || plan.contains("this is a remote-published repohub task stub")
}

pub fn is_successful_done_status(status_text: Option<&str>) -> bool {
    status_text
        .map(str::trim_start)
        .is_some_and(|value| value.starts_with('✅'))
}

pub fn latest_kanban_done_transition_at(kanban: Option<&KanbanMetadata>) -> Option<String> {
    latest_done_transition_at(
        kanban?
            .transitions
            .iter()
            .map(|transition| (transition.to_lane.as_deref(), transition.at.as_deref())),
    )
}

fn latest_done_transition_at<'a>(
    transitions: impl Iterator<Item = (Option<&'a str>, Option<&'a str>)>,
) -> Option<String> {
    let latest = transitions
        .filter(|(lane, _)| lane.is_some_and(|lane| lane.trim() == "Done"))
        .filter_map(|(_, at)| at.and_then(|at| DateTime::parse_from_rfc3339(at.trim()).ok()))
        .max()?;
    Some(latest.to_rfc3339())
}

fn parse_trace_heading_completed_at(line: &str) -> Option<NaiveDateTime> {
    let rest = line.trim().strip_prefix("### ")?;
    let (timestamp, label) = rest.split_once(" — ")?;
    if label.trim().is_empty() {
        return None;
    }
    NaiveDateTime::parse_from_str(timestamp.trim(), "%Y-%m-%d %H:%M").ok()
}

fn github_repository_name(url: &str) -> Option<&str> {
    let path = url.strip_prefix("https://github.com/")?;
    let mut parts = path.split('/');
    parts.next()?;
    parts.next()
}

fn find_pr_reference(content: &str) -> Option<String> {
    for line in content.lines() {
        if let Some(value) = line
            .split_whitespace()
            .find(|part| part.contains("/pull/") && part.starts_with("http"))
        {
            return Some(value.trim_end_matches([')', ',', '.']).to_string());
        }
        let lower = line.to_lowercase();
        if lower.trim_start().starts_with("pr:") || lower.contains(" pr #") {
            if let Some(number) = extract_pr_number(line) {
                return Some(format!("#{number}"));
            }
        }
    }
    None
}

fn extract_pr_number(value: &str) -> Option<String> {
    if let Some((_, rest)) = value.split_once("/pull/") {
        let digits: String = rest.chars().take_while(|ch| ch.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return Some(digits);
        }
    }
    if let Some((_, rest)) = value.split_once('#') {
        let digits: String = rest.chars().take_while(|ch| ch.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return Some(digits);
        }
    }
    None
}

fn parse_field_line(line: &str) -> Option<(String, String)> {
    let rest = line.strip_prefix("**")?;
    let (label, value) = rest.split_once(":**")?;
    Some((normalize_label(label), value.trim().to_string()))
}

fn normalize_label(value: &str) -> String {
    value.trim().to_lowercase()
}

pub fn parse_task_status(content: &str) -> (Option<String>, Option<String>, Option<u8>) {
    let status_text = super::progress::visible_lines(content)
        .into_iter()
        .find_map(|line| {
            line.strip_prefix("**Status:** ")
                .or_else(|| line.strip_prefix("## Status: "))
                .map(|value| value.trim().to_string())
        });

    let percent = super::progress::derived_progress_percent(content, status_text.as_deref());
    (status_text, Some(format!("{percent}%")), Some(percent))
}

/// Display-only DTO. It has no executable metadata, worker or evidence fields.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricalKanban {
    pub kind: &'static str,
    pub schema_version: u32,
    pub repositories: Vec<KanbanRepository>,
}

/// Statistical facts only: never executable metadata or lifecycle authority.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricalExecutionTiming {
    pub schema_version: u32,
    pub implementation_started_at: Option<String>,
    pub completed_at: Option<String>,
}

/// Analytics intentionally admits a retained running claim, unlike display admission.
/// Actual ownership, Stop/Pause and contradictory terminal claims still exclude it.
pub fn parse_historical_execution_timing(
    content: &str,
    status: Option<&str>,
    has_lock: bool,
) -> Option<HistoricalExecutionTiming> {
    if status != Some("✅ Done") || has_lock {
        return None;
    }
    let value: serde_json::Value = serde_json::from_str(content).ok()?;
    let schema_version = match value.get("schemaVersion")?.as_u64()? {
        2 => 2,
        3 => 3,
        _ => return None,
    };
    if value.get("currentLane")?.as_str()? != "Done"
        || value.get("substate")?.as_str()? != "Complete"
        || !value
            .get("ownerSession")
            .is_none_or(serde_json::Value::is_null)
    {
        return None;
    }
    if let Some(scheduler) = value.get("scheduler").filter(|v| !v.is_null()) {
        if !scheduler.is_object()
            || !matches!(
                scheduler.get("runState")?.as_str()?,
                "succeeded" | "running"
            )
        {
            return None;
        }
        for field in ["pauseRequested", "stopRequested"] {
            if !scheduler
                .get(field)
                .is_none_or(|v| v.is_null() || v == false)
            {
                return None;
            }
        }
    }
    let implementation_started_at = value
        .get("implementationStartedAt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|v| DateTime::parse_from_rfc3339(v).is_ok())
        .map(str::to_string);
    let completed_at = latest_done_transition_at(
        value
            .get("transitions")
            .and_then(|v| v.as_array())
            .into_iter()
            .flatten()
            .map(|transition| {
                (
                    transition.get("toLane").and_then(|v| v.as_str()),
                    transition.get("at").and_then(|v| v.as_str()),
                )
            }),
    );
    Some(HistoricalExecutionTiming {
        schema_version,
        implementation_started_at,
        completed_at,
    })
}

fn historical_text(value: &serde_json::Value, key: &str) -> Option<String> {
    let text = value.get(key)?.as_str()?;
    (!text.trim().is_empty() && text.len() <= 512 && !text.chars().any(char::is_control))
        .then(|| text.to_string())
}

fn historical_pr_url(value: &serde_json::Value) -> Option<String> {
    let url = historical_text(value, "url")?;
    let parts: Vec<_> = url
        .strip_prefix("https://github.com/")?
        .split('/')
        .collect();
    if parts.len() != 4 || parts[2] != "pull" {
        return None;
    }
    let valid_name = |name: &str| {
        !name.is_empty()
            && name != "."
            && name != ".."
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    (valid_name(parts[0])
        && valid_name(parts[1])
        && parts[3].chars().all(|c| c.is_ascii_digit())
        && parts[3]
            .parse::<u64>()
            .is_ok_and(|number| number > 0 && number <= 9_007_199_254_740_991))
    .then_some(url)
}

/// Terminal presentation admission is independent of strict v1 decoding.
/// A retained running/blocked claim is ambiguous, not proof of a stale worker.
pub fn parse_historical_kanban(
    content: &str,
    status: Option<&str>,
    has_lock: bool,
) -> Option<HistoricalKanban> {
    if status != Some("✅ Done") || has_lock {
        return None;
    }
    let value: serde_json::Value = serde_json::from_str(content).ok()?;
    let schema_version = match value.get("schemaVersion")?.as_u64()? {
        2 => 2,
        3 => 3,
        _ => return None,
    };
    if value.get("currentLane")?.as_str()? != "Done"
        || value.get("substate")?.as_str()? != "Complete"
        || !value
            .get("ownerSession")
            .is_none_or(serde_json::Value::is_null)
    {
        return None;
    }
    if let Some(scheduler) = value.get("scheduler").filter(|v| !v.is_null()) {
        if !scheduler.is_object() || scheduler.get("runState")?.as_str()? != "succeeded" {
            return None;
        }
        for field in ["pauseRequested", "stopRequested"] {
            if !scheduler
                .get(field)
                .is_none_or(|v| v.is_null() || v == false)
            {
                return None;
            }
        }
    }
    let repositories = value
        .get("repositories")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .take(32)
        .filter_map(|repo| {
            let name = historical_text(repo, "name")?;
            let pull_requests = repo
                .get("pullRequests")
                .and_then(|v| v.as_array())
                .into_iter()
                .flatten()
                .take(64)
                .filter_map(|pr| {
                    let url = historical_pr_url(pr);
                    let number = pr
                        .get("number")
                        .and_then(|v| v.as_u64())
                        .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991);
                    (url.is_some() || number.is_some()).then(|| KanbanPullRequest {
                        number,
                        url,
                        state: historical_text(pr, "state"),
                        ci: historical_text(pr, "ci"),
                        task_link: historical_text(pr, "taskLink"),
                    })
                })
                .collect();
            Some(KanbanRepository {
                name,
                base_branch: historical_text(repo, "baseBranch"),
                feature_branch: historical_text(repo, "featureBranch"),
                deploy_target: None,
                pull_requests,
            })
        })
        .collect();
    Some(HistoricalKanban {
        kind: "completed-read-only",
        schema_version,
        repositories,
    })
}

pub fn parse_kanban_metadata(content: &str) -> KanbanMetadata {
    let metadata: KanbanMetadata = match serde_json::from_str::<KanbanMetadata>(content) {
        Ok(metadata) => match metadata.validate_schema_v1() {
            Ok(()) => metadata,
            Err(error) => {
                let mut invalid = KanbanMetadata::empty();
                invalid.warnings.push(format!(
                    "Invalid schemaVersion 1 kanban.json: {error}; run pivan-harness kanban-json-validate"
                ));
                invalid
            }
        },
        Err(error) => {
            let mut metadata = KanbanMetadata::empty();
            metadata.warnings.push(format!(
                "Could not parse schemaVersion 1 kanban.json: {error}"
            ));
            metadata
        }
    };
    metadata
}

pub fn latest_trace_heading_completed_at(content: &str) -> Option<String> {
    let latest = content
        .lines()
        .filter_map(parse_trace_heading_completed_at)
        .max()?;
    Some(latest.format("%Y-%m-%dT%H:%M:00").to_string())
}

pub fn apply_checklist_pr_fallback(
    content: &str,
    checklist_path: &str,
    metadata: &mut KanbanMetadata,
) {
    if metadata
        .repositories
        .iter()
        .any(|repository| !repository.pull_requests.is_empty())
    {
        return;
    }
    let Some(pr_value) = find_pr_reference(content) else {
        return;
    };
    let number = extract_pr_number(&pr_value).and_then(|value| value.parse::<u64>().ok());
    let url = pr_value
        .starts_with("https://github.com/")
        .then_some(pr_value.clone());
    let repository_index = url
        .as_deref()
        .and_then(github_repository_name)
        .and_then(|name| {
            metadata.repositories.iter().position(|repository| {
                repository.name == name || repository.name.ends_with(&format!("/{name}"))
            })
        })
        .or_else(|| (metadata.repositories.len() == 1).then_some(0));
    let Some(repository_index) = repository_index else {
        metadata.warnings.push(format!(
            "Checklist PR fallback could not identify one repository for {pr_value}"
        ));
        return;
    };
    metadata.repositories[repository_index]
        .pull_requests
        .push(KanbanPullRequest {
            number,
            url,
            state: None,
            ci: None,
            task_link: Some(checklist_path.to_string()),
        });
}

fn clean_task_excerpt_line(line: &str) -> Option<String> {
    let mut cleaned = line.trim();
    if cleaned.is_empty() || cleaned.starts_with("← ") || cleaned.starts_with('→') {
        return None;
    }
    cleaned = cleaned.trim_start_matches(['-', '*', ' ']).trim();
    if cleaned.starts_with("[ ]") || cleaned.starts_with("[x]") || cleaned.starts_with("[X]") {
        cleaned = cleaned[3..].trim();
    }
    cleaned = cleaned
        .trim_start_matches(|ch: char| ch.is_ascii_digit() || ['.', ')'].contains(&ch))
        .trim();
    let cleaned = cleaned
        .replace('`', "")
        .replace("**", "")
        .replace("__", "")
        .trim()
        .to_string();
    if cleaned.is_empty() || cleaned.starts_with('#') {
        None
    } else {
        Some(cleaned)
    }
}

pub fn extract_markdown_section(content: &str, heading: &str) -> Option<String> {
    let target = format!("## {}", heading);
    let mut in_section = false;
    let mut lines = Vec::new();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed == target {
            in_section = true;
            continue;
        }
        if in_section && trimmed.starts_with("## ") {
            break;
        }
        if in_section {
            lines.push(line);
        }
    }

    let mut excerpt_parts = Vec::new();
    for line in lines {
        if let Some(cleaned) = clean_task_excerpt_line(line) {
            excerpt_parts.push(cleaned);
            if excerpt_parts.join(" ").chars().count() >= 220 {
                break;
            }
        } else if !excerpt_parts.is_empty() {
            break;
        }
    }

    let excerpt = excerpt_parts.join(" ");
    if excerpt.is_empty() {
        None
    } else {
        Some(trim_excerpt(&excerpt, 220))
    }
}

fn trim_excerpt(value: &str, max_chars: usize) -> String {
    let mut output: String = value.chars().take(max_chars).collect();
    if value.chars().count() > max_chars {
        output = output
            .trim_end_matches(|ch: char| ch.is_whitespace() || ch == ',' || ch == ';')
            .to_string();
        output.push('…');
    }
    output
}

pub fn split_prefixed_name(name: &str, delimiter: char) -> (String, String) {
    match name.split_once(delimiter) {
        Some((prefix, rest)) => (prefix.to_string(), rest.to_string()),
        None => (name.to_string(), String::new()),
    }
}

pub fn parse_epic_status(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        line.strip_prefix("**Status:**")
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    })
}
