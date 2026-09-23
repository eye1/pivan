//! Retained successor wire records. Deserialization supplies evidence only;
//! native ledger locking and current declaration/identity checks remain required.
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Binding {
    pub schema_version: u8,
    pub workspace_root: String,
    pub predecessor: String,
    pub successor: String,
    pub revision: String,
    pub request_id: String,
    pub predecessor_identity: String,
    pub successor_identity: String,
    pub run_id: String,
    pub rpc_session_id: String,
    pub session_path: String,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edge {
    pub predecessor: String,
    pub successor: String,
    pub revision: String,
    pub predecessor_identity: String,
    pub successor_identity: String,
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub declared: bool,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Run {
    pub binding: Binding,
    pub channel: String,
    pub status: String,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub attempt_rpc: Option<String>,
    #[serde(default)]
    pub attempt_session: Option<String>,
    pub released: bool,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Ledger {
    pub edges: Vec<Edge>,
    pub runs: Vec<Run>,
}
