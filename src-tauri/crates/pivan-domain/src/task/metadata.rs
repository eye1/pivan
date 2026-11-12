use chrono::{DateTime, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

// Opaque v1 additions stay at their original wire paths, never policy inputs.
type KanbanExtensions = BTreeMap<String, serde_json::Value>;

// A required nullable key is distinct from an optional (omitted) key. Serde's
// Option default otherwise silently accepts missing known controls.
fn required_nullable<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanGuardrail {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub label: String,
    pub checked: bool,
    #[serde(deserialize_with = "required_nullable")]
    pub status: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub group: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub evidence: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub reason: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub command: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanTransition {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub at: Option<String>,
    pub phase: Option<String>,
    pub from_lane: Option<String>,
    pub to_lane: Option<String>,
    pub reason: Option<String>,
    pub evidence: Option<String>,
    pub next_action: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanPullRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivery_disposition: Option<KanbanDeliveryDisposition>,
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(deserialize_with = "required_nullable")]
    pub number: Option<u64>,
    #[serde(deserialize_with = "required_nullable")]
    pub url: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub state: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub ci: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub task_link: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanDeliveryDisposition {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub kind: String,
    pub reason: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRepository {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub name: String,
    #[serde(deserialize_with = "required_nullable")]
    pub base_branch: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub feature_branch: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub deploy_target: Option<String>,
    pub pull_requests: Vec<KanbanPullRequest>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanPushback {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(deserialize_with = "required_nullable")]
    pub failed_check: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub observed: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub expected: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub repro: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub evidence: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub return_criteria: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanScheduler {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(deserialize_with = "required_nullable")]
    pub run_state: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub run_id: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub attempt: Option<u32>,
    #[serde(deserialize_with = "required_nullable")]
    pub controller: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub task_path: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub version: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub pi_session: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub pi_session_name: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub pi_session_path: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub continuation_of: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub execution_model: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub session_cost_usd: Option<f64>,
    #[serde(deserialize_with = "required_nullable")]
    pub started: Option<String>,
    // Accept any obsolete value without exposing or serializing a task clock.
    #[serde(default, rename = "deadline", skip_serializing)]
    pub _legacy_deadline: serde::de::IgnoredAny,
    #[serde(deserialize_with = "required_nullable")]
    pub last_heartbeat: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub pause_requested: Option<bool>,
    #[serde(deserialize_with = "required_nullable")]
    pub stop_requested: Option<bool>,
    #[serde(deserialize_with = "required_nullable")]
    pub stop_reason: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub last_outcome: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanHitlGates {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub qa_manual_smoke: bool,
    pub review_pr: bool,
    #[serde(default)]
    pub deploy_release: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiRepository {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(deserialize_with = "required_nullable")]
    pub label: Option<String>,
    pub owner: String,
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiWorkflow {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(deserialize_with = "required_nullable")]
    pub name: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub path: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiCheck {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub name: String,
    #[serde(deserialize_with = "required_nullable")]
    pub status: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub conclusion: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub details_url: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiObservation {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(deserialize_with = "required_nullable")]
    pub run_id: Option<u64>,
    #[serde(deserialize_with = "required_nullable")]
    pub run_url: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub branch: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub head_sha: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub status: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub conclusion: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub observed_at: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub error: Option<String>,
    pub checks: Vec<KanbanRemoteCiCheck>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiPullRequest {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(deserialize_with = "required_nullable")]
    pub number: Option<u64>,
    #[serde(deserialize_with = "required_nullable")]
    pub url: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiRequest {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_enrollment_identity"
    )]
    pub enrollment_identity: Option<KanbanRemoteCiEnrollmentIdentity>,
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merge_delegation: Option<KanbanMergeDelegation>,
    pub request_id: String,
    pub epic_id: String,
    pub epic_path: String,
    pub task_id: String,
    pub task_path: String,
    pub repository: KanbanRemoteCiRepository,
    pub kind: String,
    pub workflow: KanbanRemoteCiWorkflow,
    pub required_checks: Vec<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub target_branch: Option<String>,
    pub target_ref: String,
    pub required_sha: String,
    #[serde(deserialize_with = "required_nullable")]
    pub pull_request: Option<KanbanRemoteCiPullRequest>,
    pub registered_at: String,
    pub state: String,
    #[serde(deserialize_with = "required_nullable")]
    pub last_observation: Option<KanbanRemoteCiObservation>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiEnrollmentIdentity {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub version: u32,
    pub repository: KanbanRemoteCiRepository,
    pub workflow: KanbanRemoteCiWorkflow,
    pub required_checks: Vec<String>,
}

#[cfg(test)]
mod enrollment_tests;

fn deserialize_enrollment_identity<'de, D>(
    deserializer: D,
) -> Result<Option<KanbanRemoteCiEnrollmentIdentity>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    KanbanRemoteCiEnrollmentIdentity::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiRunHistory {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_enrollment_identity"
    )]
    pub enrollment_identity: Option<KanbanRemoteCiEnrollmentIdentity>,
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_coverage"
    )]
    pub coverage: Option<KanbanRemoteCiCoverage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merge_delegation: Option<KanbanMergeDelegation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merge_error: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub run_id: Option<u64>,
    #[serde(deserialize_with = "required_nullable")]
    pub attempt: Option<u64>,
    #[serde(deserialize_with = "required_nullable")]
    pub run_url: Option<String>,
    pub repository: KanbanRemoteCiRepository,
    pub workflow: KanbanRemoteCiWorkflow,
    #[serde(deserialize_with = "required_nullable")]
    pub branch: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub head_sha: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub status: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub conclusion: Option<String>,
    pub observed_at: String,
    pub request_ids: Vec<String>,
    pub epic_id: String,
    pub task_id: String,
    pub checks: Vec<KanbanRemoteCiCheck>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiCoverage {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub version: u32,
    pub required_sha: String,
    pub created_at: String,
    pub required_checks: Vec<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_coverage_merge"
    )]
    pub merge: Option<KanbanRemoteCiCoverageMerge>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCiCoverageMerge {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub feature_request_id: String,
    pub feature_sha: String,
    pub feature_branch: String,
    pub merge_sha: String,
    pub pr_url: String,
}

// Optional means omitted, not JSON null; deserialize the concrete object first.
fn deserialize_coverage<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<KanbanRemoteCiCoverage>, D::Error> {
    KanbanRemoteCiCoverage::deserialize(deserializer).map(Some)
}

fn deserialize_coverage_merge<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<KanbanRemoteCiCoverageMerge>, D::Error> {
    KanbanRemoteCiCoverageMerge::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanRemoteCi {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub active_requests: Vec<KanbanRemoteCiRequest>,
    pub run_history: Vec<KanbanRemoteCiRunHistory>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanMetadata {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub schema_version: u32,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_successor"
    )]
    pub successor: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub mode_type: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub autonomy_level: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub owner_session: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub last_updated: Option<String>,
    pub allowed_actions: Vec<String>,
    pub forbidden_actions: Vec<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub time_budget: Option<String>,
    pub stop_conditions: Vec<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub lane_persona: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub hitl_gates: Option<KanbanHitlGates>,
    #[serde(deserialize_with = "required_nullable")]
    pub current_lane: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub substate: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub return_count: Option<u32>,
    #[serde(deserialize_with = "required_nullable")]
    pub target_return_lane: Option<String>,
    pub repositories: Vec<KanbanRepository>,
    pub guardrails: Vec<KanbanGuardrail>,
    #[serde(deserialize_with = "required_nullable")]
    pub handoff_next_action: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub handoff_resume_prompt: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    pub handoff_evidence: Option<String>,
    pub transitions: Vec<KanbanTransition>,
    #[serde(deserialize_with = "required_nullable")]
    pub pushback: Option<KanbanPushback>,
    #[serde(deserialize_with = "required_nullable")]
    pub scheduler: Option<KanbanScheduler>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planning_session_cost_usd: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implementation_started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_with_pivan_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planner_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_implementation_pivan_version: Option<String>,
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
            extensions: KanbanExtensions::new(),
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
            created_with_pivan_version: None,
            planner_model: None,
            first_implementation_pivan_version: None,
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
        if let Some(model) = &self.planner_model {
            if !model.split_once('/').is_some_and(|(provider, id)| {
                !provider.is_empty()
                    && !id.is_empty()
                    && model.bytes().all(|byte| byte.is_ascii_graphic())
            }) {
                return Err("plannerModel must be a provider/model identity or null".into());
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
            for pr in &repository.pull_requests {
                if let Some(disposition) = &pr.delivery_disposition {
                    if disposition.kind != "accepted-unmerged"
                        || disposition.reason.trim().is_empty()
                    {
                        return Err(
                            "deliveryDisposition requires accepted-unmerged and a nonempty reason"
                                .to_string(),
                        );
                    }
                }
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

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanMergeControlEvent {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub generation: u64,
    pub action: String,
    pub origin: String,
    #[serde(deserialize_with = "required_nullable")]
    pub message_id: Option<String>,
    pub at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct KanbanMergeSession {
    #[serde(flatten)]
    extensions: KanbanExtensions,
    rpc_session_id: String,
    run_id: String,
    session_path: String,
    task_identity: String,
    submission_id: String,
    pending_refusal: String,
}

impl KanbanMergeSession {
    fn valid(&self) -> bool {
        [
            &self.rpc_session_id,
            &self.run_id,
            &self.session_path,
            &self.task_identity,
            &self.submission_id,
            &self.pending_refusal,
        ]
        .iter()
        .all(|s| !s.trim().is_empty() && s.len() <= 4096)
            && self.session_path.starts_with('/')
            && self.submission_id.len() == 64
            && self
                .submission_id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            && self
                .task_identity
                .split_once(':')
                .is_some_and(|(dev, ino)| {
                    !dev.is_empty()
                        && !ino.is_empty()
                        && dev.bytes().chain(ino.bytes()).all(|b| b.is_ascii_digit())
                })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KanbanMergeDelegation {
    #[serde(flatten)]
    pub extensions: KanbanExtensions,
    pub version: u8,
    pub generation: u64,
    pub head_sha: String,
    pub base_branch: String,
    pub state: String,
    #[serde(deserialize_with = "required_nullable")]
    pub execution_started_at: Option<String>,
    pub history: Vec<KanbanMergeControlEvent>,
}

impl KanbanMergeDelegation {
    fn validate(&self) -> Result<(), String> {
        if !matches!(self.version, 1 | 2)
            || (self.version == 2 && !self.history.iter().any(|e| e.action == "handoff"))
            || self.generation == 0
            || self.generation != self.history.len() as u64
            || self.history.len() > 128
            || self.head_sha.trim().is_empty()
            || self.base_branch.trim().is_empty()
            || self
                .execution_started_at
                .as_ref()
                .is_some_and(|at| !is_kanban_timestamp(at))
            || !matches!(
                self.state.as_str(),
                "granted" | "revoked" | "executing" | "merged"
            )
        {
            return Err("Unsupported exact merge delegation".into());
        }
        for (index, event) in self.history.iter().enumerate() {
            if event.generation != index as u64 + 1
                || !is_kanban_timestamp(&event.at)
                || if event.action == "handoff" && event.origin == "task-session" {
                    self.version != 2
                        || event.message_id.is_some()
                        || !event
                            .extensions
                            .get("session")
                            .and_then(|value| {
                                serde_json::from_value::<KanbanMergeSession>(value.clone()).ok()
                            })
                            .is_some_and(|session| session.valid())
                } else {
                    !matches!(event.action.as_str(), "grant" | "revoke")
                        || match event.origin.as_str() {
                            "ui" => event.message_id.is_some(),
                            "chat" => !event.message_id.as_ref().is_some_and(|id| {
                                id.len() == 64
                                    && id
                                        .bytes()
                                        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
                            }),
                            _ => true,
                        }
                }
            {
                return Err("Malformed exact merge control history".into());
            }
        }
        let action = self.history.last().map(|e| e.action.as_str());
        if (self.state == "granted"
            && (!matches!(action, Some("grant" | "handoff"))
                || self.execution_started_at.is_some()))
            || (self.state == "revoked" && action != Some("revoke"))
            || (self.state == "executing" && self.execution_started_at.is_none())
        {
            return Err("Inconsistent exact merge control state".into());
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
            if let Some(control) = &request.merge_delegation {
                control.validate()?;
            }
            validate_remote_ci_repository(&request.repository, &format!("{path}.repository"))?;
            if !matches!(request.kind.as_str(), "feature" | "base") {
                return Err(format!("{path}.kind is invalid"));
            }
            validate_remote_ci_workflow(&request.workflow, &format!("{path}.workflow"))?;
            if let Some(identity) = &request.enrollment_identity {
                let identity_path = format!("{path}.enrollmentIdentity");
                validate_remote_ci_repository(
                    &identity.repository,
                    &format!("{identity_path}.repository"),
                )?;
                validate_remote_ci_workflow(
                    &identity.workflow,
                    &format!("{identity_path}.workflow"),
                )?;
                let original = &identity.workflow;
                let effective = &request.workflow;
                if identity.version != 1
                    || request.kind != "base"
                    || identity.repository.owner != request.repository.owner
                    || identity.repository.name != request.repository.name
                    || identity
                        .required_checks
                        .iter()
                        .any(|check| !request.required_checks.contains(check))
                    || [
                        (&original.name, &effective.name),
                        (&original.path, &effective.path),
                        (&original.id, &effective.id),
                    ]
                    .iter()
                    .any(|(before, after)| {
                        before
                            .as_ref()
                            .is_some_and(|value| !value.is_empty() && Some(value) != after.as_ref())
                    })
                    || original
                        .extensions
                        .iter()
                        .any(|(key, value)| effective.extensions.get(key) != Some(value))
                {
                    return Err(format!(
                        "{identity_path} conflicts with effective enrollment"
                    ));
                }
            }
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
            if let Some(identity) = &history.enrollment_identity {
                if identity.version != 1 {
                    return Err(format!("{path}.enrollmentIdentity.version must be 1"));
                }
                validate_remote_ci_repository(
                    &identity.repository,
                    &format!("{path}.enrollmentIdentity.repository"),
                )?;
                validate_remote_ci_workflow(
                    &identity.workflow,
                    &format!("{path}.enrollmentIdentity.workflow"),
                )?;
            }
            if let Some(control) = &history.merge_delegation {
                control.validate()?;
            }
            if let Some(coverage) = &history.coverage {
                validate_remote_ci_coverage(coverage, &format!("{path}.coverage"))?;
            }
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

fn validate_remote_ci_coverage(
    coverage: &KanbanRemoteCiCoverage,
    path: &str,
) -> Result<(), String> {
    if coverage.version != 1 {
        return Err(format!("{path}.version must be 1"));
    }
    require_non_empty(&coverage.required_sha, &format!("{path}.requiredSha"))?;
    // Chrono admits year zero/leap seconds, unlike the canonical Python calendar.
    if !is_coverage_calendar_instant(&coverage.created_at) {
        return Err(format!("{path}.createdAt must be a valid calendar instant"));
    }
    if let Some(binding) = &coverage.merge {
        for (key, value) in [
            ("featureRequestId", &binding.feature_request_id),
            ("featureSha", &binding.feature_sha),
            ("featureBranch", &binding.feature_branch),
            ("mergeSha", &binding.merge_sha),
            ("prUrl", &binding.pr_url),
        ] {
            require_non_empty(value, &format!("{path}.merge.{key}"))?;
        }
        let url = binding.pr_url.to_ascii_lowercase();
        let parts: Vec<_> = url
            .strip_prefix("https://github.com/")
            .unwrap_or("")
            .split('/')
            .collect();
        if parts.len() != 4
            || parts[2] != "pull"
            || parts[3].is_empty()
            || !parts[3].chars().all(|c| c.is_ascii_digit())
            || parts[..2].iter().any(|part| {
                part.is_empty()
                    || part
                        .chars()
                        .any(|c| c.is_whitespace() || matches!(c, ';' | ','))
            })
        {
            return Err(format!("{path}.merge.prUrl must be a pull-request URL"));
        }
    }
    Ok(())
}

fn is_coverage_calendar_instant(value: &str) -> bool {
    if !value.is_ascii() || !matches!(value.len(), 20 | 25) || value.starts_with("0000-") {
        return false;
    }
    // Match Python fromisoformat's normalized offset, retaining original bytes.
    let offset_valid = if value.len() == 20 {
        value.ends_with('Z')
    } else {
        let bytes = value.as_bytes();
        matches!(bytes[19], b'+' | b'-')
            && bytes[22] == b':'
            && [bytes[20], bytes[21], bytes[23], bytes[24]]
                .iter()
                .all(u8::is_ascii_digit)
            && value[20..22]
                .parse::<u32>()
                .ok()
                .zip(value[23..25].parse::<u32>().ok())
                .is_some_and(|(hours, minutes)| hours * 60 + minutes < 24 * 60)
    };
    offset_valid && &value[17..19] <= "59" && is_kanban_timestamp(&format!("{}Z", &value[..19]))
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

pub fn is_terminal_task_status(status_text: Option<&str>) -> bool {
    status_text.is_some_and(|value| {
        let status = value.trim_start().to_lowercase();
        status.starts_with('✅') || status.starts_with('❌') || status.contains("cancelled")
    })
}

pub fn latest_kanban_terminal_transition_at(kanban: Option<&KanbanMetadata>) -> Option<String> {
    let latest = kanban?
        .transitions
        .iter()
        .filter(|transition| {
            matches!(
                transition.to_lane.as_deref().map(str::trim),
                Some("Done" | "Cancelled")
            )
        })
        .filter_map(|transition| {
            DateTime::parse_from_rfc3339(transition.at.as_deref()?.trim()).ok()
        })
        .max()?;
    Some(latest.to_rfc3339())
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

/// Successful lifecycle evidence, not activity. Compatibility is deliberately
/// limited to affirmative finalizer-result bullets in canonical dated entries.
/// Multiple distinct closes without a dated explicit reopen are ambiguous.
/// Legacy minute precision stays unzoned; it is not promoted to an exact instant.
pub fn trace_lifecycle_completed_at(content: &str) -> Option<String> {
    let mut entry_at = None;
    let mut completed = None;
    let mut previous_event = None;
    let mut comment = false;
    let mut example = false;
    for line in super::progress::visible_lines(content) {
        if line.contains("<!--") {
            comment = true;
        }
        if comment {
            if line.contains("-->") {
                comment = false;
            }
            continue;
        }
        // Any heading ends the previous entry, including malformed dates and
        // subheadings. Indented/quoted examples are never canonical entries.
        if line.starts_with('#') {
            let label = line
                .split_once(" — ")
                .map_or(line, |(_, label)| label)
                .to_ascii_lowercase();
            example = ["example", "hypothetical", "template", "quoted"]
                .iter()
                .any(|word| label.contains(word));
            entry_at = line.strip_prefix("### ").and_then(|rest| {
                let (timestamp, _) = rest.split_once(" — ").unwrap_or((rest, ""));
                let at = NaiveDateTime::parse_from_str(timestamp, "%Y-%m-%d %H:%M").ok()?;
                (at.format("%Y-%m-%d %H:%M").to_string() == timestamp).then_some(at)
            });
            continue;
        }
        if example {
            continue;
        }
        let reopen = line == "- Canonical checklist status: 🟡 In progress.";
        if line.starts_with("- Canonical checklist status:")
            && !reopen
            && line != "- Canonical checklist status: ✅ Done."
        {
            // Do not silently carry an old close across contradictory or
            // unsupported explicit lifecycle observations.
            return None;
        }
        let close = [
            "- Canonical task-finalize returned RESULT: finalized",
            "- Canonical finalizer returned RESULT finalized",
        ]
        .iter()
        .any(|prefix| {
            line.strip_prefix(prefix).is_some_and(|rest| {
                // Do not accept finalized=false, intentions, quoted commands,
                // worker success, or a result whose lifecycle did not persist.
                let rest = rest.strip_prefix("-partial").unwrap_or(rest);
                (rest.starts_with(',') || rest.starts_with(';'))
                    && rest.split([',', ';', '.']).any(|clause| {
                        matches!(
                            clause.trim(),
                            "lifecycle persisted" | "lifecycle persisted and lock removed"
                        )
                    })
            })
        });
        if !reopen && !close {
            continue;
        }
        let at = entry_at?;
        if previous_event.is_some_and(|previous| at < previous) {
            return None;
        }
        previous_event = Some(at);
        if reopen {
            completed = None;
        } else if completed.is_some_and(|previous| previous != at) {
            return None;
        } else {
            completed = Some(at);
        }
    }
    completed.map(|at| at.format("%Y-%m-%dT%H:%M:00").to_string())
}

/// Generic terminal-board age compatibility. This is intentionally not
/// successful-completion evidence and must never authorize resource deletion.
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
            ..Default::default()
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

fn markdown_section_lines<'a>(content: &'a str, heading: &str) -> Vec<&'a str> {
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

    lines
}

/// Full presentation text; compact excerpts retain their original paragraph/length rules.
pub fn extract_full_markdown_section(content: &str, heading: &str) -> Option<String> {
    let text = markdown_section_lines(content, heading)
        .into_iter()
        .filter_map(clean_task_excerpt_line)
        .collect::<Vec<_>>()
        .join(" ");
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

pub fn extract_markdown_section(content: &str, heading: &str) -> Option<String> {
    let mut excerpt_parts = Vec::new();
    for line in markdown_section_lines(content, heading) {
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

#[cfg(test)]
mod exact_merge_control_tests {
    use super::*;
    #[test]
    fn session_handoff_wire_roundtrips_without_reinterpreting_v1_extensions() {
        let value = serde_json::json!({"version":2,"generation":1,"headSha":"head","baseBranch":"main",
            "state":"granted","executionStartedAt":null,"history":[{"generation":1,"action":"handoff",
            "origin":"task-session","messageId":null,"at":"2026-10-26T19:00:00Z",
            "session":{"rpcSessionId":"rpc","runId":"run","sessionPath":"/fixture/session.jsonl",
                "taskIdentity":"1:2","submissionId":"c".repeat(64),"pendingRefusal":"Required status check test is pending"}}]});
        let control: KanbanMergeDelegation = serde_json::from_value(value.clone()).unwrap();
        control.validate().unwrap();
        assert_eq!(serde_json::to_value(&control).unwrap(), value);
        let mut invalid = value.clone();
        invalid["version"] = serde_json::json!(1);
        assert!(serde_json::from_value::<KanbanMergeDelegation>(invalid)
            .unwrap()
            .validate()
            .is_err());
        let mut v1 = serde_json::json!({"version":1,"generation":1,"headSha":"head","baseBranch":"main",
            "state":"granted","executionStartedAt":null,"history":[{"generation":1,"action":"grant",
            "origin":"ui","messageId":null,"at":"2026-10-07T00:00:00Z"}]});
        v1["history"][0]["session"] = serde_json::json!({"opaque": [true, null]});
        let legacy: KanbanMergeDelegation = serde_json::from_value(v1.clone()).unwrap();
        legacy.validate().unwrap();
        assert_eq!(serde_json::to_value(legacy).unwrap(), v1);
    }

    #[test]
    fn control_roundtrips_and_rejects_unknown_generations_versions() {
        let value = serde_json::json!({"version":1,"generation":1,"headSha":"head","baseBranch":"main",
            "state":"granted","executionStartedAt":null,"history":[{"generation":1,"action":"grant",
            "origin":"ui","messageId":null,"at":"2026-10-07T00:00:00Z"}]});
        let control: KanbanMergeDelegation = serde_json::from_value(value.clone()).unwrap();
        control.validate().unwrap();
        assert_eq!(serde_json::to_value(&control).unwrap(), value);
        for (key, changed) in [
            ("version", serde_json::json!(2)),
            ("generation", serde_json::json!(2)),
            ("state", serde_json::json!("executing")),
        ] {
            let mut invalid = value.clone();
            invalid[key] = changed;
            assert!(serde_json::from_value::<KanbanMergeDelegation>(invalid)
                .unwrap()
                .validate()
                .is_err());
        }
    }
}
