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
    HelperExecution,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sequence: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub log_digest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<std::collections::BTreeMap<String, String>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LocalValidationExceptionKind {
    OperatorApprovedFinalValidationException,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LocalValidationExceptionReason {
    DeterministicValidationEnvironmentFailure,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LocalValidationExceptionApprovalSource {
    OperatorMessage,
    TaskState,
    Trace,
    Kanban,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LocalValidationExceptionEvidenceKind {
    FocusedRepeat,
    DiagnosticLog,
    ToolSelectionProof,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LocalValidationExceptionScope {
    Publication,
    MergeClose,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalValidationExceptionApproval {
    pub source: LocalValidationExceptionApprovalSource,
    pub summary: String,
    pub recorded_at: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalValidationExceptionEvidence {
    pub kind: LocalValidationExceptionEvidenceKind,
    pub path: String,
    pub summary: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalValidationException {
    pub version: u8,
    pub id: String,
    pub kind: LocalValidationExceptionKind,
    pub repository: String,
    pub requirement_id: String,
    pub revision: String,
    pub reason: LocalValidationExceptionReason,
    pub failed_observation: String,
    pub operator_approval: LocalValidationExceptionApproval,
    pub supporting_evidence: Vec<LocalValidationExceptionEvidence>,
    pub allowed_scopes: Vec<LocalValidationExceptionScope>,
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub exceptions: Vec<LocalValidationException>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legacy_journal: Option<Box<LocalValidation>>,
}

impl Default for LocalValidation {
    fn default() -> Self {
        Self {
            version: 1,
            legacy_failure: None,
            requirements: Vec::new(),
            observations: Vec::new(),
            exceptions: Vec::new(),
            legacy_journal: None,
        }
    }
}

impl LocalValidation {
    pub fn validate(&self) -> Result<(), String> {
        use std::collections::BTreeSet;
        let mut ids = BTreeSet::new();
        if !matches!(self.version, 1 | 2)
            || self.requirements.len() > 64
            || self.observations.len() > 1024
        {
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
        let mut observation_ids = BTreeSet::new();
        for (index, observation) in self.observations.iter().enumerate() {
            if self.version == 2 {
                if observation.sequence != Some(index as u64 + 1)
                    || !observation
                        .log_digest
                        .as_ref()
                        .is_some_and(|v| digest(v, 64))
                    || !observation
                        .execution_id
                        .as_ref()
                        .is_some_and(|v| digest(v, 64))
                    || observation
                        .environment
                        .as_ref()
                        .is_none_or(|e| e.values().any(|v| v.len() > 4096 || v.contains('\0')))
                    || !observation_ids.insert(&observation.request_id)
                {
                    return Err("Invalid durable observation ordering/digest/identity".into());
                }
            } else if observation.sequence.is_some()
                || observation.log_digest.is_some()
                || observation.execution_id.is_some()
                || observation.environment.is_some()
                || observation.provenance == CheckProvenance::HelperExecution
            {
                return Err("Durable observation fields require journal2".into());
            }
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
        if let Some(legacy) = &self.legacy_journal {
            if self.version != 2 || legacy.version != 1 || legacy.legacy_journal.is_some() {
                return Err("Only journal2 can retain an unchanged journal1 adapter".into());
            }
            legacy.validate()?;
        }
        let mut exception_ids = BTreeSet::new();
        for exception in &self.exceptions {
            if exception.version != 1
                || !exception_ids.insert(&exception.id)
                || exception.id.is_empty()
                || exception.id.len() > 80
                || exception.repository.is_empty()
                || exception.requirement_id.is_empty()
                || !digest(&exception.revision, 40)
                || !digest(&exception.failed_observation, 64)
                || exception.allowed_scopes.is_empty()
                || exception.allowed_scopes.len() > 2
                || exception.supporting_evidence.is_empty()
                || exception.supporting_evidence.len() > 16
                || exception.operator_approval.summary.is_empty()
                || exception.operator_approval.summary.len() > 4096
                || chrono::DateTime::parse_from_rfc3339(&exception.operator_approval.recorded_at)
                    .is_err()
            {
                return Err("Invalid local validation exception".into());
            }
            if exception.supporting_evidence.iter().any(|evidence| {
                evidence.path.is_empty()
                    || evidence.path.len() > 4096
                    || evidence.summary.is_empty()
                    || evidence.summary.len() > 4096
            }) {
                return Err("Invalid local validation exception evidence".into());
            }
            let requirement = self
                .requirements
                .iter()
                .find(|requirement| requirement.id == exception.requirement_id)
                .ok_or("Validation exception targets an unknown requirement")?;
            if requirement.repository != exception.repository
                || !matches!(
                    requirement.kind,
                    crate::task_authority::recovery::CheckKind::FinalValidation
                )
                || !self.observations.iter().any(|observation| {
                    observation.request_id == exception.failed_observation
                        && observation.requirement_id == exception.requirement_id
                        && observation.revision == exception.revision
                        && !matches!(observation.outcome, CheckOutcome::Passed)
                })
            {
                return Err("Validation exception must cite a failed final observation".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod durable_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn durable_roundtrip_retains_original_actor_and_writer_order() {
        let value = json!({"version":2,"legacyFailure":null,
            "requirements":[{"id":"final","kind":"final-validation","repository":"fixture","argv":["true"]}],
            "observations":[{"requestId":"a".repeat(64),"executionId":"a".repeat(64),"requirementId":"final",
                "taskPath":"/fixture/task","runId":"original-run","rpcSessionId":"original-rpc","sessionPath":"/old-session",
                "worktree":"/fixture/source","revision":"b".repeat(40),"logPath":"/fixture/log","logDigest":"c".repeat(64),
                "sequence":1,"environment":{},"observedAt":"2026-10-01T01:00:00Z","failureGeneration":0,
                "outcome":"passed","provenance":"helper-execution","supersedesLegacy":null}]});
        let mut journal: LocalValidation = serde_json::from_value(value.clone()).unwrap();
        journal.validate().unwrap();
        assert_eq!(serde_json::to_value(&journal).unwrap(), value);
        journal.observations[0].sequence = Some(2);
        assert!(journal.validate().unwrap_err().contains("ordering"));
        journal.observations[0].sequence = Some(1);
        journal.observations.push(journal.observations[0].clone());
        assert!(journal.validate().is_err());
        journal.observations.pop();
        journal.version = 1;
        assert!(journal.validate().is_err());
    }

    #[test]
    fn legacy_history_is_an_unchanged_explicit_adapter() {
        let legacy = LocalValidation {
            legacy_failure: Some("f".repeat(64)),
            ..Default::default()
        };
        let journal = LocalValidation {
            version: 2,
            legacy_journal: Some(Box::new(legacy.clone())),
            ..Default::default()
        };
        journal.validate().unwrap();
        let restored: LocalValidation =
            serde_json::from_value(serde_json::to_value(journal).unwrap()).unwrap();
        assert_eq!(restored.legacy_journal.as_deref(), Some(&legacy));
    }
}
