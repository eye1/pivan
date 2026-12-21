use super::{
    bounded, bytes, completed, directory_identity, identity, read, same_identity, task,
    transaction, write, Binding, Edge, Run,
};
use pivan_application::task_authority::successor::{self, ChainRead};
use pivan_domain::task::metadata::{has_in_progress_heading, has_not_started_heading};
use pivan_domain::task_authority::ChainNode;
use serde_json::{json, Value};
use std::path::Path;

fn declared_successor(workspace: &Path, predecessor: &Path) -> Result<Option<String>, String> {
    let path = predecessor.join("kanban.json");
    if !path.exists() {
        return Ok(None);
    }
    let metadata: Value = read(&path)?;
    let Some(reference) = metadata.get("successor") else {
        return Ok(None);
    };
    let reference = reference.as_str().filter(|value| pivan_domain::task::identity::valid_task_reference(value))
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
            .is_ok_and(|identity| same_identity(&edge.predecessor_identity, &identity))
        && directory_identity(Path::new(&edge.successor))
            .is_ok_and(|identity| same_identity(&edge.successor_identity, &identity))
}

pub(crate) fn chain_snapshot(workspace: &Path, start: &str) -> Result<Vec<ChainNode>, String> {
    successor::chain_snapshot(&NativeChain(workspace), start)
}

struct NativeChain<'a>(&'a Path);
impl ChainRead for NativeChain<'_> {
    fn observe_node(&self, cursor: &str) -> Result<ChainNode, String> {
        let path = task(self.0, cursor)?;
        let successor = declared_successor(self.0, &path)?;
        Ok(ChainNode {
            task_path: cursor.to_owned(),
            identity: directory_identity(&path)?,
            successor,
        })
    }
}

fn approvable(path: &Path) -> Result<(), String> {
    let checklist =
        String::from_utf8(bytes(&path.join("checklist.md"))?).map_err(|_e| "Invalid checklist")?;
    if has_not_started_heading(&checklist) && !path.join(".lock").exists() {
        return Ok(());
    }
    let metadata: Value = read(&path.join("kanban.json"))?;
    if has_in_progress_heading(&checklist)
        && metadata
            .pointer("/scheduler/runState")
            .and_then(Value::as_str)
            == Some("running")
        && metadata
            .pointer("/scheduler/pauseRequested")
            .is_none_or(Value::is_null)
        && metadata
            .pointer("/scheduler/stopRequested")
            .is_none_or(Value::is_null)
    {
        return Ok(());
    }
    Err("Approve only an unstarted task or its current running session; never replay terminal/recovery tasks".into())
}

pub(crate) type ScopeCheck<'a> = dyn Fn(&str) -> Result<(), String> + 'a;

pub(crate) fn approve_chain(workspace: &Path, snapshot: &[ChainNode]) -> Result<Value, String> {
    approve_chain_scoped(workspace, snapshot, None)
}

pub(crate) fn approve_chain_scoped(
    workspace: &Path,
    snapshot: &[ChainNode],
    scope: Option<&ScopeCheck<'_>>,
) -> Result<Value, String> {
    let start = snapshot.first().ok_or("Missing chain snapshot")?;
    bounded(workspace, |root, ledger| {
        if chain_snapshot(workspace, &start.task_path)? != snapshot {
            return Err("Declared chain changed since approval; review the new snapshot".into());
        }
        for node in snapshot {
            if let Some(check_scope) = scope {
                check_scope(&node.task_path)?;
                for edge in ledger.edges.iter().filter(|edge| {
                    edge.enabled
                        && edge.predecessor == node.task_path
                        && Some(&edge.successor) != node.successor.as_ref()
                }) {
                    check_scope(&edge.successor)?;
                }
            }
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
                    && same_identity(&edge.predecessor_identity, &node.identity)
                    && edge.successor_identity == successor_identity
            }) {
                continue;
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
