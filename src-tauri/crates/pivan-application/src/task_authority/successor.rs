use pivan_domain::task_authority::{
    ready_outcome,
    successor::{Binding, Edge, Ledger, Run},
    ChainNode,
};
use serde_json::Value;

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
    authorized_by_edges(evidence, &ledger.edges, binding)
}

fn authorized_by_edges(
    evidence: &impl SuccessorEvidence,
    edges: &[Edge],
    binding: &Binding,
) -> bool {
    edges.iter().any(|edge| {
        edge.enabled
            && edge.predecessor == binding.predecessor
            && edge.successor == binding.successor
            && edge.revision == binding.revision
            && (!edge.declared || evidence.declaration_matches(edge))
    })
}

fn collect_pending_successors(
    evidence: &impl SuccessorEvidence,
    ledger: &mut Ledger,
) -> serde_json::Value {
    let mut pending = Vec::new();
    for run in &mut ledger.runs {
        if !matches!(
            run.status.as_str(),
            "awaiting-registration" | "registered" | "eligible"
        ) {
            continue;
        }
        if !authorized_by_edges(evidence, &ledger.edges, &run.binding) {
            run.status = "rejected".into();
            run.message =
                "Operator authorization revoked or replaced; no automatic continuation.".into();
            continue;
        }
        if !evidence.request_exists(run) {
            continue;
        }
        if !evidence.request_matches(run) {
            run.status = "rejected".into();
            run.message = "Invalid or foreign successor registration.".into();
            continue;
        }
        if !run.released {
            run.status = "registered".into();
            continue;
        }
        let validation = evidence.records(run);
        let valid = validation.is_ok();
        run.message = validation.err().unwrap_or_default();
        run.status = if valid { "eligible" } else { "rejected" }.into();
        if valid {
            pending.push(serde_json::json!({"id":run.binding.request_id,"taskPath":run.binding.successor,"workspaceRoot":run.binding.workspace_root}));
        }
    }
    serde_json::json!(pending)
}

pub fn operation(
    evidence: &impl SuccessorEvidence,
    ledger: &mut Ledger,
    operation: &str,
    id: Option<&str>,
    outcome: Option<&str>,
) -> Result<Value, String> {
    if operation == "pending" {
        return Ok(collect_pending_successors(evidence, ledger));
    }
    let run = ledger
        .runs
        .iter_mut()
        .find(|run| Some(run.binding.request_id.as_str()) == id)
        .ok_or("Unknown successor request")?;
    if operation == "finish" {
        if outcome == Some("started") && run.status != "started" {
            if run.status != "launching" {
                return Err("No native launch commitment; cannot report started".into());
            }
            let metadata = evidence.task_metadata(&run.binding.successor)?;
            let linked = metadata
                .pointer("/scheduler/piSession")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if run.attempt_session.as_deref()
                != metadata
                    .pointer("/scheduler/piSessionPath")
                    .and_then(Value::as_str)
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
            run.status = ready_outcome(outcome).into();
            run.message = if outcome == Some("started") {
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
            if !authorized_by_edges(evidence, &ledger.edges, &run.binding) || !run.released {
                return Err("Successor consent revoked or predecessor still owned".to_string());
            }
            evidence.records(run)?;
            if operation != "begin" {
                evidence.verify_unattempted(&run.binding.successor)?;
                evidence.verify_ready(&run.binding.successor)?;
            }
            Ok(())
        })();
        run.status = if validation.is_ok() {
            "claimed"
        } else {
            "rejected"
        }
        .into();
        if let Err(message) = validation {
            run.message = message.chars().take(600).collect();
            return Ok(serde_json::json!({"status":"rejected","message":run.message}));
        }
    } else {
        return Err("Unknown successor operation".into());
    }
    Ok(serde_json::json!({"status":run.status,"taskPath":run.binding.successor}))
}

pub fn launch<T>(
    evidence: &impl SuccessorEvidence,
    ledger: &mut Ledger,
    id: &str,
    successor: &str,
    rpc: &str,
    session: &str,
    spawn: impl FnOnce() -> Result<T, String>,
) -> Result<Result<T, String>, String> {
    let (index, run) = ledger
        .runs
        .iter_mut()
        .enumerate()
        .find(|(_, run)| run.binding.request_id == id)
        .ok_or("Unknown successor request")?;
    if run.status != "claimed"
        || run.binding.successor != successor
        || !run.released
        || !authorized_by_edges(evidence, &ledger.edges, &run.binding)
    {
        return Err("Successor launch authority changed; inspect retained evidence".into());
    }
    evidence.records(run)?;
    let metadata = evidence.task_metadata(successor)?;
    if metadata
        .pointer("/scheduler/piSession")
        .and_then(Value::as_str)
        != Some(rpc)
        || metadata
            .pointer("/scheduler/piSessionPath")
            .and_then(Value::as_str)
            != Some(session)
        || metadata
            .pointer("/scheduler/runState")
            .and_then(Value::as_str)
            != Some("preflight")
        || evidence.task_locked(successor)
    {
        return Err("Successor startup identity or ownership changed".into());
    }
    evidence.verify_ready(successor)?;
    run.status = "launching".into();
    run.attempt_rpc = Some(rpc.into());
    run.attempt_session = Some(session.into());
    evidence.persist_launch(ledger)?;
    let result = spawn();
    if result.is_err() {
        let run = ledger
            .runs
            .get_mut(index)
            .ok_or("Unknown successor request")?;
        run.status = "uncertain".into();
        run.message = "RPC spawn failed after durable attempt commitment; inspect session evidence before manual recovery.".into();
    }
    Ok(result)
}

pub trait ChainRead {
    fn observe_node(&self, task: &str) -> Result<ChainNode, String>;
}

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
