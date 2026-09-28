//! Wire evidence is an observation, never an executable permission or lease.
pub mod continuation;
pub mod recovery;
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
pub struct ReadyRequest {
    pub schema_version: u8,
    pub publication_id: String,
    pub task_path: String,
    pub digest: String,
    #[serde(default)]
    pub chain_snapshot: Option<Vec<ChainNode>>,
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
