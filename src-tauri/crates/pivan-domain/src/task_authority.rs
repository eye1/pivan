pub mod creation;
pub mod successor;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub const RETENTION_SECONDS: u64 = 24 * 60 * 60;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChainNode {
    pub task_path: String,
    pub identity: String,
    pub successor: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Receipt {
    pub schema_version: u8,
    #[serde(rename = "type")]
    pub kind: String,
    pub event_id: String,
    pub origin: String,
    pub workspace_root: PathBuf,
    pub task_path: String,
    pub task_id: String,
    pub commit: String,
    pub sequence: u64,
    pub published_at: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PendingPublicationRequest {
    pub schema_version: u8,
    #[serde(rename = "type")]
    pub kind: String,
    pub request_id: String,
    pub origin: Option<String>,
    pub workspace_root: String,
    pub task_identity: [u64; 2],
    pub result: serde_json::Value,
    pub failure: String,
}

impl PendingPublicationRequest {
    pub fn matches_origin(&self, origin: &str, workspace: &str) -> bool {
        self.schema_version == 1
            && self.kind == "task-publication-pending"
            && matches!(self.request_id.len(), 40 | 64)
            && self
                .request_id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            && self.origin.as_deref() == Some(origin)
            && self.workspace_root == workspace
            && self
                .result
                .get("commit")
                .and_then(serde_json::Value::as_str)
                == Some(&self.request_id)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReadyRequest {
    pub schema_version: u8,
    pub publication_id: String,
    pub task_path: String,
    pub digest: String,
    #[serde(default)]
    pub chain_snapshot: Option<Vec<ChainNode>>,
}

fn present_value<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartModel {
    pub provider: String,
    pub id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartSelection {
    #[serde(
        default,
        deserialize_with = "present_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub model: Option<StartModel>,
    #[serde(
        default,
        deserialize_with = "present_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub thinking_level: Option<String>,
}

impl StartModel {
    pub fn valid(&self) -> bool {
        let identifier = |value: &str, limit: usize, slash: bool| {
            !value.is_empty()
                && value.len() <= limit
                && value.bytes().all(|c| {
                    c.is_ascii_alphanumeric() || b"._:@+-".contains(&c) || (slash && c == b'/')
                })
        };
        identifier(&self.provider, 128, false) && identifier(&self.id, 256, true)
    }
}

impl StartSelection {
    pub fn valid_shape(&self) -> bool {
        (self.model.is_some() || self.thinking_level.is_some())
            && self.model.as_ref().is_none_or(StartModel::valid)
    }
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartRequest {
    pub task_start: u8,
    pub id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub operator_message_id: String,
    #[serde(
        default,
        deserialize_with = "present_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub coordinator_grant_id: Option<String>,
    pub target: String,
    pub target_identity: String,
    pub action: String,
    pub snapshot: Vec<ChainNode>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub no_subscribe: bool,
    #[serde(
        default,
        deserialize_with = "present_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub selection: Option<StartSelection>,
    #[serde(
        default,
        deserialize_with = "present_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub review_request: Option<String>,
}

impl StartRequest {
    pub fn side_session_action(&self) -> Option<&str> {
        matches!(self.action.as_str(), "review" | "friction").then_some(&self.action)
    }

    pub fn valid_review_request(&self) -> bool {
        match &self.review_request {
            Some(text) => self.action == "review" && !text.trim().is_empty() && text.len() <= 8192,
            None => self.action != "review",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoordinatorGrant {
    pub session_id: String,
    pub grant_id: String,
}

#[derive(PartialEq, Eq)]
pub struct ResumeBinding {
    pub run_id: String,
    pub previous_rpc: String,
    pub session_path: String,
}

#[derive(Clone)]
pub struct EarlierWorker {
    pub session_id: String,
    pub transcript: String,
}

pub struct StartAttempt {
    pub earlier_worker: Option<EarlierWorker>,
    pub request: StartRequest,
    pub coordinator: Option<CoordinatorGrant>,
    pub resume: Option<ResumeBinding>,
    pub status: String,
    pub launch_identity: Option<(String, String)>,
}

pub fn valid_request_id(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|c| c.is_ascii_hexdigit())
}

pub fn ready_outcome(outcome: Option<&str>) -> &'static str {
    match outcome {
        Some("started") => "started",
        Some("skipped") => "skipped",
        _ => "uncertain",
    }
}

pub fn reconcile_result_identity_is_valid(
    state: Option<&str>,
    commit: Option<&str>,
    request: Option<&str>,
) -> bool {
    commit.is_some()
        && request.is_some()
        && match state {
            Some("published") => true,
            Some("pending" | "uncertain") => request == commit,
            _ => false,
        }
}

#[cfg(test)]
mod pending_tests;
