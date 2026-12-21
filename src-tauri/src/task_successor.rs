mod chain;
pub(crate) use chain::{
    approve_chain, approve_chain_scoped, chain_snapshot, complete_session, ScopeCheck,
};
use pivan_domain::task_authority::ChainNode;

use pivan_application::task_authority::successor;
use pivan_domain::task_authority::successor::{Binding, Edge, Ledger, Run};
use serde::Serialize;
mod evidence;
use crate::writer_lock::{
    self, exclusive, exclusive_until_free, Admission, Resource, COMMAND_WAIT,
};
use evidence::NativeSuccessor;
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};

const TASK_METADATA_LIMIT: u64 = 1048576;
const BINDING_LIMIT: u64 = 16384;

fn bytes(path: &Path) -> Result<Vec<u8>, String> {
    bytes_limited(path, TASK_METADATA_LIMIT)
}
fn bytes_limited(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let file = options
        .open(path)
        .inspect_err(|e| {
            eprintln!(
                "[task-successor] open record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Successor record unavailable")?;
    let meta = file
        .metadata()
        .inspect_err(|e| {
            eprintln!(
                "[task-successor] record metadata: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Successor record unavailable")?;
    if !meta.is_file() || meta.len() > limit {
        return Err(format!(
            "Invalid successor record size/type (limit {limit} encoded bytes)"
        ));
    }
    bounded_bytes(file, limit)
}
fn bounded_bytes(reader: impl Read, limit: u64) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .inspect_err(|e| {
            eprintln!(
                "[task-successor] read record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Successor record unreadable")?;
    if bytes.len() as u64 > limit {
        return Err(format!(
            "Successor record exceeds limit {limit} encoded bytes"
        ));
    }
    Ok(bytes)
}
fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    serde_json::from_slice(&bytes(path)?)
        .inspect_err(|e| {
            eprintln!(
                "[task-successor] parse record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid successor record schema".into())
}
fn read_binding(path: &Path) -> Result<Binding, String> {
    let raw = bytes_limited(path, BINDING_LIMIT)?;
    serde_json::from_slice(&raw)
        .inspect_err(|e| {
            eprintln!(
                "[task-successor] parse binding: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid successor binding schema".into())
}
pub(crate) fn same_identity(saved: &str, current: &str) -> bool {
    match (saved.split_once(':'), current.split_once(':')) {
        (Some((sd, si)), Some((cd, ci))) => {
            [sd, si, cd, ci]
                .iter()
                .all(|part| part.parse::<u64>().is_ok())
                && si == ci
        }
        _ => false,
    }
}
pub(crate) fn directory_identity(path: &Path) -> Result<String, String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let metadata = fs::symlink_metadata(path)
            .inspect_err(|e| {
                eprintln!(
                    "[task-successor] symlink_metadata: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Task identity unavailable")?;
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
    if !path.is_absolute()
        || path
            .canonicalize()
            .inspect_err(|e| {
                eprintln!(
                    "[task-successor] canonicalize task: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Task unavailable")?
            != path
    {
        return Err("Noncanonical successor task".into());
    }
    let relative = path
        .strip_prefix(workspace)
        .map_err(|_e| "Foreign successor workspace")?;
    let parts: Vec<_> = relative.components().collect();
    let valid = match parts.as_slice() {
        [p0, p1, p2]
            if p0.as_os_str() == "epics"
                && pivan_domain::task::identity::task_parts(&p2.as_os_str().to_string_lossy())
                    .is_some() =>
        {
            p1.as_os_str()
                .to_string_lossy()
                .split_once('-')
                .is_some_and(|(id, slug)| {
                    id.len() == 5
                        && id.starts_with('E')
                        && id
                            .as_bytes()
                            .get(1..)
                            .is_some_and(|tail| tail.iter().all(u8::is_ascii_digit))
                        && pivan_domain::task::identity::task_parts(&format!("T0001-{slug}"))
                            .is_some()
                })
        }
        _ => false,
    };
    if !valid {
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
enum LedgerWait {
    Refuse,
    Command,
    Settlement,
}

fn transaction<T>(
    workspace: &Path,
    f: impl FnOnce(&Path, &mut Ledger) -> Result<T, String>,
) -> Result<T, String> {
    admitted(workspace, LedgerWait::Settlement, f)?.held()
}

fn bounded<T>(
    workspace: &Path,
    f: impl FnOnce(&Path, &mut Ledger) -> Result<T, String>,
) -> Result<T, String> {
    admitted(workspace, LedgerWait::Command, f)?.held()
}

fn admitted<T>(
    workspace: &Path,
    wait: LedgerWait,
    f: impl FnOnce(&Path, &mut Ledger) -> Result<T, String>,
) -> Result<Admission<T>, String> {
    use std::os::unix::fs::OpenOptionsExt;
    let root = root(workspace)?;
    let path = root.join("owner.lock");
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&path)
        .map_err(|e| e.to_string())?;
    let held = match wait {
        LedgerWait::Refuse => exclusive(&lock, Resource::SuccessorLedger, Duration::ZERO)?,
        LedgerWait::Command => exclusive(&lock, Resource::SuccessorLedger, COMMAND_WAIT)?,
        LedgerWait::Settlement => {
            exclusive_until_free(&lock, Resource::SuccessorLedger).map(Admission::Held)?
        }
    };
    if let Admission::Busy(resource) = held {
        return Ok(Admission::Busy(resource));
    }
    let named = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if !named.is_file()
        || writer_lock::identity(&named)
            != writer_lock::identity(&lock.metadata().map_err(|e| e.to_string())?)
        || root.canonicalize().map_err(|e| e.to_string())? != root
    {
        return Err("Successor ledger lock replaced; inspect retained evidence".into());
    }
    let result = locked(&root, f)?;
    drop(lock);
    Ok(Admission::Held(result))
}

fn locked<T>(
    root: &Path,
    f: impl FnOnce(&Path, &mut Ledger) -> Result<T, String>,
) -> Result<T, String> {
    let workspace = root
        .parent()
        .and_then(Path::parent)
        .ok_or("Missing successor workspace")?;
    let root = root.to_path_buf();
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
fn completed(binding: &Binding) -> Result<(), String> {
    let workspace = Path::new(&binding.workspace_root);
    let predecessor = task(workspace, &binding.predecessor)?;
    let successor = task(workspace, &binding.successor)?;
    if !same_identity(
        &binding.predecessor_identity,
        &directory_identity(&predecessor)?,
    ) || !same_identity(
        &binding.successor_identity,
        &directory_identity(&successor)?,
    ) {
        return Err("Task directory replaced since authorization".into());
    }
    let metadata: Value = read(&predecessor.join("kanban.json"))?;
    let scheduler = metadata.get("scheduler").unwrap_or(&Value::Null);
    if scheduler.get("runId").and_then(Value::as_str) != Some(binding.run_id.as_str())
        || scheduler.get("piSessionPath").and_then(Value::as_str)
            != Some(binding.session_path.as_str())
        || !scheduler.get("pauseRequested").is_none_or(Value::is_null)
        || !scheduler.get("stopRequested").is_none_or(Value::is_null)
        || predecessor.join(".lock").exists()
        || metadata.get("currentLane").and_then(Value::as_str) != Some("Done")
        || metadata.get("substate").and_then(Value::as_str) != Some("Complete")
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
        let scheduler = metadata.get("scheduler").unwrap_or(&Value::Null);
        if !scheduler.is_null()
            && (scheduler
                .get("runState")
                .and_then(Value::as_str)
                .is_some_and(|state| state != "idle")
                || scheduler
                    .get("attempt")
                    .and_then(Value::as_u64)
                    .unwrap_or(0)
                    > 0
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
        if metadata
            .get("historicalExecutionEvidence")
            .and_then(Value::as_array)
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
        .inspect_err(|e| {
            eprintln!(
                "[task-successor] canonicalize channel: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Successor channel unavailable")?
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

pub(crate) fn revoke(workspace: &Path, predecessor: &str) -> Result<Value, String> {
    revoke_scoped(workspace, predecessor, None)
}

pub(crate) fn revoke_scoped(
    workspace: &Path,
    predecessor: &str,
    scope: Option<(&[ChainNode], &ScopeCheck<'_>)>,
) -> Result<Value, String> {
    task(workspace, predecessor)?;
    bounded(workspace, |_, ledger| {
        if let Some((snapshot, check_scope)) = scope {
            if chain_snapshot(workspace, predecessor)? != snapshot {
                return Err("Declared chain changed since revocation was requested".into());
            }
            for node in snapshot {
                check_scope(&node.task_path)?;
            }
        }
        for edge in &mut ledger.edges {
            if edge.predecessor == predecessor {
                if let Some((_, check_scope)) = scope.filter(|_| edge.enabled) {
                    check_scope(&edge.successor)?;
                }
                edge.enabled = false;
            }
        }
        Ok(json!({"status":"revoked"}))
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
    bounded(workspace, |root, ledger| {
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
        let scheduler = metadata.get("scheduler").unwrap_or(&Value::Null);
        if scheduler.get("piSessionPath").and_then(Value::as_str) != Some(session)
            || scheduler.get("piSession").and_then(Value::as_str) != Some(rpc)
            || scheduler.get("runState").and_then(Value::as_str) != Some("preflight")
        {
            return Ok(None);
        }
        let run = scheduler
            .get("runId")
            .and_then(Value::as_str)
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
        let descriptor: Value = read(&runtime.join("task-successor-protocol.json")).map_err(|_e| "Successor capability unavailable; upgrade app/runtime together or revoke edge before manual Start".to_string())?;
        if descriptor != json!({"taskSuccessor":1}) {
            return Err("Incompatible successor runtime".into());
        }
        if !same_identity(&edge.predecessor_identity, &directory_identity(&path)?)
            || !same_identity(
                &edge.successor_identity,
                &directory_identity(&task(workspace, &edge.successor)?)?,
            )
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
    let wait = if matches!(operation, "pending" | "claim") {
        LedgerWait::Refuse
    } else {
        LedgerWait::Settlement
    };
    match admitted(workspace, wait, |root, ledger| {
        successor::operation(
            &NativeSuccessor { workspace, root },
            ledger,
            operation,
            id,
            outcome,
        )
    })? {
        Admission::Held(value) => Ok(value),
        Admission::Busy(_) if operation == "pending" => Ok(json!([])),
        Admission::Busy(_) => Ok(json!({"status":"busy"})),
    }
}

pub(crate) fn launch<T>(
    workspace: &Path,
    id: &str,
    successor: &str,
    rpc: &str,
    session: &str,
    spawn: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    transaction(workspace, |root, ledger| {
        successor::launch(
            &NativeSuccessor { workspace, root },
            ledger,
            id,
            successor,
            rpc,
            session,
            spawn,
        )
    })?
}

#[cfg(test)]
#[path = "task_successor_tests.rs"]
mod tests;
