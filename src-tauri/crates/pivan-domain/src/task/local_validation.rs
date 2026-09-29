//! Versioned local observations. Execution ownership and delivery are separate facts.
use crate::task_authority::recovery::Requirement;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CheckOutcome {
    Incomplete,
    Failed,
    Passed,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CheckProvenance {
    NativeExecution,
    WorkerReport,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalCheckObservation {
    pub request_id: String,
    pub requirement_id: String,
    pub task_path: String,
    pub run_id: String,
    pub rpc_session_id: String,
    pub session_path: String,
    pub worktree: String,
    pub revision: String,
    pub log_path: String,
    pub observed_at: String,
    pub failure_generation: u64,
    pub outcome: CheckOutcome,
    pub provenance: CheckProvenance,
    pub supersedes_legacy: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalValidation {
    pub version: u8,
    /// Digest of the archived generic failure, never an invented passing receipt.
    pub legacy_failure: Option<String>,
    pub requirements: Vec<Requirement>,
    /// Append-only: initial incomplete observation followed by the actual outcome.
    pub observations: Vec<LocalCheckObservation>,
}

impl Default for LocalValidation {
    fn default() -> Self {
        Self {
            version: 1,
            legacy_failure: None,
            requirements: Vec::new(),
            observations: Vec::new(),
        }
    }
}

impl LocalValidation {
    pub fn validate(&self) -> Result<(), String> {
        use std::collections::BTreeSet;
        let mut ids = BTreeSet::new();
        if self.version != 1 || self.requirements.len() > 64 || self.observations.len() > 1024 {
            return Err(
                "Unsupported or exhausted local validation journal; preserve evidence".into(),
            );
        }
        for requirement in &self.requirements {
            if !requirement.valid() || !ids.insert(&requirement.id) {
                return Err("Invalid or duplicate local check definition".into());
            }
        }
        let digest =
            |v: &str, length| v.len() == length && v.bytes().all(|b| b.is_ascii_hexdigit());
        if self.legacy_failure.as_ref().is_some_and(|v| !digest(v, 64)) {
            return Err("Invalid legacy failure reference".into());
        }
        for observation in &self.observations {
            if !ids.contains(&observation.requirement_id)
                || !digest(&observation.request_id, 64)
                || !digest(&observation.revision, 40)
                || [
                    &observation.task_path,
                    &observation.run_id,
                    &observation.rpc_session_id,
                    &observation.session_path,
                    &observation.worktree,
                    &observation.log_path,
                ]
                .iter()
                .any(|v| v.is_empty() || v.len() > 4096 || v.contains('\0'))
                || chrono::DateTime::parse_from_rfc3339(&observation.observed_at).is_err()
                || observation
                    .supersedes_legacy
                    .as_ref()
                    .is_some_and(|v| Some(v) != self.legacy_failure.as_ref())
            {
                return Err("Invalid local check observation or provenance binding".into());
            }
        }
        Ok(())
    }
}
