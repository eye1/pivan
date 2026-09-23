use pivan_domain::task_authority::{
    ready_outcome,
    successor::{Binding, Edge, Ledger, Run},
    ChainNode,
};
use serde_json::Value;

/// Implemented only by the native ledger transaction. Its kernel lock spans all
/// observations, durable commitment and spawn, serializing launch with revocation.
pub trait SuccessorEvidence {
    fn declaration_matches(&self, edge: &Edge) -> bool;
    fn request_exists(&self, run: &Run) -> bool;
    fn request_matches(&self, run: &Run) -> bool;
    fn records(&self, run: &Run) -> Result<(), String>;
    fn verify_unattempted(&self, target: &str) -> Result<(), String>;
    fn verify_ready(&self, target: &str) -> Result<(), String>;
    fn task_metadata(&self, target: &str) -> Result<Value, String>;
    fn task_locked(&self, target: &str) -> bool;
    fn persist_launch(&self, ledger: &Ledger) -> Result<(), String>;
}

pub fn authorized(evidence: &impl SuccessorEvidence, ledger: &Ledger, binding: &Binding) -> bool {
    ledger.edges.iter().any(|edge| {
        edge.enabled
            && edge.predecessor == binding.predecessor
            && edge.successor == binding.successor
            && edge.revision == binding.revision
            && (!edge.declared || evidence.declaration_matches(edge))
    })
}

pub fn operation(
    evidence: &impl SuccessorEvidence,
    ledger: &mut Ledger,
    operation: &str,
    id: Option<&str>,
    outcome: Option<&str>,
) -> Result<Value, String> {
    if operation == "pending" {
        let mut pending = Vec::new();
        for index in 0..ledger.runs.len() {
            let run = &ledger.runs[index];
            if !matches!(
                run.status.as_str(),
                "awaiting-registration" | "registered" | "eligible"
            ) {
                continue;
            }
            if !authorized(evidence, ledger, &run.binding) {
                ledger.runs[index].status = "rejected".into();
                ledger.runs[index].message =
                    "Operator authorization revoked or replaced; no automatic continuation.".into();
                continue;
            }
            if !evidence.request_exists(run) {
                continue;
            }
            if !evidence.request_matches(run) {
                ledger.runs[index].status = "rejected".into();
                ledger.runs[index].message = "Invalid or foreign successor registration.".into();
                continue;
            }
            if !run.released {
                ledger.runs[index].status = "registered".into();
                continue;
            }
            let validation = evidence.records(run);
            let valid = validation.is_ok();
            ledger.runs[index].message = validation.err().unwrap_or_default();
            ledger.runs[index].status = if valid { "eligible" } else { "rejected" }.into();
            if valid {
                let run = &ledger.runs[index];
                pending.push(serde_json::json!({"id":run.binding.request_id,"taskPath":run.binding.successor,"workspaceRoot":run.binding.workspace_root}));
            }
        }
        return Ok(serde_json::json!(pending));
    }
    let index = ledger
        .runs
        .iter()
        .position(|run| Some(run.binding.request_id.as_str()) == id)
        .ok_or("Unknown successor request")?;
    let run = &ledger.runs[index];
    if operation == "finish" {
        if outcome == Some("started") && run.status != "started" {
            if run.status != "launching" {
                return Err("No native launch commitment; cannot report started".into());
            }
            let metadata = evidence.task_metadata(&run.binding.successor)?;
            let linked = metadata["scheduler"]["piSession"]
                .as_str()
                .unwrap_or_default();
            if run.attempt_session.as_deref() != metadata["scheduler"]["piSessionPath"].as_str()
                || !run
                    .attempt_rpc
                    .as_ref()
                    .is_some_and(|rpc| linked.starts_with(&format!("{rpc} cockpit:")))
            {
                return Err(
                    "Successor session identity was not confirmed; outcome remains uncertain"
                        .into(),
                );
            }
        }
        if run.status == "claimed" || run.status == "launching" {
            ledger.runs[index].status = ready_outcome(outcome).into();
            ledger.runs[index].message = if outcome == Some("started") {
                String::new()
            } else {
                "Inspect retained successor Kanban/session/startup claim. Resume a preserved session; never blindly retry Start.".into()
            };
        }
    } else if matches!(operation, "claim" | "verify" | "begin") {
        let expected = if operation == "claim" {
            "eligible"
        } else {
            "claimed"
        };
        if run.status != expected {
            return Ok(serde_json::json!({"status":"already-consumed"}));
        }
        let validation = (|| {
            if !authorized(evidence, ledger, &run.binding) || !run.released {
                return Err("Successor consent revoked or predecessor still owned".to_string());
            }
            evidence.records(run)?;
            if operation != "begin" {
                evidence.verify_unattempted(&run.binding.successor)?;
                evidence.verify_ready(&run.binding.successor)?;
            }
            Ok(())
        })();
        ledger.runs[index].status = if validation.is_ok() {
            "claimed"
        } else {
            "rejected"
        }
        .into();
        if let Err(message) = validation {
            ledger.runs[index].message = message.chars().take(600).collect();
            return Ok(
                serde_json::json!({"status":"rejected","message":ledger.runs[index].message}),
            );
        }
    } else {
        return Err("Unknown successor operation".into());
    }
    Ok(
        serde_json::json!({"status":ledger.runs[index].status,"taskPath":ledger.runs[index].binding.successor}),
    )
}

/// Nested result is intentional: a spawn failure must still commit uncertain
/// state through the native transaction, while a failed precondition must not.
pub fn launch<T>(
    evidence: &impl SuccessorEvidence,
    ledger: &mut Ledger,
    id: &str,
    successor: &str,
    rpc: &str,
    session: &str,
    spawn: impl FnOnce() -> Result<T, String>,
) -> Result<Result<T, String>, String> {
    let index = ledger
        .runs
        .iter()
        .position(|run| run.binding.request_id == id)
        .ok_or("Unknown successor request")?;
    let run = &ledger.runs[index];
    if run.status != "claimed"
        || run.binding.successor != successor
        || !run.released
        || !authorized(evidence, ledger, &run.binding)
    {
        return Err("Successor launch authority changed; inspect retained evidence".into());
    }
    evidence.records(run)?;
    let metadata = evidence.task_metadata(successor)?;
    if metadata["scheduler"]["piSession"] != rpc
        || metadata["scheduler"]["piSessionPath"] != session
        || metadata["scheduler"]["runState"] != "preflight"
        || evidence.task_locked(successor)
    {
        return Err("Successor startup identity or ownership changed".into());
    }
    evidence.verify_ready(successor)?;
    ledger.runs[index].status = "launching".into();
    ledger.runs[index].attempt_rpc = Some(rpc.into());
    ledger.runs[index].attempt_session = Some(session.into());
    evidence.persist_launch(ledger)?;
    let result = spawn();
    if result.is_err() {
        ledger.runs[index].status = "uncertain".into();
        ledger.runs[index].message = "RPC spawn failed after durable attempt commitment; inspect session evidence before manual recovery.".into();
    }
    Ok(result)
}

pub trait ChainRead {
    fn observe_node(&self, task: &str) -> Result<ChainNode, String>;
}

/// Read-only traversal has no approval, ledger, claim or spawn capability.
pub fn chain_snapshot(source: &impl ChainRead, start: &str) -> Result<Vec<ChainNode>, String> {
    let mut cursor = start.to_string();
    let mut nodes: Vec<ChainNode> = Vec::new();
    loop {
        if nodes.len() >= 128 {
            return Err("Declared chain exceeds 128 tasks".into());
        }
        if nodes.iter().any(|node| node.task_path == cursor) {
            return Err(
                "Declared successor cycle/self-link; correct metadata before approval".into(),
            );
        }
        let node = source.observe_node(&cursor)?;
        let successor = node.successor.clone();
        nodes.push(node);
        match successor {
            Some(next) => cursor = next,
            None => return Ok(nodes),
        }
    }
}
