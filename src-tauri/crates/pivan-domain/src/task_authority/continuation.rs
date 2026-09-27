//! Same-worker intent is distinct from worker launch or checkpoint declarations.
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContinueRequest {
    pub task_continue: u8,
    pub id: String,
    pub operator_message_id: String,
    pub target: String,
    pub target_identity: String,
    pub run_id: String,
    pub rpc_session_id: String,
    pub session_path: String,
    pub checklist_sha256: String,
    pub kanban_sha256: String,
    pub phase: String,
    pub next_action: String,
    pub evidence: String,
}
