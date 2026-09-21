use chrono::{DateTime, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanGuardrail {
    label: String,
    checked: bool,
    status: Option<String>,
    group: Option<String>,
    evidence: Option<String>,
    reason: Option<String>,
    command: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanTransition {
    at: Option<String>,
    phase: Option<String>,
    from_lane: Option<String>,
    to_lane: Option<String>,
    reason: Option<String>,
    evidence: Option<String>,
    next_action: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanPullRequest {
    number: Option<u64>,
    url: Option<String>,
    state: Option<String>,
    ci: Option<String>,
    task_link: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRepository {
    name: String,
    base_branch: Option<String>,
    feature_branch: Option<String>,
    deploy_target: Option<String>,
    pull_requests: Vec<KanbanPullRequest>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanPushback {
    failed_check: Option<String>,
    observed: Option<String>,
    expected: Option<String>,
    repro: Option<String>,
    evidence: Option<String>,
    return_criteria: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanScheduler {
    run_state: Option<String>,
    run_id: Option<String>,
    attempt: Option<u32>,
    controller: Option<String>,
    task_path: Option<String>,
    version: Option<String>,
    pi_session: Option<String>,
    pi_session_name: Option<String>,
    pi_session_path: Option<String>,
    continuation_of: Option<String>,
    execution_model: Option<String>,
    session_cost_usd: Option<f64>,
    started: Option<String>,
    // Accept any obsolete value without exposing or serializing a task clock.
    #[serde(default, rename = "deadline", skip_serializing)]
    _legacy_deadline: serde::de::IgnoredAny,
    last_heartbeat: Option<String>,
    pause_requested: Option<bool>,
    stop_requested: Option<bool>,
    stop_reason: Option<String>,
    last_outcome: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanHitlGates {
    qa_manual_smoke: bool,
    review_pr: bool,
    #[serde(default)]
    deploy_release: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCiRepository {
    label: Option<String>,
    owner: String,
    name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCiWorkflow {
    name: Option<String>,
    path: Option<String>,
    id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCiCheck {
    name: String,
    status: Option<String>,
    conclusion: Option<String>,
    details_url: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCiObservation {
    run_id: Option<u64>,
    run_url: Option<String>,
    branch: Option<String>,
    head_sha: Option<String>,
    status: Option<String>,
    conclusion: Option<String>,
    observed_at: Option<String>,
    error: Option<String>,
    checks: Vec<KanbanRemoteCiCheck>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCiPullRequest {
    number: Option<u64>,
    url: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCiRequest {
    request_id: String,
    epic_id: String,
    epic_path: String,
    task_id: String,
    task_path: String,
    repository: KanbanRemoteCiRepository,
    kind: String,
    workflow: KanbanRemoteCiWorkflow,
    required_checks: Vec<String>,
    target_branch: Option<String>,
    target_ref: String,
    required_sha: String,
    pull_request: Option<KanbanRemoteCiPullRequest>,
    registered_at: String,
    state: String,
    last_observation: Option<KanbanRemoteCiObservation>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCiRunHistory {
    run_id: Option<u64>,
    attempt: Option<u64>,
    run_url: Option<String>,
    repository: KanbanRemoteCiRepository,
    workflow: KanbanRemoteCiWorkflow,
    branch: Option<String>,
    head_sha: Option<String>,
    status: Option<String>,
    conclusion: Option<String>,
    observed_at: String,
    request_ids: Vec<String>,
    epic_id: String,
    task_id: String,
    checks: Vec<KanbanRemoteCiCheck>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanRemoteCi {
    active_requests: Vec<KanbanRemoteCiRequest>,
    run_history: Vec<KanbanRemoteCiRunHistory>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KanbanMetadata {
    schema_version: u32,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_successor"
    )]
    successor: Option<String>,
    mode_type: Option<String>,
    autonomy_level: Option<String>,
    owner_session: Option<String>,
    last_updated: Option<String>,
    allowed_actions: Vec<String>,
    forbidden_actions: Vec<String>,
    time_budget: Option<String>,
    stop_conditions: Vec<String>,
    lane_persona: Option<String>,
    hitl_gates: Option<KanbanHitlGates>,
    current_lane: Option<String>,
    substate: Option<String>,
    return_count: Option<u32>,
    target_return_lane: Option<String>,
    repositories: Vec<KanbanRepository>,
    guardrails: Vec<KanbanGuardrail>,
    handoff_next_action: Option<String>,
    handoff_resume_prompt: Option<String>,
    handoff_evidence: Option<String>,
    transitions: Vec<KanbanTransition>,
    pushback: Option<KanbanPushback>,
    scheduler: Option<KanbanScheduler>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    planning_session_cost_usd: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    implementation_started_at: Option<String>,
    warnings: Vec<String>,
    historical_execution_evidence: Vec<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    remote_ci: Option<KanbanRemoteCi>,
}

fn deserialize_successor<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    let value = String::deserialize(deserializer)?;
    if !crate::task_identity::valid_task_reference(&value) {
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

    fn validate_schema_v1(&self) -> Result<(), String> {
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
    fn validate_schema_v1(&self) -> Result<(), String> {
        for (index, request) in self.active_requests.iter().enumerate() {
            let path = format!("remoteCi.activeRequests[{index}]");
            require_non_empty(&request.request_id, &format!("{path}.requestId"))?;
            require_non_empty(&request.epic_id, &format!("{path}.epicId"))?;
            require_non_empty(&request.epic_path, &format!("{path}.epicPath"))?;
            require_non_empty(&request.task_id, &format!("{path}.taskId"))?;
            if !crate::task_identity::valid_task_id(&request.task_id) {
                return Err(format!(
                    "{path}.taskId: {}",
                    crate::task_identity::MIGRATION_GUIDANCE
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
            if !crate::task_identity::valid_task_id(&history.task_id) {
                return Err(format!(
                    "{path}.taskId: {}",
                    crate::task_identity::MIGRATION_GUIDANCE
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

pub(crate) fn read_task_status(
    checklist_path: &Path,
) -> (Option<String>, Option<String>, Option<u8>) {
    let content = match fs::read_to_string(checklist_path) {
        Ok(content) => content,
        Err(_) => return (None, None, None),
    };

    let status_text = content.lines().find_map(|line| {
        line.strip_prefix("**Status:** ")
            .or_else(|| line.strip_prefix("## Status: "))
            .map(|value| value.trim().to_string())
    });

    let progress_text = content.lines().find_map(|line| {
        line.strip_prefix("**Progress:** ")
            .map(|value| value.trim().to_string())
    });

    let progress_percent = progress_text.as_deref().and_then(parse_progress_percent);

    (status_text, progress_text, progress_percent)
}

pub(crate) fn read_task_creation_state(checklist_path: &Path, plan_path: Option<&Path>) -> String {
    let checklist_content = fs::read_to_string(checklist_path).unwrap_or_default();
    if let Some(marker_state) = parse_task_creation_state_marker(&checklist_content) {
        return marker_state;
    }

    let plan_content = plan_path
        .and_then(|path| fs::read_to_string(path).ok())
        .unwrap_or_default();
    if looks_like_remote_published_stub(&checklist_content, &plan_content) {
        "creating".to_string()
    } else {
        "finalized".to_string()
    }
}

pub(crate) fn read_task_created_by(checklist_path: &Path) -> Option<String> {
    let content = fs::read_to_string(checklist_path).ok()?;
    parse_task_created_by(&content)
}

pub(crate) fn read_task_created_date(checklist_path: &Path) -> Option<String> {
    let content = fs::read_to_string(checklist_path).ok()?;
    parse_task_created_date(&content)
}

fn parse_task_created_by(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let (label, value) = parse_field_line(line.trim())?;
        if label == "created by" && !value.is_empty() {
            Some(value)
        } else {
            None
        }
    })
}

fn parse_task_created_date(content: &str) -> Option<String> {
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

fn parse_task_creation_state_marker(content: &str) -> Option<String> {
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

fn looks_like_remote_published_stub(checklist_content: &str, plan_content: &str) -> bool {
    let checklist = checklist_content.to_lowercase();
    let plan = plan_content.to_lowercase();
    checklist.contains("remote-published stub for")
        || checklist.contains("created by `scripts/rh-create-task-stub.py`")
        || checklist.contains("created by scripts/rh-create-task-stub.py")
        || plan.contains("## stub notice")
        || plan.contains("this is a remote-published pivan task stub")
        || plan.contains("this is a remote-published repohub task stub")
}

pub(crate) fn read_task_kanban_metadata(task_path: &Path) -> Option<KanbanMetadata> {
    let kanban_path = task_path.join("kanban.json");
    let content = fs::read_to_string(kanban_path).ok()?;
    let mut metadata: KanbanMetadata = match serde_json::from_str::<KanbanMetadata>(&content) {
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
    apply_checklist_pr_fallback(task_path, &mut metadata);
    Some(metadata)
}

pub(crate) fn derive_task_completed_at(
    task_path: &Path,
    status_text: Option<&str>,
    kanban: Option<&KanbanMetadata>,
) -> Option<String> {
    if !is_successful_done_status(status_text) {
        return None;
    }
    latest_kanban_done_transition_at(kanban)
        .or_else(|| latest_trace_heading_completed_at(&task_path.join("trace.md")))
}

fn is_successful_done_status(status_text: Option<&str>) -> bool {
    status_text
        .map(str::trim_start)
        .is_some_and(|value| value.starts_with('✅'))
}

fn latest_kanban_done_transition_at(kanban: Option<&KanbanMetadata>) -> Option<String> {
    let latest = kanban?
        .transitions
        .iter()
        .filter(|transition| {
            transition
                .to_lane
                .as_deref()
                .is_some_and(|lane| lane.trim() == "Done")
        })
        .filter_map(|transition| {
            transition
                .at
                .as_deref()
                .and_then(|value| DateTime::parse_from_rfc3339(value.trim()).ok())
        })
        .max()?;
    Some(latest.to_rfc3339())
}

fn latest_trace_heading_completed_at(trace_path: &Path) -> Option<String> {
    let content = fs::read_to_string(trace_path).ok()?;
    let latest = content
        .lines()
        .filter_map(parse_trace_heading_completed_at)
        .max()?;
    Some(latest.format("%Y-%m-%dT%H:%M:00").to_string())
}

fn parse_trace_heading_completed_at(line: &str) -> Option<NaiveDateTime> {
    let rest = line.trim().strip_prefix("### ")?;
    let (timestamp, label) = rest.split_once(" — ")?;
    if label.trim().is_empty() {
        return None;
    }
    NaiveDateTime::parse_from_str(timestamp.trim(), "%Y-%m-%d %H:%M").ok()
}

fn apply_checklist_pr_fallback(task_path: &Path, metadata: &mut KanbanMetadata) {
    if metadata
        .repositories
        .iter()
        .any(|repository| !repository.pull_requests.is_empty())
    {
        return;
    }
    let checklist_path = task_path.join("checklist.md");
    let Ok(content) = fs::read_to_string(&checklist_path) else {
        return;
    };
    let Some(pr_value) = find_pr_reference(&content) else {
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
            task_link: Some(checklist_path.to_string_lossy().to_string()),
        });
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

fn parse_progress_percent(progress_text: &str) -> Option<u8> {
    let digits = progress_text
        .split(|ch: char| !ch.is_ascii_digit())
        .find(|part| !part.is_empty())?;

    digits.parse::<u8>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn canonical_kanban(repositories: serde_json::Value) -> String {
        let mut value: serde_json::Value = serde_json::from_str(
            r#"{
              "schemaVersion": 1,
              "modeType": "Dispatcher-managed",
              "autonomyLevel": "A3",
              "ownerSession": null,
              "lastUpdated": "2026-06-05T10:15:00Z",
              "allowedActions": [],
              "forbiddenActions": [],
              "timeBudget": null,
              "stopConditions": [],
              "lanePersona": null,
              "hitlGates": {"qaManualSmoke": false, "reviewPr": false},
              "currentLane": "Review/PR",
              "substate": "PR open",
              "returnCount": 0,
              "targetReturnLane": null,
              "repositories": [],
              "guardrails": [],
              "handoffNextAction": "Review PRs.",
              "handoffResumePrompt": null,
              "handoffEvidence": null,
              "transitions": [{"at":"2026-06-05T10:15:00Z","fromLane":"Coding","toLane":"Review/PR","reason":"PRs opened"}],
              "pushback": null,
              "scheduler": {
                "runState":"running","runId":"run-1","attempt":1,"controller":"gui",
                "taskPath":"/ws/task","version":"v1","piSession":"session-1",
                "piSessionName":null,"piSessionPath":null,"continuationOf":null,
                "executionModel":null,"sessionCostUsd":0.5,
                "started":"2026-06-05T10:15:00Z","deadline":null,
                "lastHeartbeat":"2026-06-05T10:15:00Z","pauseRequested":false,
                "stopRequested":null,"stopReason":null,"lastOutcome":"running"
              },
              "warnings": [],
              "historicalExecutionEvidence": []
            }"#,
        )
        .unwrap();
        value["repositories"] = repositories;
        value.to_string()
    }

    #[test]
    fn implementation_start_round_trips_and_legacy_absence_remains_valid() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../src/__tests__/fixtures/task-run-legacy.json"
        ))
        .unwrap();
        for value in [
            None,
            Some(serde_json::Value::Null),
            Some(serde_json::json!("2026-09-21T10:00:00Z")),
            Some(serde_json::json!("2026-09-21T12:00:00+02:00")),
        ] {
            let mut input = fixture.clone();
            if let Some(value) = value {
                input["implementationStartedAt"] = value;
            }
            let metadata: KanbanMetadata = serde_json::from_value(input.clone()).unwrap();
            metadata.validate_schema_v1().unwrap();
            let output = serde_json::to_value(metadata).unwrap();
            assert_eq!(
                output["implementationStartedAt"],
                input["implementationStartedAt"]
            );
        }
        for start in ["2026-02-30T10:00:00Z", "2026-09-21", "2026-09-21T10:00:00"] {
            let mut input = fixture.clone();
            input["implementationStartedAt"] = serde_json::json!(start);
            let metadata: KanbanMetadata = serde_json::from_value(input).unwrap();
            assert!(metadata.validate_schema_v1().is_err());
        }
    }

    #[test]
    fn shared_successor_declaration_round_trip() {
        let wire: serde_json::Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/task-chain-v1.json"
        ))
        .unwrap();
        for value in wire["valid"].as_array().unwrap() {
            let mut metadata: serde_json::Value =
                serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
            metadata["successor"] = value.clone();
            let parsed: KanbanMetadata = serde_json::from_value(metadata).unwrap();
            parsed.validate_schema_v1().unwrap();
            assert_eq!(serde_json::to_value(parsed).unwrap()["successor"], *value);
        }
        for value in wire["invalid"].as_array().unwrap() {
            let mut metadata: serde_json::Value =
                serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
            metadata["successor"] = value.clone();
            assert!(
                serde_json::from_value::<KanbanMetadata>(metadata).is_err(),
                "{value}"
            );
        }
    }

    #[test]
    fn legacy_task_deadlines_are_inert_and_omitted_on_serialization() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../src/__tests__/fixtures/task-run-legacy.json"
        ))
        .unwrap();
        for value in [
            None,
            Some(serde_json::Value::Null),
            Some(serde_json::json!("2000-01-01T00:00:00Z")),
            Some(serde_json::json!("2099-01-01T00:00:00Z")),
            Some(serde_json::json!("malformed")),
            Some(serde_json::json!({"invalid": true})),
        ] {
            let mut input = fixture.clone();
            let scheduler = input["scheduler"].as_object_mut().unwrap();
            scheduler.remove("deadline");
            if let Some(value) = value {
                scheduler.insert("deadline".to_string(), value);
            }
            let metadata: KanbanMetadata = serde_json::from_value(input).unwrap();
            metadata.validate_schema_v1().unwrap();
            let output = serde_json::to_value(metadata).unwrap();
            assert!(output["scheduler"].get("deadline").is_none());
            assert_eq!(output["scheduler"]["runState"], "timeout");
            assert_eq!(output["hitlGates"], fixture["hitlGates"]);
            assert_eq!(
                output["historicalExecutionEvidence"],
                fixture["historicalExecutionEvidence"]
            );
        }
    }

    #[test]
    fn test_deserializes_schema_v1_multi_repo_multi_pr_shape() {
        let content = canonical_kanban(serde_json::json!([
            {
                "name": "pivan-workspace",
                "baseBranch": "main",
                "featureBranch": "task/t0542",
                "deployTarget": null,
                "pullRequests": [{
                    "number": 120,
                    "url": "https://github.com/example-org/pivan-workspace/pull/120",
                    "state": "open",
                    "ci": "pending",
                    "taskLink": "epics/E0007/T0542/checklist.md"
                }]
            },
            {
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "e0007-t0542",
                "deployTarget": null,
                "pullRequests": [
                    {
                        "number": 410,
                        "url": "https://github.com/example-org/repohub-gui/pull/410",
                        "state": "open",
                        "ci": "passed",
                        "taskLink": "epics/E0007/T0542/checklist.md"
                    },
                    {
                        "number": 411,
                        "url": "https://github.com/example-org/repohub-gui/pull/411",
                        "state": "merged",
                        "ci": "passed",
                        "taskLink": null
                    }
                ]
            }
        ]));

        let metadata: KanbanMetadata = serde_json::from_str(&content).unwrap();
        assert_eq!(metadata.schema_version, 1);
        assert!(metadata.remote_ci.is_none());
        assert!(!metadata.hitl_gates.as_ref().unwrap().deploy_release);
        assert_eq!(metadata.repositories.len(), 2);
        assert_eq!(metadata.repositories[1].pull_requests.len(), 2);
        assert_eq!(metadata.repositories[1].pull_requests[0].number, Some(410));
        assert_eq!(
            metadata.repositories[1].pull_requests[0].url.as_deref(),
            Some("https://github.com/example-org/repohub-gui/pull/410")
        );
        assert_eq!(
            metadata.scheduler.as_ref().unwrap().pause_requested,
            Some(false)
        );
        assert_eq!(
            metadata.transitions[0].reason.as_deref(),
            Some("PRs opened")
        );
    }

    #[test]
    fn test_deserializes_remote_ci_run_history_without_warning() {
        let dir = tempfile::tempdir().unwrap();
        let mut value: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        value["currentLane"] = serde_json::json!("Done");
        value["substate"] = serde_json::json!("Complete");
        value["remoteCi"] = serde_json::json!({
            "activeRequests": [],
            "runHistory": [{
                "runId": 29922158119_u64,
                "attempt": null,
                "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/29922158119",
                "repository": {"label": null, "owner": "example-org", "name": "repohub-gui"},
                "workflow": {"name": "CI", "path": null, "id": null},
                "branch": "main",
                "headSha": "1277ede51175e94d87ad10ca95aec2a1c599ff88",
                "status": "completed",
                "conclusion": "success",
                "observedAt": "2026-07-22T13:09:16Z",
                "requestIds": ["E0007-T0684-example-org-repohub-gui-base-bb17f70a7ac4b53a"],
                "epicId": "E0007",
                "taskId": "T0684",
                "checks": [{
                    "name": "Classify changed paths",
                    "status": "completed",
                    "conclusion": "success",
                    "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/29922158119/job/88930064053"
                }]
            }]
        });
        fs::write(dir.path().join("kanban.json"), value.to_string()).unwrap();

        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
        assert!(metadata.warnings.is_empty());
        let remote_ci = metadata.remote_ci.as_ref().unwrap();
        assert!(remote_ci.active_requests.is_empty());
        assert_eq!(remote_ci.run_history.len(), 1);
        assert_eq!(remote_ci.run_history[0].task_id, "T0684");
    }

    #[test]
    fn test_deserializes_remote_ci_active_request() {
        let mut value: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        value["remoteCi"] = serde_json::json!({
            "activeRequests": [{
                "requestId": "E0007-T0687-example-org-repohub-gui-feature-abc123",
                "epicId": "E0007",
                "epicPath": "epics/E0007-repohub-gui",
                "taskId": "T0687",
                "taskPath": "epics/E0007-repohub-gui/T0687-accept-remote-ci-backend-kanban-metadata",
                "repository": {"label": null, "owner": "example-org", "name": "repohub-gui"},
                "kind": "feature",
                "workflow": {"name": "CI", "path": null, "id": null},
                "requiredChecks": ["Rust Tests"],
                "targetBranch": "main",
                "targetRef": "refs/heads/t0687-accept-remote-ci-backend-kanban-metadata",
                "requiredSha": "533bd63c5e1b7d3a9f8c0b2a4d6e8f0011223344",
                "pullRequest": {"number": 567, "url": "https://github.com/example-org/repohub-gui/pull/567"},
                "registeredAt": "2026-07-22T15:50:00Z",
                "state": "pending",
                "lastObservation": {
                    "runId": null,
                    "runUrl": null,
                    "branch": "t0687-accept-remote-ci-backend-kanban-metadata",
                    "headSha": "533bd63c5e1b7d3a9f8c0b2a4d6e8f0011223344",
                    "status": null,
                    "conclusion": null,
                    "observedAt": null,
                    "error": null,
                    "checks": []
                }
            }],
            "runHistory": []
        });

        let metadata: KanbanMetadata = serde_json::from_value(value).unwrap();
        metadata.validate_schema_v1().unwrap();
        assert_eq!(metadata.remote_ci.unwrap().active_requests.len(), 1);
    }

    #[test]
    fn test_rejects_malformed_remote_ci_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let mut value: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        value["remoteCi"] = serde_json::json!({"activeRequests": {}, "runHistory": []});
        fs::write(dir.path().join("kanban.json"), value.to_string()).unwrap();
        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
        assert!(metadata.warnings[0].contains("Could not parse schemaVersion 1 kanban.json"));

        let mut invalid_observed_at: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        invalid_observed_at["remoteCi"] = serde_json::json!({
            "activeRequests": [],
            "runHistory": [{
                "runId": null,
                "attempt": null,
                "runUrl": null,
                "repository": {"label": null, "owner": "example-org", "name": "repohub-gui"},
                "workflow": {"name": "CI", "path": null, "id": null},
                "branch": null,
                "headSha": null,
                "status": null,
                "conclusion": null,
                "observedAt": "2026-07-22 13:09",
                "requestIds": [],
                "epicId": "E0007",
                "taskId": "T0684",
                "checks": []
            }]
        });
        let metadata: KanbanMetadata = serde_json::from_value(invalid_observed_at).unwrap();
        assert_eq!(
            metadata.validate_schema_v1(),
            Err(
                "remoteCi.runHistory[0].observedAt is not a canonical ISO-8601 timestamp"
                    .to_string()
            )
        );
    }

    #[test]
    fn test_deserializes_phase_transition_metadata_without_discarding_repositories() {
        let mut value: serde_json::Value = serde_json::from_str(&canonical_kanban(serde_json::json!([
            {
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "t0643-scaffold-first-workspace-sync-flow",
                "deployTarget": null,
                "pullRequests": [{
                    "number": 521,
                    "url": "https://github.com/example-org/repohub-gui/pull/521",
                    "state": "MERGED",
                    "ci": "passed",
                    "taskLink": "epics/E0007/T0643-scaffold-first-workspace-sync-flow/checklist.md"
                }]
            },
            {
                "name": "km-repo-tasks",
                "baseBranch": "main",
                "featureBranch": "T0643-scaffold-first-workspace-sync-flow",
                "deployTarget": null,
                "pullRequests": [{
                    "number": 157,
                    "url": "https://github.com/example-org/km-repo-tasks/pull/157",
                    "state": "MERGED",
                    "ci": "none",
                    "taskLink": "epics/E0007/T0643-scaffold-first-workspace-sync-flow/checklist.md"
                }]
            }
        ]))).unwrap();
        value["currentLane"] = serde_json::json!("Done");
        value["substate"] = serde_json::json!("Complete");
        value["transitions"] = serde_json::json!([
            {
                "at": "2026-07-20T11:19:12Z",
                "phase": "review-pr",
                "evidence": "Opened PRs: repohub-gui #521 and km-repo-tasks #157.",
                "nextAction": "Watch PR checks."
            },
            {
                "at": "2026-07-20T11:25:45Z",
                "fromLane": "Done",
                "toLane": "Done",
                "reason": "finalize helper — task closed"
            }
        ]);

        let metadata: KanbanMetadata = serde_json::from_value(value).unwrap();
        metadata.validate_schema_v1().unwrap();
        assert_eq!(metadata.repositories.len(), 2);
        assert_eq!(
            metadata.repositories[0].pull_requests[0].ci.as_deref(),
            Some("passed")
        );
        assert_eq!(
            metadata.repositories[1].pull_requests[0].ci.as_deref(),
            Some("none")
        );
        assert_eq!(metadata.transitions[0].phase.as_deref(), Some("review-pr"));
        assert_eq!(
            metadata.transitions[0].evidence.as_deref(),
            Some("Opened PRs: repohub-gui #521 and km-repo-tasks #157.")
        );
        assert_eq!(
            metadata.transitions[1].reason.as_deref(),
            Some("finalize helper — task closed")
        );
    }

    #[test]
    fn test_rejects_legacy_and_unknown_json_shapes() {
        assert!(serde_json::from_str::<KanbanMetadata>(
            r#"{"currentLane":"Coding","repos":["repohub-gui"]}"#
        )
        .is_err());
        let canonical_with_unknown = canonical_kanban(serde_json::json!([])).replace(
            "\"schemaVersion\":1",
            "\"schemaVersion\":1,\"unexpected\":true",
        );
        assert!(serde_json::from_str::<KanbanMetadata>(&canonical_with_unknown).is_err());

        let invalid_lane = canonical_kanban(serde_json::json!([]))
            .replace("\"currentLane\":\"Review/PR\"", "\"currentLane\":\"Plan\"");
        let metadata: KanbanMetadata = serde_json::from_str(&invalid_lane).unwrap();
        assert_eq!(
            metadata.validate_schema_v1(),
            Err("currentLane is missing or invalid".to_string())
        );

        let invalid_timestamp = canonical_kanban(serde_json::json!([]))
            .replace("2026-06-05T10:15:00Z", "2026-06-05 10:15");
        let metadata: KanbanMetadata = serde_json::from_str(&invalid_timestamp).unwrap();
        assert_eq!(
            metadata.validate_schema_v1(),
            Err("lastUpdated is not a canonical ISO-8601 timestamp".to_string())
        );
    }

    #[test]
    fn test_read_task_kanban_metadata_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_task_kanban_metadata(dir.path()).is_none());
    }

    #[test]
    fn test_read_task_kanban_metadata_from_latest_version() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("kanban.json"),
            canonical_kanban(serde_json::json!([])),
        )
        .unwrap();

        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
        assert_eq!(metadata.current_lane.as_deref(), Some("Review/PR"));
        assert!(metadata.warnings.is_empty());
    }

    #[test]
    fn test_read_task_kanban_metadata_falls_back_to_checklist_pr() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("kanban.json"),
            canonical_kanban(serde_json::json!([{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "e0007-t0542",
                "deployTarget": null,
                "pullRequests": []
            }])),
        )
        .unwrap();
        fs::write(
            dir.path().join("checklist.md"),
            "## Status: 🟡 In progress\n\nPR: https://github.com/OWNER/repohub-gui/pull/55\n",
        )
        .unwrap();

        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
        let pull_request = &metadata.repositories[0].pull_requests[0];
        assert_eq!(
            pull_request.url.as_deref(),
            Some("https://github.com/OWNER/repohub-gui/pull/55")
        );
        assert_eq!(pull_request.number, Some(55));
        assert!(pull_request
            .task_link
            .as_deref()
            .is_some_and(|value| value.ends_with("checklist.md")));
    }

    fn completed_at_metadata(transitions: serde_json::Value) -> KanbanMetadata {
        let mut value: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        value["transitions"] = transitions;
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn test_derive_task_completed_at_uses_latest_valid_done_transition() {
        let dir = tempfile::tempdir().unwrap();
        let metadata = completed_at_metadata(serde_json::json!([
            {"at":"2026-07-20T09:30:00Z","fromLane":"Review/PR","toLane":"Done","reason":"older done"},
            {"at":"not-a-date","fromLane":"Review/PR","toLane":"Done","reason":"malformed newer"},
            {"at":"2026-07-20T13:30:00+02:00","fromLane":"Review/PR","toLane":"Done","reason":"latest valid done"},
            {"at":"2026-07-21T13:30:00Z","fromLane":"Coding","toLane":"Review/PR","reason":"not done"}
        ]));

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("✅ Done"), Some(&metadata)).as_deref(),
            Some("2026-07-20T13:30:00+02:00")
        );
    }

    #[test]
    fn test_derive_task_completed_at_prefers_done_transition_over_later_trace() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("trace.md"),
            "# Trace\n\n### 2026-07-21 14:45 — later trace heading\n\n- closed\n",
        )
        .unwrap();
        let metadata = completed_at_metadata(serde_json::json!([
            {"at":"2026-07-20T09:30:00Z","fromLane":"Review/PR","toLane":"Done","reason":"done"}
        ]));

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("✅ Done"), Some(&metadata)).as_deref(),
            Some("2026-07-20T09:30:00+00:00")
        );
    }

    #[test]
    fn test_derive_task_completed_at_falls_back_to_latest_canonical_trace_heading() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("trace.md"),
            "# Trace\n\n### 2026-02-30 09:15 — impossible date\n\n### 2026-07-18 09:15 — first valid\n\nNot a heading 2026-07-22 10:00\n### 2026-07-19 10:45 — latest valid\n### 2026-07-20 10:45 —    \n",
        )
        .unwrap();

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("✅ Done"), None).as_deref(),
            Some("2026-07-19T10:45:00")
        );
    }

    #[test]
    fn test_derive_task_completed_at_rejects_non_done_and_missing_evidence() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("trace.md"),
            "# Trace\n\n### 2026-07-19 10:45 — stale heading\n",
        )
        .unwrap();
        let metadata = completed_at_metadata(serde_json::json!([
            {"at":"2026-07-20T09:30:00Z","fromLane":"Review/PR","toLane":"Done","reason":"done"}
        ]));

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("❌ Cancelled"), Some(&metadata)),
            None
        );
        assert_eq!(
            derive_task_completed_at(dir.path(), Some("🟡 In progress"), Some(&metadata)),
            None
        );
        let missing_evidence_dir = tempfile::tempdir().unwrap();
        assert_eq!(
            derive_task_completed_at(missing_evidence_dir.path(), Some("✅ Done"), None),
            None
        );
    }

    #[test]
    fn test_parse_progress_percent() {
        assert_eq!(parse_progress_percent("50%"), Some(50));
        assert_eq!(parse_progress_percent("100%"), Some(100));
        assert_eq!(parse_progress_percent("0%"), Some(0));
        assert_eq!(parse_progress_percent("7%"), Some(7));
    }

    #[test]
    fn test_parse_progress_percent_no_percent_sign() {
        assert_eq!(parse_progress_percent("75"), Some(75));
        assert_eq!(parse_progress_percent("Progress 42 complete"), Some(42));
    }

    #[test]
    fn test_parse_progress_percent_non_numeric() {
        assert_eq!(parse_progress_percent("done"), None);
        assert_eq!(parse_progress_percent(""), None);
    }

    #[test]
    fn test_read_task_status_in_progress() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "# T0001\n\n**Status:** 🟡 In progress\n**Progress:** 60%\n\n## What's left\n",
        )
        .unwrap();

        let (status, progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("🟡 In progress"));
        assert_eq!(progress_text.as_deref(), Some("60%"));
        assert_eq!(progress_percent, Some(60));
    }

    #[test]
    fn test_read_task_status_done() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(&checklist, "## Status: ✅ Done\n**Progress:** 100%\n").unwrap();

        let (status, _progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("✅ Done"));
        assert_eq!(progress_percent, Some(100));
    }

    #[test]
    fn test_read_task_status_missing_file() {
        let (status, progress_text, progress_percent) =
            read_task_status(&PathBuf::from("/nonexistent/checklist.md"));
        assert!(status.is_none());
        assert!(progress_text.is_none());
        assert!(progress_percent.is_none());
    }

    #[test]
    fn test_read_task_created_by_reads_canonical_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:** Kanban Agent\n**Task creation state:** finalized\n",
        )
        .unwrap();

        assert_eq!(
            read_task_created_by(&checklist).as_deref(),
            Some("Kanban Agent")
        );
    }

    #[test]
    fn test_read_task_created_by_absent_or_empty() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:**    \n",
        )
        .unwrap();
        assert!(read_task_created_by(&checklist).is_none());

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\nCreated by: prose only\n",
        )
        .unwrap();
        assert!(read_task_created_by(&checklist).is_none());
    }

    #[test]
    fn test_read_task_created_date_reads_explicit_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created:** 2026-07-16\n",
        )
        .unwrap();
        assert_eq!(
            read_task_created_date(&checklist).as_deref(),
            Some("2026-07-16")
        );

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created at:** 2026-07-16T10:15:00Z\n",
        )
        .unwrap();
        assert_eq!(
            read_task_created_date(&checklist).as_deref(),
            Some("2026-07-16T10:15:00+00:00")
        );
    }

    #[test]
    fn test_read_task_created_date_absent_or_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:** Kanban Agent\n",
        )
        .unwrap();
        assert!(read_task_created_date(&checklist).is_none());

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created:** not-a-date\n",
        )
        .unwrap();
        assert!(read_task_created_date(&checklist).is_none());
    }

    #[test]
    fn test_read_task_creation_state_from_explicit_marker() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Task creation state:** finalized\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "finalized");

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Task creation state:** creating\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "creating");
    }

    #[test]
    fn test_read_task_creation_state_treats_markerless_legacy_as_finalized() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n\n## Goal\n\nReal task.\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "finalized");
    }

    #[test]
    fn test_read_task_creation_state_falls_back_for_known_stub_placeholders() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        let plan = dir.path().join("plan.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n\n## Goal\n\nRemote-published stub for `demo`.\n",
        )
        .unwrap();
        fs::write(
            &plan,
            "## Stub notice\n\nThis is a remote-published Pivan task stub.\n",
        )
        .unwrap();

        assert_eq!(
            read_task_creation_state(&checklist, Some(&plan)),
            "creating"
        );
    }
}
