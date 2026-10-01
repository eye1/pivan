//! Native check provenance and same-worker recovery. No record on disk is consent.
mod execution;
mod ordinary;
#[cfg(test)]
mod tests;
use super::{read, write, Channel};
pub(crate) use execution::CheckJob;
use pivan_application::task_authority::recovery as policy;
use pivan_domain::task_authority::{
    recovery::{CheckKind, CheckReceipt, RecoveryContract, RecoveryRequest},
    valid_request_id,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

#[derive(Clone, PartialEq, Eq)]
struct Snapshot {
    identity: String,
    checklist: String,
    metadata: String,
}

pub(super) struct Recovery {
    contract: Option<RecoveryContract>,
    validation: Option<pivan_domain::task::local_validation::LocalValidation>,
    authority: Value,
    identity: Option<String>,
    failure: Option<Snapshot>,
    generation: u64,
    receipts: BTreeMap<String, CheckReceipt>,
    messages: BTreeMap<String, Snapshot>,
    consumed: BTreeSet<String>,
    pending: Option<String>,
    uncertain: bool,
    cancelled: Arc<AtomicBool>,
}

impl Recovery {
    pub(super) fn bound(task: Option<&str>, metadata: Option<&Value>) -> Self {
        let contract = task
            .and_then(|task| read(&Path::new(task).join("content/recovery-contract.json")).ok())
            .and_then(|value| serde_json::from_value::<RecoveryContract>(value).ok())
            .filter(|value| policy::validate_contract(value).is_ok());
        Self {
            contract,
            validation: metadata
                .and_then(|v| serde_json::from_value(v["localValidation"].clone()).ok()),
            authority: metadata.map(policy::authority).unwrap_or(Value::Null),
            identity: task
                .and_then(|task| crate::task_successor::directory_identity(Path::new(task)).ok()),
            failure: None,
            generation: 0,
            receipts: BTreeMap::new(),
            messages: BTreeMap::new(),
            consumed: BTreeSet::new(),
            pending: None,
            uncertain: false,
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }
    pub(super) fn invalidate(&mut self) {
        self.identity = None;
        self.messages.clear();
        self.cancelled.store(true, Ordering::Release);
    }
}

fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}
fn text(path: &Path) -> Result<String, String> {
    super::continuation::text(path)
}
fn checklist_status(checklist: &str) -> &str {
    checklist
        .lines()
        .find_map(|line| line.strip_prefix("## Status:").map(str::trim))
        .unwrap_or("unknown")
}
fn recovery_route_guidance(snapshot: &Snapshot) -> String {
    let metadata: Value = serde_json::from_str(&snapshot.metadata).unwrap_or(Value::Null);
    let lane = metadata["currentLane"].as_str().unwrap_or("unknown");
    let substate = metadata["substate"].as_str().unwrap_or("unknown");
    let run_state = metadata["scheduler"]["runState"]
        .as_str()
        .unwrap_or("unknown");
    let status = checklist_status(&snapshot.checklist);
    let route = if lane == "Review/PR"
        && substate == "Needs operator"
        && run_state == "needs-operator"
    {
        "operator gate detected; use task-continue after explicit same-conversation operator resolution"
    } else if lane == "Review/PR" && substate == "Validation failed" && run_state == "failed" {
        "use task-check/task-recover only for exact native-recorded required-check or legacy local-failure evidence; stale, focused or unregistered failures remain refused"
    } else if run_state == "running" {
        "worker is running; record task-check evidence and continue checkpoint flow after bounded repair"
    } else {
        "disconnected unfinished tasks use Resume; terminal tasks, failed guardrails/CI and unknown failures are not same-worker repair cases"
    };
    format!(
        "Current task state: status={status}, lane={lane}, substate={substate}, runState={run_state}. Next route: {route}."
    )
}
use super::continuation::metadata_text;
fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

// Mutable cost/PR/CI observations are preserved from the latest snapshot. The
// caller separately revalidates identity, frozen authority and all current gates.
// Another current failure or changed checklist is never silently superseded.
fn same_execution(before: &Snapshot, after: &Snapshot) -> Result<bool, String> {
    if before.identity != after.identity || before.checklist != after.checklist {
        return Ok(false);
    }
    let before: Value = serde_json::from_str(&before.metadata).map_err(|e| e.to_string())?;
    let after: Value = serde_json::from_str(&after.metadata).map_err(|e| e.to_string())?;
    Ok(["currentLane", "substate", "handoffEvidence", "pushback"]
        .iter()
        .all(|key| before[key] == after[key])
        && ["runState", "lastOutcome", "stopReason"]
            .iter()
            .all(|key| before["scheduler"][key] == after["scheduler"][key]))
}

impl Channel {
    fn recovery_scratch(&self) -> Result<PathBuf, String> {
        let task = Path::new(self.context.task_path.as_deref().ok_or("No task binding")?);
        let epic = task
            .parent()
            .and_then(Path::file_name)
            .and_then(|s| s.to_str())
            .and_then(|s| s.get(..5))
            .ok_or("Invalid epic")?;
        let id = task
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.get(..5))
            .ok_or("Invalid task")?;
        Ok(self.context.workspace_root.join("tmp").join(epic).join(id))
    }

    fn recovery_snapshot(&self) -> Result<Snapshot, String> {
        if self.invalidated
            || !matches!(self.context.task_recover, Some(1 | 2))
            || self.recovery.uncertain
            || self.recovery.cancelled.load(Ordering::Acquire)
        {
            return Err(
                "Native recovery unavailable or uncertain; do not replay or launch another worker"
                    .into(),
            );
        }
        let task = self
            .context
            .task_path
            .as_deref()
            .ok_or("No recovery task binding")?;
        super::canonical_target(&self.context.workspace_root, task)?;
        let identity = crate::task_successor::directory_identity(Path::new(task))?;
        if self.recovery.identity.as_ref() != Some(&identity) {
            return Err("Recovery task identity/assignment changed".into());
        }
        let contract_path = Path::new(task).join("content/recovery-contract.json");
        if self.context.task_recover == Some(1)
            || self.recovery.contract.is_some()
            || contract_path.exists()
        {
            let contract: RecoveryContract = serde_json::from_value(read(&contract_path)?)
                .map_err(|_| "Invalid recovery contract")?;
            if self.recovery.contract.as_ref() != Some(&contract) {
                return Err("Required-check contract missing or changed since fresh launch".into());
            }
        }
        let checklist = text(&Path::new(task).join("checklist.md"))?;
        let statuses: Vec<_> = checklist
            .lines()
            .filter_map(|line| line.strip_prefix("## Status:"))
            .collect();
        if statuses.len() != 1 {
            return Err("Ambiguous recovery task status".into());
        }
        let metadata = metadata_text(&Path::new(task).join("kanban.json"))?;
        let value: Value =
            serde_json::from_str(&metadata).map_err(|_| "Invalid recovery metadata")?;
        if value["localValidation"]["version"] == 2 {
            return Err("Durable evidence is script-owned: use task-evidence record/run. Native recovery is a journal1 compatibility adapter, not repair admission for this profile".into());
        }
        if self.context.task_recover == Some(2) {
            pivan_application::task_authority::local_validation::validate_repair(
                &value,
                statuses[0].trim(),
            )?;
            let journal = value
                .get("localValidation")
                .map(|v| serde_json::from_value(v.clone()))
                .transpose()
                .map_err(|_| "Invalid local validation journal")?;
            if journal != self.recovery.validation {
                return Err("Local validation evidence changed outside its native owner".into());
            }
        } else {
            policy::validate(&value, statuses[0].trim())?;
        }
        if policy::authority(&value) != self.recovery.authority {
            return Err("Applicable task authority changed since launch".into());
        }
        let scheduler = &value["scheduler"];
        if scheduler["taskPath"].as_str() != Some(task)
            || self.context.run_id.is_none()
            || scheduler["runId"].as_str() != self.context.run_id.as_deref()
            || scheduler["piSession"]
                .as_str()
                .and_then(|s| s.split_whitespace().next())
                != Some(&self.context.rpc_session_id)
            || self.context.session_path.is_none()
            || scheduler["piSessionPath"].as_str() != self.context.session_path.as_deref()
        {
            return Err("Recovery task/run/RPC/session ownership changed".into());
        }
        if self
            .recovery_scratch()?
            .join("checkpoint-incomplete.json")
            .exists()
        {
            return Err("Incomplete task write fences recovery".into());
        }
        Ok(Snapshot {
            identity,
            checklist,
            metadata,
        })
    }

    fn same_recorded_failure(&self, current: &Snapshot) -> Result<bool, String> {
        self.recovery
            .failure
            .as_ref()
            .map_or(Ok(false), |failure| same_execution(failure, current))
    }

    fn recovery_request(
        &self,
        id: &str,
        prefix: &str,
        snapshot: &Snapshot,
    ) -> Result<RecoveryRequest, String> {
        let request: RecoveryRequest =
            serde_json::from_value(read(&self.directory.join(format!("{prefix}-{id}.json")))?)
                .map_err(|_| "Invalid recovery request schema")?;
        if self.context.task_recover == Some(1)
            && (request.check.is_some()
                || request.report.is_some()
                || request.supersedes_legacy.is_some())
        {
            return Err(
                "Ordinary check/report fields require coordinated native capability 2".into(),
            );
        }
        if !valid_request_id(id)
            || request.id != id
            || Some(request.task_recover) != self.context.task_recover
            || self.context.task_path.as_deref() != Some(&request.target)
            || self.context.run_id.as_deref() != Some(&request.run_id)
            || self.context.rpc_session_id != request.rpc_session_id
            || self.context.session_path.as_deref() != Some(&request.session_path)
            || request.target_identity != snapshot.identity
            || request.checklist_sha256 != digest(&snapshot.checklist)
            || request.kanban_sha256 != digest(&snapshot.metadata)
        {
            return Err("Stale or foreign recovery request binding".into());
        }
        if self.recovery.consumed.contains(id)
            || self.recovery.consumed.len() >= 48
            || self.directory.join(format!("outcome-{id}.json")).exists()
            || self.recovery.pending.is_some()
        {
            return Err(
                "Recovery request consumed, busy or at capacity; inspect retained outcome".into(),
            );
        }
        Ok(request)
    }

    pub(crate) fn has_check_request(&self, id: &str) -> bool {
        valid_request_id(id) && self.directory.join(format!("check-{id}.json")).exists()
    }

    pub(crate) fn begin_check(&mut self, workspace: &Path, id: &str) -> Result<CheckJob, String> {
        let result = self.prepare_check(workspace, id);
        if let Err(message) = &result {
            let outcome = self.directory.join(format!("outcome-{id}.json"));
            if valid_request_id(id) && !outcome.exists() {
                write(&outcome, &json!({"status":"rejected","message":message}))?;
            }
        }
        result
    }

    fn prepare_check(&mut self, workspace: &Path, id: &str) -> Result<CheckJob, String> {
        if self.context.task_recover == Some(2) {
            return self.prepare_ordinary_check(workspace, id);
        }
        if workspace != self.context.workspace_root {
            return Err("Recovery workspace changed".into());
        }
        let lease = crate::task_resource_fence::admit(workspace)?;
        let task = Path::new(self.context.task_path.as_deref().ok_or("No task binding")?);
        lease.record_write(workspace, &task.join("kanban.json"))?;
        let snapshot = self.recovery_snapshot()?;
        if self.recovery.failure.is_some() {
            if !self.same_recorded_failure(&snapshot)? {
                return Err("Failure/requirements changed; no evidence backfill".into());
            }
        } else if serde_json::from_str::<Value>(&snapshot.metadata).map_err(|e| e.to_string())?
            ["scheduler"]["runState"]
            != "running"
        {
            return Err("Unregistered failure; native evidence cannot be backfilled".into());
        }
        let request = self.recovery_request(id, "check", &snapshot)?;
        if request.cancel_smoke.is_some() || request.operator_message_id.is_some() {
            return Err("Check execution grants no waiver".into());
        }
        let requirement = self
            .recovery
            .contract
            .as_ref()
            .ok_or("Missing captured required-check contract")?
            .requirements
            .iter()
            .find(|r| Some(&r.id) == request.requirement.as_ref())
            .ok_or("Unknown required check; focused/ad-hoc commands cannot satisfy the contract")?
            .clone();
        let worktree = self
            .recovery_scratch()?
            .join("source-worktrees")
            .join(&requirement.repository)
            .canonicalize()
            .map_err(|_| "Missing task source alias; run task-source-setup first")?;
        let revision = execution::revision(&worktree)?;
        let scratch = self.recovery_scratch()?.join("recovery");
        fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
        let log = scratch.join(format!("check-{id}.log"));
        let job = CheckJob {
            id: id.into(),
            snapshot,
            requirement,
            worktree,
            revision,
            log,
            workspace: workspace.to_path_buf(),
            cancelled: self.recovery.cancelled.clone(),
            supersedes_legacy: None,
            report: None,
        };
        self.recovery.consumed.insert(id.into());
        self.recovery.pending = Some(id.into());
        // Commitment before execution; retained checking outcome is never a pass.
        write(
            &self.directory.join(format!("outcome-{id}.json")),
            &json!({"status":"checking","requestId":id}),
        )?;
        Ok(job)
    }

    pub(crate) fn finish_check(
        &mut self,
        job: CheckJob,
        execution: Result<bool, String>,
    ) -> Result<Value, String> {
        let result = if self.context.task_recover == Some(2) {
            self.finish_ordinary_check(&job, execution)
        } else {
            self.finish_check_inner(&job, execution)
        };
        self.recovery.pending = None;
        let outcome = match result {
            Ok(value) => value,
            Err(message) => {
                json!({"status":if self.recovery.uncertain {"uncertain"} else {"rejected"},"message":message})
            }
        };
        write(
            &self.directory.join(format!("outcome-{}.json", job.id)),
            &outcome,
        )?;
        Ok(outcome)
    }

    fn finish_check_inner(
        &mut self,
        job: &CheckJob,
        execution: Result<bool, String>,
    ) -> Result<Value, String> {
        let workspace = self.context.workspace_root.clone();
        let lease = crate::task_resource_fence::admit(&workspace)?;
        lease.record_write(
            &workspace,
            &Path::new(self.context.task_path.as_deref().ok_or("No task binding")?)
                .join("kanban.json"),
        )?;
        let current = self.recovery_snapshot()?;
        if self.recovery.pending.as_deref() != Some(&job.id)
            || !same_execution(&job.snapshot, &current)?
        {
            return Err(
                "Check completed against stale ownership/task state; no receipt accepted".into(),
            );
        }
        let passed = execution.as_ref().is_ok_and(|passed| *passed)
            && execution::revision(&job.worktree).as_deref() == Ok(job.revision.as_str());
        if !passed {
            self.recovery.generation += 1;
            self.recovery.receipts.clear();
            let original: Value =
                serde_json::from_str(&current.metadata).map_err(|e| e.to_string())?;
            let candidate =
                policy::record_failure(&original, &job.requirement.id, &job.id, &now())?;
            self.persist_recovery(&job.id, &current, &candidate)?;
            self.recovery.failure = Some(self.recovery_snapshot()?);
        }
        let receipt = CheckReceipt {
            request_id: job.id.clone(),
            task_path: self.context.task_path.clone().ok_or("No task binding")?,
            run_id: self.context.run_id.clone().ok_or("No run binding")?,
            rpc_session_id: self.context.rpc_session_id.clone(),
            session_path: self
                .context
                .session_path
                .clone()
                .ok_or("No session binding")?,
            requirement: job.requirement.clone(),
            worktree: job.worktree.to_string_lossy().into(),
            revision: job.revision.clone(),
            failure_generation: self.recovery.generation,
            passed,
            log_path: job.log.to_string_lossy().into(),
        };
        write(
            &self
                .directory
                .join(format!("check-receipt-{}.json", job.id)),
            &receipt,
        )?;
        self.recovery
            .receipts
            .insert(job.requirement.id.clone(), receipt.clone());
        Ok(
            json!({"status":"evidence-recorded","passed":passed,"receipt":receipt,"diagnostic":execution.err()}),
        )
    }

    pub(super) fn observe_recovery_message(&mut self, message: &str) {
        self.recovery
            .messages
            .retain(|id, _| self.messages.contains(id));
        if let Ok(snapshot) = self.recovery_snapshot() {
            self.recovery.messages.insert(message.into(), snapshot);
        }
    }

    pub(super) fn recover_worker(&mut self, id: &str) -> Result<Value, String> {
        if self.directory.join(format!("outcome-{id}.json")).exists() {
            return Ok(json!({"status":"already-consumed"}));
        }
        let result = self.apply_recovery(id);
        let outcome = match result {
            Ok(value) => value,
            Err(message) => {
                json!({"status":if self.recovery.uncertain {"uncertain"} else {"rejected"},"message":message})
            }
        };
        write(&self.directory.join(format!("outcome-{id}.json")), &outcome)?;
        Ok(outcome)
    }

    fn apply_recovery(&mut self, id: &str) -> Result<Value, String> {
        if self.context.task_recover == Some(2) {
            return self.reconcile_ordinary_worker(id);
        }
        let workspace = self.context.workspace_root.clone();
        let lease = crate::task_resource_fence::admit(&workspace)?;
        lease.record_write(
            &workspace,
            &Path::new(self.context.task_path.as_deref().ok_or("No task binding")?)
                .join("kanban.json"),
        )?;
        let snapshot = self.recovery_snapshot()?;
        if !self.same_recorded_failure(&snapshot)? {
            return Err(format!(
                "No exact native-recorded recoverable failure; stale/unregistered evidence refused. {}",
                recovery_route_guidance(&snapshot)
            ));
        }
        let request = self.recovery_request(id, "recover", &snapshot)?;
        if request.requirement.is_some() {
            return Err("Recovery cannot redefine a required check".into());
        }
        let mut evidence = Vec::new();
        let contract = self
            .recovery
            .contract
            .as_ref()
            .ok_or("No captured contract")?;
        if let Some(cancel) = &request.cancel_smoke {
            let message = request
                .operator_message_id
                .as_ref()
                .ok_or("Smoke cancellation requires explicit native operator input")?;
            if !self.messages.contains(message)
                || self.recovery.messages.get(message) != Some(&snapshot)
                || !contract
                    .requirements
                    .iter()
                    .any(|r| &r.id == cancel && r.kind == CheckKind::Smoke)
            {
                return Err(
                    "Missing/stale native smoke cancellation decision; validation cannot be waived"
                        .into(),
                );
            }
        } else if request.operator_message_id.is_some() {
            return Err("Unrelated chat is not recovery evidence".into());
        }
        for requirement in &contract.requirements {
            if request.cancel_smoke.as_ref() == Some(&requirement.id) {
                evidence.push(json!({"requirement":requirement.id,"status":"cancelled","operatorMessageId":request.operator_message_id,"requestId":id}));
                continue;
            }
            let receipt = self.recovery.receipts.get(&requirement.id).ok_or(
                "Missing required check receipt; focused results and assertions do not count",
            )?;
            let alias = self
                .recovery_scratch()?
                .join("source-worktrees")
                .join(&requirement.repository)
                .canonicalize()
                .map_err(|_| "Source alias unavailable")?;
            if !receipt.passed
                || receipt.failure_generation != self.recovery.generation
                || &receipt.requirement != requirement
                || alias != Path::new(&receipt.worktree)
                || execution::revision(&alias)? != receipt.revision
            {
                return Err(
                    "Required evidence failed, stale, foreign or on another revision".into(),
                );
            }
            evidence.push(serde_json::to_value(receipt).map_err(|e| e.to_string())?);
        }
        let original: Value =
            serde_json::from_str(&snapshot.metadata).map_err(|e| e.to_string())?;
        let candidate = policy::apply(&original, &request, &now(), json!(evidence))?;
        if read(&self.directory.join(format!("recover-{id}.json")))?
            != serde_json::to_value(&request).map_err(|e| e.to_string())?
            || self.recovery_snapshot()? != snapshot
        {
            return Err("Concurrent recovery request/task edit".into());
        }
        self.recovery.consumed.insert(id.into());
        self.persist_recovery(id, &snapshot, &candidate)?;
        self.recovery.failure = None;
        self.recovery.receipts.clear();
        self.recovery.messages.clear();
        Ok(
            json!({"status":"applied","requestId":id,"taskPath":request.target,"runId":request.run_id}),
        )
    }

    fn persist_recovery(
        &mut self,
        id: &str,
        snapshot: &Snapshot,
        candidate: &Value,
    ) -> Result<(), String> {
        let task = Path::new(self.context.task_path.as_deref().ok_or("No task binding")?);
        let scratch = self.recovery_scratch()?;
        fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
        let fence = scratch.join("checkpoint-incomplete.json");
        self.recovery.uncertain = true;
        write(
            &fence,
            &json!({"kind":"native-recovery","task":task,"requestId":id,
            "originalChecklist":snapshot.checklist,"candidateChecklist":snapshot.checklist,
            "originalKanban":snapshot.metadata,"candidateKanban":serde_json::to_string_pretty(candidate).map_err(|e| e.to_string())?}),
        )?;
        write(
            &self.directory.join(format!("outcome-{id}.json")),
            &json!({"status":"committing","requestId":id}),
        )?;
        if metadata_text(&task.join("kanban.json"))? != snapshot.metadata
            || text(&task.join("checklist.md"))? != snapshot.checklist
            || crate::task_successor::directory_identity(task)? != snapshot.identity
        {
            return Err("INCOMPLETE recovery: concurrent task edit; inspect retained fence".into());
        }
        write(&task.join("kanban.json"), candidate)?;
        if super::read_metadata(&task.join("kanban.json"))? != *candidate
            || text(&task.join("checklist.md"))? != snapshot.checklist
            || crate::task_successor::directory_identity(task)? != snapshot.identity
        {
            return Err("INCOMPLETE recovery: persistence changed".into());
        }
        // A durable receipt precedes removing the writer fence. Lost final response
        // never authorizes replay; channel memory is never restored from these files.
        write(
            &self.directory.join(format!("commit-{id}.json")),
            &json!({"status":"committed","requestId":id,"kanbanSha256":digest(&metadata_text(&task.join("kanban.json"))?)}),
        )?;
        fs::remove_file(&fence).map_err(|e| format!("INCOMPLETE recovery fence cleanup: {e}"))?;
        self.recovery.uncertain = false;
        Ok(())
    }
}
