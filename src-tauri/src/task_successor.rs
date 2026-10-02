//! Explicit single-edge consent and durable run-bound continuation. Never a second scheduler.
mod chain;
pub(crate) use chain::{approve_chain, chain_snapshot, complete_session};

use crate::task_resource_fence::lifecycle;
use pivan_application::task_authority::successor;
use pivan_domain::task_authority::successor::{Binding, Edge, Ledger, Run};
use serde::Serialize;
mod evidence;
use evidence::NativeSuccessor;
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

// Byte budgets shared by completion/start/successor paths; Python parity is tested.
pub(crate) const BINDING_LIMIT: u64 = 16 * 1024;
pub(crate) const REQUEST_LIMIT: u64 = 256 * 1024;
pub(crate) const METADATA_LIMIT: u64 = 1024 * 1024;

fn bytes(path: &Path) -> Result<Vec<u8>, String> {
    record_bytes(path, METADATA_LIMIT, "task metadata/ledger")
}

pub(crate) fn record_bytes(path: &Path, limit: u64, category: &str) -> Result<Vec<u8>, String> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options
        .open(path)
        .map_err(|_| "Successor record unavailable")?;
    let meta = file
        .metadata()
        .map_err(|_| "Successor record unavailable")?;
    if !meta.is_file() {
        return Err(format!("Invalid {category} record type"));
    }
    if meta.len() > limit {
        return Err(format!("{category} record exceeds {limit} bytes"));
    }
    bounded_bytes(file, limit, category)
}

fn bounded_bytes(reader: impl Read, limit: u64, category: &str) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Successor record unreadable")?;
    if bytes.len() as u64 > limit {
        return Err(format!("{category} record exceeds {limit} bytes"));
    }
    Ok(bytes)
}
pub(crate) fn read_metadata(path: &Path) -> Result<Value, String> {
    read(path)
}
pub(crate) fn supported_kanban_schema(metadata: &Value) -> bool {
    matches!(
        metadata.get("schemaVersion").and_then(Value::as_u64),
        Some(1..=3)
    )
}
pub(crate) fn lifecycle_completed(task: &Path, metadata: &Value) -> Result<bool, String> {
    if metadata["schemaVersion"] != 3 {
        return Ok(false); // Historical worker outcomes are not a new close/launch grant.
    }
    let receipt: Value = serde_json::from_slice(&record_bytes(
        &lifecycle::directory(task)?.join("closure.json"),
        REQUEST_LIMIT,
        "durable task closure",
    )?)
    .map_err(|_| "Invalid durable closure record")?;
    Ok(receipt["version"] == 1
        && receipt["closure"] == "closed"
        && receipt["taskIdentity"] == directory_identity(task)?
        && receipt["operationId"]
            .as_str()
            .is_some_and(|id| id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit())))
}

fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    serde_json::from_slice(&bytes(path)?).map_err(|_| "Invalid successor record schema".into())
}
fn read_binding(path: &Path) -> Result<Binding, String> {
    let raw = record_bytes(path, BINDING_LIMIT, "binding")?;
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
    write_record(path, value, METADATA_LIMIT, "task metadata/ledger")
}
pub(crate) fn write_record(
    path: &Path,
    value: &impl Serialize,
    limit: u64,
    category: &str,
) -> Result<(), String> {
    use std::io::Write;
    let payload = serde_json::to_vec(value).map_err(|_| "Invalid record serialization")?;
    if payload.len() as u64 > limit {
        return Err(format!("{category} record exceeds {limit} bytes"));
    }
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing successor parent")?)
            .map_err(|e| e.to_string())?;
    file.write_all(&payload).map_err(|e| e.to_string())?;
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
        || pivan_domain::task::identity::task_parts(&parts[2].as_os_str().to_string_lossy())
            .is_none()
        || !parts[1]
            .as_os_str()
            .to_string_lossy()
            .split_once('-')
            .is_some_and(|(id, slug)| {
                id.len() == 5
                    && id.starts_with('E')
                    && id.as_bytes()[1..].iter().all(u8::is_ascii_digit)
                    && pivan_domain::task::identity::task_parts(&format!("T0001-{slug}")).is_some()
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
    if !supported_kanban_schema(&metadata)
        || scheduler["runId"] != binding.run_id
        || scheduler["piSessionPath"] != binding.session_path
        || !lifecycle_completed(&predecessor, &metadata)?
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

/// Shared by task-only Start and natively verified chat revocation.
/// Retains declarations and run history; already committed workers are not stopped.
pub(crate) fn revoke(workspace: &Path, predecessor: &str) -> Result<Value, String> {
    task(workspace, predecessor)?;
    transaction(workspace, |_, ledger| {
        for edge in &mut ledger.edges {
            if edge.predecessor == predecessor {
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
        write_record(
            &channel.join("context.json"),
            &binding,
            BINDING_LIMIT,
            "binding",
        )?;
        write_record(
            &channel.join("request.json"),
            &binding,
            BINDING_LIMIT,
            "binding",
        )?;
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
                let _ = write_record(
                    &channel.join("completion-invalidated.json"),
                    &json!({"schemaVersion":1}),
                    BINDING_LIMIT,
                    "binding",
                );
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
    transaction(workspace, |root, ledger| {
        successor::operation(
            &NativeSuccessor { workspace, root },
            ledger,
            operation,
            id,
            outcome,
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
