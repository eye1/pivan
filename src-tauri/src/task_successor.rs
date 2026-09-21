//! Explicit single-edge consent and durable run-bound continuation. Never a second scheduler.
mod chain;
pub(crate) use chain::{
    approve_chain, chain_snapshot, complete_session, configure_declared, ChainNode,
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Binding {
    schema_version: u8,
    workspace_root: String,
    predecessor: String,
    successor: String,
    revision: String,
    request_id: String,
    predecessor_identity: String,
    successor_identity: String,
    run_id: String,
    rpc_session_id: String,
    session_path: String,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Edge {
    predecessor: String,
    successor: String,
    revision: String,
    predecessor_identity: String,
    successor_identity: String,
    enabled: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    declared: bool,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Run {
    binding: Binding,
    channel: String,
    status: String,
    #[serde(default)]
    message: String,
    #[serde(default)]
    attempt_rpc: Option<String>,
    #[serde(default)]
    attempt_session: Option<String>,
    released: bool,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Ledger {
    edges: Vec<Edge>,
    runs: Vec<Run>,
}

fn bytes(path: &Path) -> Result<Vec<u8>, String> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let file = options
        .open(path)
        .map_err(|_| "Successor record unavailable")?;
    let meta = file
        .metadata()
        .map_err(|_| "Successor record unavailable")?;
    if !meta.is_file() || meta.len() > 1024 * 1024 {
        return Err("Invalid successor record size/type".into());
    }
    let mut bytes = Vec::new();
    file.take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Successor record unreadable")?;
    Ok(bytes)
}
fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    serde_json::from_slice(&bytes(path)?).map_err(|_| "Invalid successor record schema".into())
}
fn read_binding(path: &Path) -> Result<Binding, String> {
    let raw = bytes(path)?;
    if raw.len() > 16384 {
        return Err("Oversized successor binding".into());
    }
    serde_json::from_slice(&raw).map_err(|_| "Invalid successor binding schema".into())
}
pub(crate) fn directory_identity(path: &Path) -> Result<String, String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let metadata = fs::symlink_metadata(path).map_err(|_| "Task identity unavailable")?;
        if !metadata.is_dir() {
            return Err("Task identity is not a directory".into());
        }
        Ok(format!("{}:{}", metadata.dev(), metadata.ino()))
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        Err("Successor directory identity unsupported on this platform".into())
    }
}
fn write(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing successor parent")?)
            .map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut file, value).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    fs::File::open(path.parent().ok_or("Missing parent")?)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())
}
fn task(workspace: &Path, value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if !path.is_absolute() || path.canonicalize().map_err(|_| "Task unavailable")? != path {
        return Err("Noncanonical successor task".into());
    }
    let relative = path
        .strip_prefix(workspace)
        .map_err(|_| "Foreign successor workspace")?;
    let parts: Vec<_> = relative.components().collect();
    if parts.len() != 3
        || parts[0].as_os_str() != "epics"
        || crate::task_identity::task_parts(&parts[2].as_os_str().to_string_lossy()).is_none()
        || !parts[1]
            .as_os_str()
            .to_string_lossy()
            .split_once('-')
            .is_some_and(|(id, slug)| {
                id.len() == 5
                    && id.starts_with('E')
                    && id.as_bytes()[1..].iter().all(u8::is_ascii_digit)
                    && crate::task_identity::task_parts(&format!("T0001-{slug}")).is_some()
            })
    {
        return Err("Invalid successor task identity".into());
    }
    Ok(path.to_owned())
}
fn root(workspace: &Path) -> Result<PathBuf, String> {
    if workspace.canonicalize().map_err(|e| e.to_string())? != workspace {
        return Err("Noncanonical workspace".into());
    }
    let mut root = workspace.to_owned();
    for component in [".pivan", "task-successors"] {
        root.push(component);
        if root.symlink_metadata().is_ok() {
            if root.canonicalize().map_err(|e| e.to_string())? != root || !root.is_dir() {
                return Err("Unsafe successor ledger root".into());
            }
        } else {
            fs::create_dir(&root).map_err(|e| e.to_string())?;
        }
    }
    Ok(root)
}
fn transaction<T>(
    workspace: &Path,
    f: impl FnOnce(&Path, &mut Ledger) -> Result<T, String>,
) -> Result<T, String> {
    let root = root(workspace)?;
    let mut options = fs::OpenOptions::new();
    options.create(true).truncate(false).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let lock = options
        .open(root.join("owner.lock"))
        .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX) } != 0 {
            return Err("Successor ledger busy".into());
        }
    }
    let path = root.join("ledger.json");
    let mut ledger: Ledger = if path.exists() {
        read(&path)?
    } else {
        Ledger::default()
    };
    if ledger.edges.len() > 128 || ledger.runs.len() > 256 {
        return Err("Successor ledger capacity exceeded; inspect retained evidence".into());
    }
    if ledger.runs.iter().any(|run| {
        Path::new(&run.binding.workspace_root) != workspace
            || Path::new(&run.channel).parent() != Some(root.as_path())
            || run.binding.schema_version != 1
    }) {
        return Err("Foreign or incompatible successor ledger binding".into());
    }
    let before = serde_json::to_vec(&ledger).map_err(|e| e.to_string())?;
    let result = f(&root, &mut ledger)?;
    if before != serde_json::to_vec(&ledger).map_err(|e| e.to_string())? {
        write(&path, &ledger)?;
    }
    Ok(result)
}
fn authorized(ledger: &Ledger, binding: &Binding) -> bool {
    ledger.edges.iter().any(|edge| {
        edge.enabled
            && edge.predecessor == binding.predecessor
            && edge.successor == binding.successor
            && edge.revision == binding.revision
            && (!edge.declared || chain::declaration_matches(edge))
    })
}
fn completed(binding: &Binding) -> Result<(), String> {
    let workspace = Path::new(&binding.workspace_root);
    let predecessor = task(workspace, &binding.predecessor)?;
    let successor = task(workspace, &binding.successor)?;
    if directory_identity(&predecessor)? != binding.predecessor_identity
        || directory_identity(&successor)? != binding.successor_identity
    {
        return Err("Task directory replaced since authorization".into());
    }
    let metadata: Value = read(&predecessor.join("kanban.json"))?;
    let scheduler = &metadata["scheduler"];
    if scheduler["runId"] != binding.run_id
        || scheduler["piSessionPath"] != binding.session_path
        || scheduler["runState"] != "succeeded"
        || !scheduler["pauseRequested"].is_null()
        || !scheduler["stopRequested"].is_null()
        || predecessor.join(".lock").exists()
        || metadata["currentLane"] != "Done"
        || metadata["substate"] != "Complete"
    {
        return Err("Predecessor completion/run/release changed".into());
    }
    Ok(())
}
pub(crate) fn verify_unattempted(successor: &str) -> Result<(), String> {
    unattempted_successor(Path::new(successor))
}

fn unattempted_successor(successor: &Path) -> Result<(), String> {
    let path = successor.join("kanban.json");
    if path.exists() {
        let metadata: Value = read(&path)?;
        let scheduler = &metadata["scheduler"];
        if !scheduler.is_null()
            && (scheduler["runState"]
                .as_str()
                .is_some_and(|state| state != "idle")
                || scheduler["attempt"].as_u64().unwrap_or(0) > 0
                || [
                    "runId",
                    "piSession",
                    "piSessionPath",
                    "pauseRequested",
                    "stopRequested",
                ]
                .iter()
                .any(|key| !scheduler[key].is_null()))
        {
            return Err("Successor has existing run/session/recovery ownership; use explicit manual Start/Resume, never automatic restart".into());
        }
        if metadata["historicalExecutionEvidence"]
            .as_array()
            .is_some_and(|history| !history.is_empty())
        {
            return Err(
                "Successor retains prior execution evidence; manual recovery required".into(),
            );
        }
    }
    Ok(())
}
fn records(run: &Run) -> Result<(), String> {
    let channel = Path::new(&run.channel);
    if channel
        .canonicalize()
        .map_err(|_| "Successor channel unavailable")?
        != channel
    {
        return Err("Unsafe successor channel".into());
    }
    for name in ["context.json", "request.json", "completion.json"] {
        let binding = read_binding(&channel.join(name))?;
        if binding != run.binding {
            return Err("Successor run binding changed".into());
        }
    }
    completed(&run.binding)
}
fn identity(root: &Path) -> Result<String, String> {
    // OS-random tempfile name, independent of worker-supplied run/target strings.
    let file = tempfile::Builder::new()
        .prefix("revision-")
        .rand_bytes(16)
        .tempfile_in(root)
        .map_err(|e| e.to_string())?;
    Ok(file
        .path()
        .file_name()
        .ok_or("Missing identity")?
        .to_string_lossy()
        .into_owned())
}

/// Called only by the operator's native command, never by a worker helper.
pub(crate) fn configure(
    workspace: &Path,
    predecessor: &str,
    successor: Option<&str>,
) -> Result<Value, String> {
    let predecessor_path = task(workspace, predecessor)?;
    transaction(workspace, |root, ledger| {
        if let Some(successor) = successor {
            task(workspace, successor)?;
            if predecessor == successor {
                return Err("Self successor is forbidden".into());
            }
            let checklist = String::from_utf8(bytes(&predecessor_path.join("checklist.md"))?)
                .map_err(|_| "Invalid checklist encoding")?;
            if !checklist
                .lines()
                .any(|line| line == "## Status: 🟡 Not started")
                || predecessor_path.join(".lock").exists()
            {
                return Err("Configure only an unstarted, unowned predecessor; coordinate active workers, never restart completed tasks".into());
            }
            let mut cursor = successor;
            for _ in 0..=ledger.edges.len() {
                if cursor == predecessor {
                    return Err("Successor cycle is forbidden".into());
                }
                match ledger
                    .edges
                    .iter()
                    .find(|edge| edge.enabled && edge.predecessor == cursor)
                {
                    Some(edge) => cursor = &edge.successor,
                    None => break,
                }
            }
            if ledger.edges.len() >= 128
                && !ledger.edges.iter().any(|e| e.predecessor == predecessor)
            {
                return Err("Successor edge capacity reached".into());
            }
            ledger.edges.retain(|edge| edge.predecessor != predecessor);
            ledger.edges.push(Edge {
                predecessor: predecessor.into(),
                successor: successor.into(),
                revision: identity(root)?,
                predecessor_identity: directory_identity(&predecessor_path)?,
                successor_identity: directory_identity(Path::new(successor))?,
                enabled: true,
                declared: false,
            });
        } else {
            for edge in &mut ledger.edges {
                if edge.predecessor == predecessor {
                    edge.enabled = false;
                }
            }
        }
        Ok(json!({"status": if successor.is_some() { "authorized" } else { "revoked" }}))
    })
}

pub(crate) fn provision(
    workspace: &Path,
    predecessor: &str,
    rpc: &str,
    session: &str,
    runtime: &Path,
) -> Result<Option<PathBuf>, String> {
    if !workspace
        .join(".pivan/task-successors/ledger.json")
        .exists()
    {
        return Ok(None);
    }
    transaction(workspace, |root, ledger| {
        if ledger
            .edges
            .iter()
            .any(|edge| edge.enabled && edge.declared && edge.predecessor == predecessor)
            && read::<Value>(&runtime.join("task-start-protocol.json")).ok()
                != Some(json!({"taskStart":1}))
        {
            return Err("Declared chains require compatible app/task-start runtime; upgrade together before Start".into());
        }
        let Some(edge) = ledger
            .edges
            .iter()
            .find(|edge| edge.enabled && !edge.declared && edge.predecessor == predecessor)
            .cloned()
        else {
            return Ok(None);
        };
        let path = task(workspace, predecessor)?;
        let metadata: Value = read(&path.join("kanban.json"))?;
        let scheduler = &metadata["scheduler"];
        if scheduler["piSessionPath"] != session
            || scheduler["piSession"] != rpc
            || scheduler["runState"] != "preflight"
        {
            // Normal Resume remains available, but never acquires/rearms automatic authority.
            return Ok(None);
        }
        let run = scheduler["runId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Missing predecessor run")?;
        if ledger
            .runs
            .iter()
            .any(|r| r.binding.predecessor == predecessor && r.binding.run_id == run)
        {
            return Ok(None);
        }
        if ledger.runs.len() >= 256 {
            return Err("Successor ledger full; inspect retained evidence".into());
        }
        let descriptor: Value = read(&runtime.join("task-successor-protocol.json")).map_err(|_| "Successor capability unavailable; upgrade app/runtime together or revoke edge before manual Start")?;
        if descriptor != json!({"taskSuccessor":1}) {
            return Err("Incompatible successor runtime".into());
        }
        if directory_identity(&path)? != edge.predecessor_identity
            || directory_identity(&task(workspace, &edge.successor)?)? != edge.successor_identity
        {
            return Err("Task directory replaced since authorization".into());
        }
        let channel = tempfile::Builder::new()
            .prefix("run-")
            .tempdir_in(root)
            .map_err(|e| e.to_string())?
            .keep();
        let binding = Binding {
            schema_version: 1,
            workspace_root: workspace.to_string_lossy().into_owned(),
            predecessor: predecessor.into(),
            successor: edge.successor,
            revision: edge.revision,
            request_id: identity(root)?,
            predecessor_identity: edge.predecessor_identity,
            successor_identity: edge.successor_identity,
            run_id: run.into(),
            rpc_session_id: rpc.into(),
            session_path: session.into(),
        };
        write(&channel.join("context.json"), &binding)?;
        write(&channel.join("request.json"), &binding)?;
        ledger.runs.push(Run {
            binding,
            channel: channel.to_string_lossy().into_owned(),
            status: "awaiting-registration".into(),
            message: String::new(),
            attempt_rpc: None,
            attempt_session: None,
            released: false,
        });
        Ok(Some(channel))
    })
}

/// Authoritative Pi settlement is additional proof, never inferred from checklist Done.
pub(crate) fn settle(channel: &Path, rpc: Option<&str>, cancelled: bool) -> Result<(), String> {
    let binding = read_binding(&channel.join("context.json"))?;
    transaction(Path::new(&binding.workspace_root), |_, ledger| {
        let run = ledger
            .runs
            .iter_mut()
            .find(|r| {
                r.binding == binding
                    && rpc.is_none_or(|rpc| r.binding.rpc_session_id == rpc)
                    && Path::new(&r.channel) == channel
            })
            .ok_or("Unknown successor run")?;
        if matches!(
            run.status.as_str(),
            "awaiting-registration" | "registered" | "eligible" | "claimed"
        ) {
            if cancelled {
                run.status = "rejected".into();
                run.message = "Predecessor stopped, failed or switched sessions. Inspect evidence and recover manually; no automatic retry.".into();
            } else if channel.join("completion.json").exists() {
                records(run)?;
                run.released = true;
            }
        }
        Ok(())
    })
}

pub(crate) fn operation(
    workspace: &Path,
    operation: &str,
    id: Option<&str>,
    outcome: Option<&str>,
) -> Result<Value, String> {
    // Display-only inspection never opens a ledger transaction, claims or grants an edge.
    if operation == "readiness" {
        if workspace.canonicalize().map_err(|e| e.to_string())? != workspace {
            return Err("Noncanonical workspace".into());
        }
        let successor = task(workspace, id.ok_or("Missing successor task")?)?;
        unattempted_successor(&successor)?;
        return crate::app_operations::call(
            workspace,
            crate::app_operations::Operation::InspectTaskReady(&successor),
        );
    }
    if !workspace
        .join(".pivan/task-successors/ledger.json")
        .exists()
    {
        return Ok(if operation == "pending" {
            json!([])
        } else {
            json!({"status":"disabled"})
        });
    }
    transaction(workspace, |_, ledger| {
        if operation == "snapshot" {
            let edge = ledger
                .edges
                .iter()
                .find(|edge| Some(edge.predecessor.as_str()) == id);
            return Ok(
                json!({"successor":edge.map(|e| &e.successor),"enabled":edge.is_some_and(|e| e.enabled),"statuses":ledger.runs.iter().filter(|run| Some(run.binding.predecessor.as_str()) == id).map(|run| &run.status).collect::<Vec<_>>(),"messages":ledger.runs.iter().filter(|run| Some(run.binding.predecessor.as_str()) == id).map(|run| &run.message).collect::<Vec<_>>()}),
            );
        }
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
                if !authorized(ledger, &run.binding) {
                    ledger.runs[index].status = "rejected".into();
                    ledger.runs[index].message =
                        "Operator authorization revoked or replaced; no automatic continuation."
                            .into();
                    continue;
                }
                if !Path::new(&run.channel).join("request.json").exists() {
                    continue;
                }
                if !read_binding(&Path::new(&run.channel).join("request.json"))
                    .is_ok_and(|binding| binding == run.binding)
                {
                    ledger.runs[index].status = "rejected".into();
                    ledger.runs[index].message =
                        "Invalid or foreign successor registration.".into();
                    continue;
                }
                if !run.released {
                    ledger.runs[index].status = "registered".into();
                    continue;
                }
                let validation = records(run);
                let valid = validation.is_ok();
                ledger.runs[index].message = validation.err().unwrap_or_default();
                ledger.runs[index].status = if valid { "eligible" } else { "rejected" }.into();
                if valid {
                    let run = &ledger.runs[index];
                    pending.push(json!({"id":run.binding.request_id,"taskPath":run.binding.successor,"workspaceRoot":run.binding.workspace_root}));
                }
            }
            return Ok(json!(pending));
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
                let metadata: Value = read(&Path::new(&run.binding.successor).join("kanban.json"))?;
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
                ledger.runs[index].status = match outcome {
                    Some("started") => "started",
                    Some("skipped") => "skipped",
                    _ => "uncertain",
                }
                .into();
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
                return Ok(json!({"status":"already-consumed"}));
            }
            let validation = (|| {
                if !authorized(ledger, &run.binding) || !run.released {
                    return Err("Successor consent revoked or predecessor still owned".to_string());
                }
                records(run)?;
                if operation != "begin" {
                    verify_unattempted(&run.binding.successor)?;
                    crate::app_operations::call(
                        workspace,
                        crate::app_operations::Operation::VerifyTaskReady(Path::new(
                            &run.binding.successor,
                        )),
                    )?;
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
                return Ok(json!({"status":"rejected","message":ledger.runs[index].message}));
            }
        } else {
            return Err("Unknown successor operation".into());
        }
        Ok(
            json!({"status":ledger.runs[index].status,"taskPath":ledger.runs[index].binding.successor}),
        )
    })
}

/// Commit the attempt and spawn under the same native lock as consent revocation.
/// This is the final launch boundary; an earlier frontend check is not authority.
pub(crate) fn launch<T>(
    workspace: &Path,
    id: &str,
    successor: &str,
    rpc: &str,
    session: &str,
    spawn: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    transaction(workspace, |root, ledger| {
        let index = ledger
            .runs
            .iter()
            .position(|run| run.binding.request_id == id)
            .ok_or("Unknown successor request")?;
        let run = &ledger.runs[index];
        if run.status != "claimed"
            || run.binding.successor != successor
            || !run.released
            || !authorized(ledger, &run.binding)
        {
            return Err("Successor launch authority changed; inspect retained evidence".into());
        }
        records(run)?;
        let metadata: Value = read(&Path::new(successor).join("kanban.json"))?;
        if metadata["scheduler"]["piSession"] != rpc
            || metadata["scheduler"]["piSessionPath"] != session
            || metadata["scheduler"]["runState"] != "preflight"
            || Path::new(successor).join(".lock").exists()
        {
            return Err("Successor startup identity or ownership changed".into());
        }
        crate::app_operations::call(
            workspace,
            crate::app_operations::Operation::VerifyTaskReady(Path::new(successor)),
        )?;
        ledger.runs[index].status = "launching".into();
        ledger.runs[index].attempt_rpc = Some(rpc.into());
        ledger.runs[index].attempt_session = Some(session.into());
        write(&root.join("ledger.json"), ledger)?;
        let result = spawn();
        if result.is_err() {
            ledger.runs[index].status = "uncertain".into();
            ledger.runs[index].message = "RPC spawn failed after durable attempt commitment; inspect session evidence before manual recovery.".into();
        }
        Ok(result)
    })?
}

#[cfg(test)]
#[path = "task_successor_tests.rs"]
mod tests;
