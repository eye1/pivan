//! Wire evidence is an observation, never an executable permission or lease.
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

/// Pending creation evidence is distinct from the publication-v1 receipt and consent.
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
            && self.result["commit"].as_str() == Some(&self.request_id)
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

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartModel {
    pub provider: String,
    pub id: String,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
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

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartRequest {
    pub task_start: u8,
    pub id: String,
    pub operator_message_id: String,
    pub target: String,
    pub target_identity: String,
    pub action: String,
    pub snapshot: Vec<ChainNode>,
    #[serde(
        default,
        deserialize_with = "present_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub selection: Option<StartSelection>,
}

/// Exact merge-control request; only a live native origin can submit it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeControlRequest {
    pub merge_control: u8,
    pub id: String,
    pub operator_message_id: String,
    pub target: PathBuf,
    pub target_identity: String,
    pub request_id: String,
    pub action: String,
    pub expected_head: String,
    pub base_branch: String,
    pub generation: String,
}

/// Deliberate exact delayed-merge handoff; native supplies session provenance.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeHandoffRequest {
    pub merge_handoff: u8,
    pub id: String,
    pub target: PathBuf,
    pub target_identity: String,
    pub request_id: String,
    pub expected_head: String,
    pub base_branch: String,
    pub generation: String,
    pub repository: String,
    pub pr_number: String,
    pub pending_refusal: String,
}

// Deliberately not Clone or serializable. Native Channel owns this live attempt;
// retained outcome JSON is evidence, not a way to reconstruct launch authority.
pub struct StartAttempt {
    pub request: StartRequest,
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

#[cfg(test)]
mod pending_tests {
    use super::PendingPublicationRequest;
    use serde_json::Value;

    #[test]
    fn pending_evidence_is_strict_and_origin_bound_not_a_receipt() {
        let raw: Value = serde_json::from_str(r#"{"schemaVersion":1,"type":"task-publication-pending",
            "requestId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","origin":"origin","workspaceRoot":"/fixture",
            "taskIdentity":[1,2],"result":{"commit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},
            "failure":"original push refused"}"#).unwrap();
        let request: PendingPublicationRequest = serde_json::from_value(raw.clone()).unwrap();
        assert!(request.matches_origin("origin", "/fixture"));
        assert!(!request.matches_origin("foreign", "/fixture"));
        assert!(!request.matches_origin("origin", "/other"));
        let mut extra = raw.clone();
        extra["published"] = Value::Bool(true);
        assert!(serde_json::from_value::<PendingPublicationRequest>(extra).is_err());
        let mut mismatched = raw;
        mismatched["result"]["commit"] = Value::String("b".repeat(40));
        let request: PendingPublicationRequest = serde_json::from_value(mismatched).unwrap();
        assert!(!request.matches_origin("origin", "/fixture"));
    }
}
