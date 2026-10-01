//! Ordinary check observations and exact-owner legacy reconciliation use the
//! existing channel and writer fence. Neither operation starts another worker.
use super::{digest, execution, now, read, same_execution, write, Channel, CheckJob, Snapshot};
use pivan_application::task_authority::local_validation as lifecycle;
use pivan_domain::task::local_validation::{
    CheckOutcome, CheckProvenance, LocalCheckObservation, LocalValidation,
};
use pivan_domain::task_authority::recovery::CheckKind;
use serde_json::{json, Value};
use std::{fs, path::Path};

impl Channel {
    fn ordinary_candidate(&self, snapshot: &Snapshot) -> Result<Value, String> {
        let original: Value =
            serde_json::from_str(&snapshot.metadata).map_err(|e| e.to_string())?;
        let legacy = lifecycle::legacy_local_failure(&original).then(|| digest(&snapshot.metadata));
        let mut candidate = lifecycle::reconcile(&original, legacy, &now())?;
        if original["schemaVersion"] == 1 {
            let mut journal: LocalValidation =
                serde_json::from_value(candidate["localValidation"].clone())
                    .map_err(|e| e.to_string())?;
            if let Some(contract) = &self.recovery.contract {
                journal.requirements = contract.requirements.clone();
            }
            candidate["localValidation"] =
                serde_json::to_value(journal).map_err(|e| e.to_string())?;
        }
        Ok(candidate)
    }

    fn persist_ordinary(
        &mut self,
        id: &str,
        snapshot: &Snapshot,
        candidate: &Value,
    ) -> Result<(), String> {
        let journal: LocalValidation = serde_json::from_value(candidate["localValidation"].clone())
            .map_err(|e| e.to_string())?;
        journal.validate()?;
        self.persist_recovery(id, snapshot, candidate)?;
        self.recovery.validation = Some(journal);
        Ok(())
    }

    pub(super) fn prepare_ordinary_check(
        &mut self,
        workspace: &Path,
        id: &str,
    ) -> Result<CheckJob, String> {
        if workspace != self.context.workspace_root {
            return Err("Check workspace changed".into());
        }
        let lease = crate::task_resource_fence::admit(workspace)?;
        let task = Path::new(self.context.task_path.as_deref().ok_or("No task binding")?);
        lease.record_write(workspace, &task.join("kanban.json"))?;
        let snapshot = self.recovery_snapshot()?;
        let request = self.recovery_request(id, "check", &snapshot)?;
        if request.cancel_smoke.is_some() || request.operator_message_id.is_some() {
            return Err("Ordinary check execution cannot waive a requirement".into());
        }
        let mut candidate = self.ordinary_candidate(&snapshot)?;
        let mut journal: LocalValidation =
            serde_json::from_value(candidate["localValidation"].clone())
                .map_err(|e| e.to_string())?;
        let requirement = match request.check.clone() {
            Some(check) if request.requirement.as_ref() == Some(&check.id) && check.valid() => {
                check
            }
            Some(_) => return Err("Invalid ordinary command/check identity".into()),
            None => journal
                .requirements
                .iter()
                .find(|r| Some(&r.id) == request.requirement.as_ref())
                .cloned()
                .ok_or("Unknown check; declare its id, purpose, repository and command")?,
        };
        if let Some(existing) = journal.requirements.iter().find(|r| r.id == requirement.id) {
            if existing != &requirement {
                return Err(format!(
                    "Check definition changed for requirement '{}'; requirement IDs are immutable. Rerun the existing kind/repository/argv unchanged to supersede that requirement, or declare a new --requirement for a different command or purpose. Focused diagnostics cannot replace final-validation or smoke evidence.",
                    requirement.id
                ));
            }
        } else {
            journal.requirements.push(requirement.clone());
        }
        if request.supersedes_legacy.is_some()
            && (request.supersedes_legacy != journal.legacy_failure
                || requirement.kind != CheckKind::FinalValidation)
        {
            return Err(
                "Legacy supersession requires the exact archived failure and final validation"
                    .into(),
            );
        }
        let worktree = self
            .recovery_scratch()?
            .join("source-worktrees")
            .join(&requirement.repository)
            .canonicalize()
            .map_err(|_| "Missing task-owned source alias; run task-source-setup")?;
        let revision = execution::revision(&worktree)?;
        let scratch = self.recovery_scratch()?.join("recovery");
        fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
        let log = if let Some(report) = &request.report {
            let log = Path::new(&report.log_path)
                .canonicalize()
                .map_err(|_| "Reported check log missing")?;
            if report.revision != revision
                || !log.starts_with(
                    self.recovery_scratch()?
                        .canonicalize()
                        .map_err(|e| e.to_string())?,
                )
                || !log.is_file()
            {
                return Err("Reported check requires current clean source revision and task-scratch log; reports are not native execution proof".into());
            }
            log
        } else {
            scratch.join(format!("check-{id}.log"))
        };
        let mut job = CheckJob {
            id: id.into(),
            snapshot: snapshot.clone(),
            requirement,
            worktree,
            revision,
            log,
            workspace: workspace.into(),
            cancelled: self.recovery.cancelled.clone(),
            supersedes_legacy: request.supersedes_legacy.clone(),
            report: request.report.clone(),
        };
        journal
            .observations
            .push(self.observation(&job, CheckOutcome::Incomplete, &journal));
        candidate["localValidation"] = serde_json::to_value(journal).map_err(|e| e.to_string())?;
        if read(&self.directory.join(format!("check-{id}.json")))?
            != serde_json::to_value(&request).map_err(|e| e.to_string())?
        {
            return Err("Concurrent check request edit".into());
        }
        self.recovery.consumed.insert(id.into());
        self.persist_ordinary(id, &snapshot, &candidate)?;
        job.snapshot = self.recovery_snapshot()?;
        self.recovery.pending = Some(id.into());
        write(
            &self.directory.join(format!("outcome-{id}.json")),
            &json!({"status":"checking","requestId":id}),
        )?;
        Ok(job)
    }

    fn observation(
        &self,
        job: &CheckJob,
        outcome: CheckOutcome,
        journal: &LocalValidation,
    ) -> LocalCheckObservation {
        let previous = journal
            .observations
            .iter()
            .map(|o| o.failure_generation)
            .max()
            .unwrap_or(0);
        let generation = previous
            + u64::from(
                outcome != CheckOutcome::Passed
                    && journal.observations.iter().any(|o| o.request_id == job.id),
            );
        LocalCheckObservation {
            request_id: job.id.clone(),
            requirement_id: job.requirement.id.clone(),
            task_path: self.context.task_path.clone().unwrap_or_default(),
            run_id: self.context.run_id.clone().unwrap_or_default(),
            rpc_session_id: self.context.rpc_session_id.clone(),
            session_path: self.context.session_path.clone().unwrap_or_default(),
            worktree: job.worktree.to_string_lossy().into(),
            revision: job.revision.clone(),
            log_path: job.log.to_string_lossy().into(),
            observed_at: now(),
            failure_generation: generation,
            outcome,
            provenance: if job.report.is_some() {
                CheckProvenance::WorkerReport
            } else {
                CheckProvenance::NativeExecution
            },
            supersedes_legacy: job.supersedes_legacy.clone(),
            sequence: None,
            log_digest: None,
            execution_id: None,
            environment: None,
        }
    }

    pub(super) fn finish_ordinary_check(
        &mut self,
        job: &CheckJob,
        execution: Result<bool, String>,
    ) -> Result<Value, String> {
        let workspace = self.context.workspace_root.clone();
        let lease = crate::task_resource_fence::admit(&workspace)?;
        let task = Path::new(self.context.task_path.as_deref().ok_or("No task binding")?);
        lease.record_write(&workspace, &task.join("kanban.json"))?;
        let snapshot = self.recovery_snapshot()?;
        if self.recovery.pending.as_deref() != Some(&job.id)
            || !same_execution(&job.snapshot, &snapshot)?
        {
            return Err(
                "Check completed against stale task state; incomplete observation retained".into(),
            );
        }
        let mut candidate: Value =
            serde_json::from_str(&snapshot.metadata).map_err(|e| e.to_string())?;
        let mut journal = self
            .recovery
            .validation
            .clone()
            .ok_or("Missing native check journal")?;
        let outcome = match &execution {
            Ok(true)
                if execution::revision(&job.worktree).as_deref() == Ok(job.revision.as_str()) =>
            {
                CheckOutcome::Passed
            }
            Ok(false) => CheckOutcome::Failed,
            _ => CheckOutcome::Incomplete,
        };
        let observation = self.observation(job, outcome, &journal);
        let passed = observation.outcome == CheckOutcome::Passed;
        journal.observations.push(observation.clone());
        candidate["localValidation"] = serde_json::to_value(journal).map_err(|e| e.to_string())?;
        candidate["lastUpdated"] = json!(now());
        self.persist_ordinary(&format!("{}-result", job.id), &snapshot, &candidate)?;
        Ok(
            json!({"status":"evidence-recorded","passed":passed,"receipt":observation,"diagnostic":execution.err()}),
        )
    }

    pub(super) fn reconcile_ordinary_worker(&mut self, id: &str) -> Result<Value, String> {
        let workspace = self.context.workspace_root.clone();
        let lease = crate::task_resource_fence::admit(&workspace)?;
        let task = Path::new(self.context.task_path.as_deref().ok_or("No task binding")?);
        lease.record_write(&workspace, &task.join("kanban.json"))?;
        let snapshot = self.recovery_snapshot()?;
        let request = self.recovery_request(id, "recover", &snapshot)?;
        let metadata: Value =
            serde_json::from_str(&snapshot.metadata).map_err(|e| e.to_string())?;
        if metadata["schemaVersion"] == 3 {
            return Err("Schema-v3 phase bookkeeping uses task-state checkpoint; task-recover is a legacy adapter, not phase authority".into());
        }
        if request.requirement.is_some()
            || request.check.is_some()
            || request.report.is_some()
            || request.supersedes_legacy.is_some()
            || request.operator_message_id.is_some()
            || request.cancel_smoke.is_some()
        {
            return Err("Repair reconciliation cannot record a pass or waive a requirement".into());
        }
        let lane = match request.phase.as_str() {
            "implementation" => "Coding",
            "qa" => "QA",
            "review-pr" => "Review/PR",
            "integrate" => "Integrate",
            _ => return Err("Unsupported repair phase".into()),
        };
        if request.next_action.trim().is_empty()
            || request.evidence.trim().is_empty()
            || request.next_action.len() > 4096
            || request.evidence.len() > 4096
        {
            return Err("Repair reconciliation requires bounded next action and evidence".into());
        }
        let mut candidate = self.ordinary_candidate(&snapshot)?;
        candidate["currentLane"] = json!(lane);
        candidate["substate"] = json!("Running");
        candidate["handoffNextAction"] = json!(request.next_action);
        candidate["handoffEvidence"] = json!(request.evidence);
        self.recovery.consumed.insert(id.into());
        self.persist_ordinary(id, &snapshot, &candidate)?;
        Ok(
            json!({"status":"applied","requestId":id,"taskPath":request.target,"runId":request.run_id,
            "message":"Same-worker repair bookkeeping available; local evidence and delivery gates remain",
            "legacyFailure":candidate["localValidation"]["legacyFailure"]}),
        )
    }
}
