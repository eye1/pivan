//! App-owned notification composition. No task writes, navigation or repair capability.
mod storage;
#[cfg(test)]
mod tests;
use crate::pi_rpc_ops::{self, notification, PiRpcShellContextInput, PiRpcStartup, RpcGlobalState};
use pivan_domain::ci_notification::{candidates, Candidate, Failure};
use pivan_domain::remote_ci::RemoteCiMonitorSnapshot;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use storage::{Ready, Store};
use tauri::{AppHandle, Emitter, Manager, Runtime};

fn store() -> Result<Store, String> {
    Store::open(&pi_rpc_ops::pivan_app_support_root().join("remote-ci-notifications"))
}

pub(crate) fn read_json(path: &Path) -> Result<Value, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("Notification task metadata exceeds limit".into());
    }
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

fn canonical_task(workspace: &Path, task: &Path) -> Result<PathBuf, String> {
    let task = task.canonicalize().map_err(|e| e.to_string())?;
    if task.parent().and_then(Path::parent) != Some(workspace.join("epics").as_path()) {
        return Err("Notification task is outside selected workspace".into());
    }
    Ok(task)
}

/// Full-byte digest plus header and exact initial task linkage, no name/time search.
pub(crate) fn history_evidence(
    workspace: &Path,
    task: &str,
    run: &str,
    history: &str,
) -> Result<(String, String), String> {
    let path = Path::new(history)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let root = crate::pi_history::pi_agent_dir()?
        .join("sessions")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !path.starts_with(root) || path.to_str() != Some(history) {
        return Err("Unproven notification history path".into());
    }
    let expected = format!("kanban__{run}__attempt-");
    if !path
        .file_name()
        .and_then(|v| v.to_str())
        .is_some_and(|name| name.starts_with(&expected))
    {
        return Err("History does not match the recorded implementation run".into());
    }
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > 32 * 1024 * 1024 {
        return Err("Notification history exceeds safety limit".into());
    }
    let mut bytes = Vec::new();
    file.take(32 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("Notification history grew beyond safety limit".into());
    }
    let text = std::str::from_utf8(&bytes).map_err(|e| e.to_string())?;
    let mut entries = text
        .lines()
        .filter(|line| !line.is_empty())
        .map(serde_json::from_str::<Value>);
    let header = entries
        .next()
        .ok_or("Missing session header")?
        .map_err(|e| e.to_string())?;
    if header.get("type").and_then(Value::as_str) != Some("session")
        || header.get("cwd").and_then(Value::as_str) != workspace.to_str()
    {
        return Err("Foreign session header".into());
    }
    let id = header
        .get("id")
        .and_then(Value::as_str)
        .filter(|v| !v.is_empty())
        .ok_or("Missing session identity")?;
    let mut first_user = None;
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        if first_user.is_none()
            && entry.pointer("/message/role").and_then(Value::as_str) == Some("user")
        {
            let content = &entry["message"]["content"];
            first_user = Some(content.as_str().map(str::to_owned).unwrap_or_else(|| {
                content
                    .as_array()
                    .map(|blocks| {
                        blocks
                            .iter()
                            .filter_map(|b| b.get("text").and_then(Value::as_str))
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default()
            }));
        }
    }
    let link = format!("Task path: {task}");
    if !first_user.is_some_and(|text| text.lines().any(|line| line.trim() == link)) {
        return Err("Missing exact implementation-task provenance in history".into());
    }
    Ok((format!("{:x}", Sha256::digest(&bytes)), id.to_owned()))
}

pub(crate) fn snapshot(state: &RpcGlobalState, rpc: &str) -> Result<Value, String> {
    let result = notification::request(state, rpc, serde_json::json!({"type":"get_state"}))?;
    if result.get("success").and_then(Value::as_bool) != Some(true) {
        return Err("Session state rejected".into());
    }
    let data = result.get("data").ok_or("Missing session state")?;
    if data.get("isStreaming").and_then(Value::as_bool) != Some(false)
        || data.get("isCompacting").and_then(Value::as_bool) != Some(false)
        || data.get("pendingMessageCount").and_then(Value::as_u64) != Some(0)
    {
        return Err("Notification recipient is busy or safety state is unknown".into());
    }
    Ok(data.clone())
}

/// Explicit user gesture only. This command is not sent to Pi as conversation input.
pub(crate) fn mark_ready<R: Runtime>(app: &AppHandle<R>, rpc: &str) -> Result<(), String> {
    let workspace = crate::workspace_ops::current_workspace_root()?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let state = app.state::<RpcGlobalState>();
    let data = snapshot(&state, rpc)?;
    let mut store = store()?;
    let sessions = state.0.lock().map_err(|e| e.to_string())?;
    let handle = sessions.get(rpc).ok_or("Session disconnected")?;
    if !handle.notification.quiet() {
        return Err("Resolve the active run/question before marking readiness".into());
    }
    let task = canonical_task(
        &workspace,
        Path::new(
            handle
                .task_path
                .as_deref()
                .ok_or("Session has no verified task assignment")?,
        ),
    )?;
    let metadata = read_json(&task.join("kanban.json"))?;
    let history = metadata
        .pointer("/scheduler/piSessionPath")
        .and_then(Value::as_str)
        .ok_or("Missing implementation history")?;
    let run = metadata
        .pointer("/scheduler/runId")
        .and_then(Value::as_str)
        .ok_or("Missing implementation run")?;
    if data.get("sessionFile").and_then(Value::as_str) != Some(history) {
        return Err("Live history differs from implementation history".into());
    }
    let task = task.to_str().ok_or("Non-UTF8 task path")?;
    let (fingerprint, session_id) = history_evidence(&workspace, task, run, history)?;
    if data.get("sessionId").and_then(Value::as_str) != Some(&session_id) {
        return Err("Live session identity mismatch".into());
    }
    // An explicit fresh attestation can retire an old resume reservation, never a delivery receipt.
    store.ledger.resumes.remove(history);
    store.ledger.ready.insert(
        history.into(),
        Ready {
            owner_pid: handle.child_pid,
            task: task.into(),
            run: run.into(),
            history: history.into(),
            fingerprint,
            session_id,
            name: data
                .get("sessionName")
                .and_then(Value::as_str)
                .map(str::to_owned),
        },
    );
    store.save()?;
    drop(sessions);
    let _ = app.emit("pi-rpc:progress", serde_json::json!({"sessionId":rpc,"eventType":"diagnostic","message":"Remote CI notification readiness recorded for this exact history position. Any conversation change invalidates it; no task approval was granted."}));
    Ok(())
}

pub(crate) fn provider_detail(candidate: &Candidate) -> Result<Value, String> {
    let resolution = crate::exec_env::resolve_executable("gh");
    let executable = resolution
        .path()
        .ok_or("GitHub CLI unavailable for notification evidence")?;
    let mut child = Command::new(executable)
        .args([
            "api",
            &format!(
                "repos/{}/actions/runs/{}",
                candidate.repository, candidate.run_id
            ),
        ])
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("Missing provider stdout")?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout
            .take(1024 * 1024)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Notification provider query timed out".into());
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let bytes = reader
        .join()
        .map_err(|_| "Notification provider reader failed")?
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err("Notification provider evidence unavailable".into());
    }
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

pub(crate) fn active(workspace: &Path, cancelled: &AtomicBool) -> bool {
    !cancelled.load(Ordering::Acquire)
        && crate::workspace_ops::current_workspace_root()
            .ok()
            .and_then(|p| p.canonicalize().ok())
            .as_deref()
            == Some(workspace)
}

fn current(candidate: &Candidate) -> bool {
    read_json(&Path::new(&candidate.task).join("kanban.json"))
        .ok()
        .is_some_and(|metadata| {
            candidates(&candidate.workspace, &candidate.task, &metadata).contains(candidate)
        })
}

fn recipient(state: &RpcGlobalState, candidate: &Candidate) -> Result<Option<String>, String> {
    let sessions = state.0.lock().map_err(|e| e.to_string())?;
    let matches: Vec<_> = sessions
        .iter()
        .filter(|(_, h)| {
            h.task_path.as_deref() == Some(&candidate.task)
                || h.notification.history.as_deref() == Some(&candidate.history)
        })
        .collect();
    match matches.as_slice() {
        [] => Ok(None),
        [(id, handle)]
            if handle.task_path.as_deref() == Some(&candidate.task)
                && handle.notification.quiet() =>
        {
            Ok(Some((*id).clone()))
        }
        _ => Err("Recipient ownership is busy, foreign or ambiguous".into()),
    }
}

struct OwnedResume<R: Runtime> {
    app: AppHandle<R>,
    rpc: String,
    keep: bool,
}
impl<R: Runtime> Drop for OwnedResume<R> {
    fn drop(&mut self) {
        if self.keep {
            return;
        }
        if let Ok(mut sessions) = self.app.state::<RpcGlobalState>().0.lock() {
            if let Some(handle) = sessions.remove(&self.rpc) {
                handle.terminate_child();
            }
        }
        self.app
            .state::<crate::session_id_ops::SessionIdState>()
            .remove_rpc_session(&self.rpc);
    }
}

fn deliver<R: Runtime>(
    app: &AppHandle<R>,
    cancelled: &AtomicBool,
    store: &mut Store,
    failure: &Failure,
) -> Result<(), String> {
    let candidate = &failure.candidate;
    let workspace = Path::new(&candidate.workspace);
    let Some(ready) = store.ledger.ready.get(&candidate.history).cloned() else {
        return Ok(());
    };
    if ready.task != candidate.task || ready.run != candidate.run {
        return Ok(());
    }
    let (fingerprint, session_id) = history_evidence(
        workspace,
        &candidate.task,
        &candidate.run,
        &candidate.history,
    )?;
    if fingerprint != ready.fingerprint || session_id != ready.session_id {
        return Ok(());
    }
    if !active(workspace, cancelled) || !current(candidate) {
        return Ok(());
    }
    let state = app.state::<RpcGlobalState>();
    let live = recipient(&state, candidate)?;
    let key = failure.key();
    let mut resumed_numeric = None;
    let mut owned_resume = None;
    let rpc = match live {
        Some(rpc) => rpc,
        None => {
            // Another app may still own the attested child. PID reuse fails closed.
            if ready.owner_pid > 0 {
                let running = unsafe { libc::kill(ready.owner_pid as i32, 0) } == 0;
                if running || std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH) {
                    return Ok(());
                }
            }
            if store.ledger.resumes.contains_key(&candidate.history) {
                return Ok(());
            }
            let rpc = format!("ci-notification-{:x}", Sha256::digest(key.as_bytes()));
            store
                .ledger
                .resumes
                .insert(candidate.history.clone(), rpc.clone());
            store.claim(&key, &rpc)?;
            if !active(workspace, cancelled) {
                return store.finish(&key, "suppressed");
            }
            let numeric = app
                .state::<crate::session_id_ops::SessionIdState>()
                .register_rpc_session(&rpc);
            owned_resume = Some(OwnedResume {
                app: app.clone(),
                rpc: rpc.clone(),
                keep: false,
            });
            pi_rpc_ops::spawn_rpc_session(
                &rpc,
                None,
                PiRpcStartup {
                    session_file_path: Some(&candidate.history),
                    successor_request_id: None,
                    task_start_claim: None,
                    notification_only: true,
                    recovery_grant: None,
                },
                Some(PiRpcShellContextInput {
                    task_path: Some(candidate.task.clone()),
                    ..Default::default()
                }),
                app.clone(),
                state.0.clone(),
                numeric,
            )?;
            resumed_numeric = Some(numeric);
            rpc
        }
    };
    let data = snapshot(&state, &rpc)?;
    if data.get("sessionFile").and_then(Value::as_str) != Some(&candidate.history)
        || data.get("sessionId").and_then(Value::as_str) != Some(&ready.session_id)
        || data.get("sessionName").and_then(Value::as_str) != ready.name.as_deref()
    {
        return Err("Resumed identity/name not confirmed".into());
    }
    if let Some(numeric) = resumed_numeric {
        if !active(workspace, cancelled) {
            return Ok(());
        }
        let _ = app.emit("remote-ci-notification:session", serde_json::json!({"workspaceRoot":candidate.workspace,
            "rpcSessionId":rpc,"cockpitSessionId":numeric,"taskPath":candidate.task,"history":candidate.history,"label":ready.name}));
    }
    let sequence = {
        let sessions = state.0.lock().map_err(|e| e.to_string())?;
        let handle = sessions.get(&rpc).ok_or("Recipient disconnected")?;
        if !handle.notification.quiet() {
            return Ok(());
        }
        handle.notification.sequence
    };
    // Fresh provider/task facts after resume; never send a stale queued failure.
    if candidate.verify(&provider_detail(candidate)?).as_ref() != Some(failure)
        || !active(workspace, cancelled)
        || !current(candidate)
    {
        return Ok(());
    }
    if store
        .ledger
        .records
        .get(&key)
        .is_some_and(|r| r.state == "queued")
    {
        store.claim(&key, &rpc)?;
    }
    let mut attempted = false;
    let result = notification::request_guarded(
        &state,
        &rpc,
        serde_json::json!({"type":"prompt","message":failure.prompt()}),
        |handle| {
            if !active(workspace, cancelled)
                || !current(candidate)
                || handle.task_path.as_deref() != Some(&candidate.task)
                || handle.notification.sequence != sequence
                || !handle.notification.quiet()
                || history_evidence(
                    workspace,
                    &candidate.task,
                    &candidate.run,
                    &candidate.history,
                )?
                .0 != ready.fingerprint
            {
                return Err("Notification safety changed before send".into());
            }
            attempted = true;
            Ok(())
        },
    );
    let outcome = match result {
        Ok(response) if response.get("success").and_then(Value::as_bool) == Some(true) => {
            "accepted"
        }
        Ok(response) if response.get("success").and_then(Value::as_bool) == Some(false) => {
            "rejected"
        }
        _ => "uncertain",
    };
    if let Some(owned) = &mut owned_resume {
        owned.keep = attempted && outcome != "rejected";
    }
    store.finish(&key, outcome)?;
    let _ = app.emit("pi-rpc:progress", serde_json::json!({"sessionId":rpc,"eventType":"diagnostic","message":format!("Remote CI notification {outcome}: {} (attempt {}). Machine context, not operator approval.", failure.url, failure.attempt)}));
    Ok(())
}

/// Runs only on the existing selected-workspace observation cadence.
pub(crate) fn observe<R: Runtime>(
    app: &AppHandle<R>,
    cancelled: &AtomicBool,
    snapshot: &RemoteCiMonitorSnapshot,
) {
    if let Err(error) = observe_inner(app, cancelled, snapshot) {
        eprintln!("Remote CI notifications deferred: {error}");
    }
}
fn observe_inner<R: Runtime>(
    app: &AppHandle<R>,
    cancelled: &AtomicBool,
    snapshot: &RemoteCiMonitorSnapshot,
) -> Result<(), String> {
    let workspace = Path::new(&snapshot.workspace_root)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !active(&workspace, cancelled) {
        return Ok(());
    }
    let mut store = store()?;
    for record in store.ledger.records.values_mut() {
        if record.failure.candidate.workspace == snapshot.workspace_root && record.state == "queued"
        {
            record.state = "suppressed".into();
        }
    }
    let Some(items) = snapshot.raw.get("items").and_then(Value::as_array) else {
        return Ok(());
    };
    let mut seen = std::collections::HashSet::new();
    for item in items {
        if !active(&workspace, cancelled) {
            break;
        }
        if item.get("error").is_some_and(|e| !e.is_null()) {
            continue;
        }
        let Some(path) = item.get("path").and_then(Value::as_str).map(Path::new) else {
            continue;
        };
        if path.file_name().and_then(|v| v.to_str()) != Some("kanban.json") {
            continue;
        }
        let Some(parent) = path.parent() else {
            continue;
        };
        let Ok(task) = canonical_task(&workspace, parent) else {
            continue;
        };
        let metadata = read_json(&task.join("kanban.json"))?;
        let Some(task) = task.to_str() else { continue };
        for candidate in candidates(&snapshot.workspace_root, task, &metadata) {
            if !active(&workspace, cancelled) {
                return Ok(());
            }
            let observation_key = format!(
                "{}|{}|{}|{}|{}",
                candidate.task,
                candidate.repository,
                candidate.run_id,
                candidate.head,
                candidate.workflow
            );
            if !seen.insert(observation_key) {
                continue;
            }
            let detail = match provider_detail(&candidate) {
                Ok(detail) => detail,
                Err(error) => {
                    eprintln!("Remote CI notification evidence deferred: {error}");
                    continue;
                }
            };
            let Some(failure) = candidate.verify(&detail) else {
                continue;
            };
            if !store.queue(failure.clone()) {
                continue;
            }
            store.save()?;
            if let Err(error) = deliver(app, cancelled, &mut store, &failure) {
                eprintln!("Remote CI notification deferred/uncertain: {error}");
            }
        }
    }
    store.save()
}
