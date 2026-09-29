//! Native-owned check evidence is distinct from a worker's recovery assertion.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum CheckKind {
    Focused,
    FinalValidation,
    Smoke,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Requirement {
    pub id: String,
    pub kind: CheckKind,
    pub repository: String,
    pub argv: Vec<String>,
}

impl Requirement {
    pub fn valid(&self) -> bool {
        let name = |value: &str| {
            !value.is_empty()
                && value.len() <= 80
                && value
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
        };
        name(&self.id)
            && name(&self.repository)
            && !self.argv.is_empty()
            && self.argv.len() <= 64
            && self
                .argv
                .iter()
                .all(|arg| !arg.is_empty() && arg.len() <= 4096 && !arg.contains('\0'))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoveryContract {
    pub schema_version: u8,
    pub requirements: Vec<Requirement>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckReport {
    pub revision: String,
    pub log_path: String,
    pub outcome: crate::task::local_validation::CheckOutcome,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoveryRequest {
    pub task_recover: u8,
    pub id: String,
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
    #[serde(default)]
    pub requirement: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<Requirement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<CheckReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supersedes_legacy: Option<String>,
    #[serde(default)]
    pub cancel_smoke: Option<String>,
    #[serde(default)]
    pub operator_message_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckReceipt {
    pub request_id: String,
    pub task_path: String,
    pub run_id: String,
    pub rpc_session_id: String,
    pub session_path: String,
    pub requirement: Requirement,
    pub worktree: String,
    pub revision: String,
    pub failure_generation: u64,
    pub passed: bool,
    pub log_path: String,
}
