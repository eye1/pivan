//! Declaration snapshots and native approval. Editable metadata never grants authority.
use super::{
    bytes, completed, directory_identity, identity, read, task, transaction, write, Binding, Edge,
    Run,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ChainNode {
    pub(crate) task_path: String,
    identity: String,
    successor: Option<String>,
}

fn declared_successor(workspace: &Path, predecessor: &Path) -> Result<Option<String>, String> {
    let path = predecessor.join("kanban.json");
    if !path.exists() {
        return Ok(None);
    }
    let metadata: Value = read(&path)?;
    let Some(reference) = metadata.get("successor") else {
        return Ok(None);
    };
    let reference = reference.as_str().filter(|value| crate::task_identity::valid_task_reference(value))
        .ok_or("Invalid successor declaration; use a workspace-relative canonical task path or omit it")?;
    let path = workspace.join(reference);
    task(workspace, &path.to_string_lossy())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

pub(crate) fn declaration_matches(edge: &Edge) -> bool {
    let predecessor = Path::new(&edge.predecessor);
    let Some(workspace) = predecessor.ancestors().nth(3) else {
        return false;
    };
    declared_successor(workspace, predecessor)
        .is_ok_and(|value| value.as_deref() == Some(&edge.successor))
        && directory_identity(predecessor)
            .is_ok_and(|identity| identity == edge.predecessor_identity)
        && directory_identity(Path::new(&edge.successor))
            .is_ok_and(|identity| identity == edge.successor_identity)
}

pub(crate) fn chain_snapshot(workspace: &Path, start: &str) -> Result<Vec<ChainNode>, String> {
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
        let path = task(workspace, &cursor)?;
        let successor = declared_successor(workspace, &path)?;
        nodes.push(ChainNode {
            task_path: cursor,
            identity: directory_identity(&path)?,
            successor: successor.clone(),
        });
        match successor {
            Some(next) => cursor = next,
            None => return Ok(nodes),
        }
    }
}

fn approvable(path: &Path) -> Result<(), String> {
    let checklist =
        String::from_utf8(bytes(&path.join("checklist.md"))?).map_err(|_| "Invalid checklist")?;
    if checklist
        .lines()
        .any(|line| line == "## Status: 🟡 Not started")
        && !path.join(".lock").exists()
    {
        return Ok(());
    }
    let metadata: Value = read(&path.join("kanban.json"))?;
    if checklist
        .lines()
        .any(|line| line == "## Status: 🟡 In progress")
        && metadata["scheduler"]["runState"] == "running"
        && metadata["scheduler"]["pauseRequested"].is_null()
        && metadata["scheduler"]["stopRequested"].is_null()
    {
        return Ok(());
    }
    Err("Approve only an unstarted task or its current running session; never replay terminal/recovery tasks".into())
}

/// The caller is either a displayed manual snapshot or a natively verified session grant.
pub(crate) fn approve_chain(workspace: &Path, snapshot: &[ChainNode]) -> Result<Value, String> {
    let start = snapshot.first().ok_or("Missing chain snapshot")?;
    transaction(workspace, |root, ledger| {
        if chain_snapshot(workspace, &start.task_path)? != snapshot {
            return Err("Declared chain changed since approval; review the new snapshot".into());
        }
        for node in snapshot {
            approvable(Path::new(&node.task_path))?;
        }
        let additional = snapshot
            .iter()
            .filter(|node| {
                node.successor.is_some()
                    && !ledger
                        .edges
                        .iter()
                        .any(|edge| edge.predecessor == node.task_path)
            })
            .count();
        if ledger.edges.len() + additional > 128 {
            return Err("Successor edge capacity reached; retain existing evidence".into());
        }
        for node in snapshot {
            let Some(successor) = &node.successor else {
                for edge in &mut ledger.edges {
                    if edge.predecessor == node.task_path {
                        edge.enabled = false;
                    }
                }
                continue;
            };
            let successor_identity = directory_identity(Path::new(successor))?;
            if ledger.edges.iter().any(|edge| {
                edge.enabled
                    && edge.declared
                    && edge.predecessor == node.task_path
                    && edge.successor == *successor
                    && edge.predecessor_identity == node.identity
                    && edge.successor_identity == successor_identity
            }) {
                continue; // Unchanged approval remains bound to the same revision.
            }
            ledger
                .edges
                .retain(|edge| edge.predecessor != node.task_path);
            ledger.edges.push(Edge {
                predecessor: node.task_path.clone(),
                successor: successor.clone(),
                revision: identity(root)?,
                predecessor_identity: node.identity.clone(),
                successor_identity,
                enabled: true,
                declared: true,
            });
        }
        Ok(json!({"status":"authorized"}))
    })
}

/// Explicit single-link dialog consent; descendants are not newly authorized by this control.
pub(crate) fn configure_declared(
    workspace: &Path,
    predecessor: &str,
    successor: &str,
) -> Result<Value, String> {
    let path = task(workspace, predecessor)?;
    let target = task(workspace, successor)?;
    transaction(workspace, |root, ledger| {
        approvable(&path)?;
        let descendants = chain_snapshot(workspace, successor)?;
        if descendants.iter().any(|node| node.task_path == predecessor) {
            return Err("Successor cycle/self-link is forbidden".into());
        }
        if ledger.edges.len() >= 128
            && !ledger
                .edges
                .iter()
                .any(|edge| edge.predecessor == predecessor)
        {
            return Err("Successor edge capacity reached".into());
        }
        let predecessor_identity = directory_identity(&path)?;
        let successor_identity = directory_identity(&target)?;
        let revision = ledger
            .edges
            .iter()
            .find(|edge| {
                edge.enabled
                    && edge.declared
                    && edge.predecessor == predecessor
                    && edge.successor == successor
                    && edge.predecessor_identity == predecessor_identity
                    && edge.successor_identity == successor_identity
            })
            .map(|edge| edge.revision.clone())
            .map_or_else(|| identity(root), Ok)?;
        let mut metadata: Value = read(&path.join("kanban.json"))?;
        metadata["successor"] = json!(target
            .strip_prefix(workspace)
            .map_err(|_| "Foreign workspace")?
            .to_string_lossy());
        write(&path.join("kanban.json"), &metadata)?;
        ledger.edges.retain(|edge| edge.predecessor != predecessor);
        ledger.edges.push(Edge {
            predecessor: predecessor.into(),
            successor: successor.into(),
            revision,
            predecessor_identity,
            successor_identity,
            enabled: true,
            declared: true,
        });
        Ok(json!({"status":"authorized"}))
    })
}

/// Invoked only for a live native session after canonical finalizer acknowledgment and settlement.
/// Older run records remain immutable. No directory scan/terminal catch-up is performed.
pub(crate) fn complete_session(
    workspace: &Path,
    predecessor: &str,
    run_id: &str,
    rpc: &str,
    session: &str,
) -> Result<(), String> {
    transaction(workspace, |root, ledger| {
        let Some(edge) = ledger
            .edges
            .iter()
            .find(|edge| edge.enabled && edge.declared && edge.predecessor == predecessor)
            .cloned()
        else {
            return Ok(());
        };
        if ledger.runs.iter().any(|run| {
            run.binding.predecessor == predecessor
                && run.binding.run_id == run_id
                && (run.binding.revision == edge.revision || run.attempt_rpc.is_some())
        }) {
            return Ok(());
        }
        if !declaration_matches(&edge) {
            return Err(
                "Successor declaration changed or was removed; renewed approval required".into(),
            );
        }
        if ledger.runs.len() >= 256 {
            return Err("Successor run capacity reached; manual evidence recovery required".into());
        }
        let binding = Binding {
            schema_version: 1,
            workspace_root: workspace.to_string_lossy().into_owned(),
            predecessor: predecessor.into(),
            successor: edge.successor,
            revision: edge.revision,
            request_id: identity(root)?,
            predecessor_identity: edge.predecessor_identity,
            successor_identity: edge.successor_identity,
            run_id: run_id.into(),
            rpc_session_id: rpc.into(),
            session_path: session.into(),
        };
        completed(&binding)?;
        let channel = tempfile::Builder::new()
            .prefix("run-")
            .tempdir_in(root)
            .map_err(|e| e.to_string())?
            .keep();
        for name in ["context.json", "request.json", "completion.json"] {
            write(&channel.join(name), &binding)?;
        }
        ledger.runs.push(Run {
            binding,
            channel: channel.to_string_lossy().into_owned(),
            status: "eligible".into(),
            message: String::new(),
            attempt_rpc: None,
            attempt_session: None,
            released: true,
        });
        Ok(())
    })
}
